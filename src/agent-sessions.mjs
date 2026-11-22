import fs from 'node:fs';
import path from 'node:path';

// Interactive agent sessions (an agent CLI running in a terminal, e.g. an Orca
// tab) that were not started by agent-dispatch or an Orca orchestration run.
// They appear in neither feed, so the dashboard would show them idle while they
// work. This reads /proc: which agent binaries are running, in which project,
// and whether they are using CPU (a working TUI streams and redraws; an idle
// prompt does not). It is a liveness signal, not proof of inference.

const INTERPRETERS = new Set(['node', 'nodejs', 'bun', 'deno', 'python', 'python3']);
const strip = (name) => path.basename(String(name || '')).replace(/\.(m?js|cjs|py|sh)$/i, '');

/** The agent id a command line belongs to, or null. */
export function agentForCmdline(argv, ids) {
  if (!Array.isArray(argv) || !argv.length) return null;
  const first = strip(argv[0]);
  if (ids.has(first)) return first;
  if (INTERPRETERS.has(first.replace(/[\d.]+$/, '')) && argv[1] && !argv[1].startsWith('-')) {
    const second = strip(argv[1]);
    if (ids.has(second)) return second;
  }
  return null;
}

/** utime+stime (clock ticks), ppid and start time from /proc/<pid>/stat. */
export function parseStat(text) {
  const s = String(text || '');
  const close = s.lastIndexOf(')');
  if (close < 0) return null;
  const f = s.slice(close + 2).split(' ');
  // f[0] is field 3 (state); utime is field 14, stime 15, starttime 22.
  const ppid = Number(f[1]);
  const cpu = Number(f[11]) + Number(f[12]);
  const start = Number(f[19]);
  if (!Number.isFinite(ppid) || !Number.isFinite(cpu)) return null;
  return { ppid, cpu, start };
}

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

/**
 * One pass over /proc. Returns every readable process cwd (for worktree
 * liveness) and the agent processes among them. Children of an agent process
 * that are the same agent are folded into their parent.
 */
export function readProcesses({ agentIds, procRoot = '/proc', selfPid = process.pid } = {}) {
  const ids = agentIds instanceof Set ? agentIds : new Set(agentIds || []);
  const cwds = [];
  const agents = [];
  let entries = [];
  try { entries = fs.readdirSync(procRoot); } catch { return { cwds, agents }; }
  for (const name of entries) {
    if (!/^\d+$/.test(name)) continue;
    const pid = Number(name);
    let cwd = null;
    try { cwd = fs.readlinkSync(path.join(procRoot, name, 'cwd')); } catch { continue; }
    cwds.push(cwd);
    const raw = read(path.join(procRoot, name, 'cmdline'));
    if (!raw) continue;
    const agent = agentForCmdline(raw.split('\0').filter(Boolean), ids);
    if (!agent) continue;
    const stat = parseStat(read(path.join(procRoot, name, 'stat')));
    if (!stat || stat.ppid === selfPid) continue; // our own probes (e.g. `opencode models`)
    agents.push({ pid, agent, cwd, ...stat });
  }
  const byPid = new Map(agents.map((a) => [a.pid, a]));
  return { cwds, agents: agents.filter((a) => !(byPid.get(a.ppid) && byPid.get(a.ppid).agent === a.agent)) };
}

/** The project whose directory (or agent-dispatch worktree root) holds `cwd`. */
export function projectForCwd(cwd, projects) {
  let best = null;
  for (const p of projects || []) {
    if (!p || !p.dir || !p.name) continue;
    const roots = [p.dir, path.join(path.dirname(p.dir), '.worktrees', path.basename(p.dir))];
    for (const root of roots) {
      if ((cwd === root || cwd.startsWith(root + path.sep)) && (!best || root.length > best.len)) best = { name: p.name, len: root.length };
    }
  }
  return best ? best.name : null;
}

/**
 * Turns successive /proc samples into live tasks. A session is `running` while
 * its CPU rate over the last `windowMs` is at least `ticksPerSec` (measured on
 * this machine: an idle Claude/agy prompt uses 0-2 ticks/s, a working one
 * 10-60), and for `idleAfterMs` after that, so a pause between tool calls does
 * not flicker it idle. A session that exits leaves the snapshot.
 */
// `minAgeMs` hides short-lived invocations (`opencode models`, a test run's
// probes): only a process seen for that long is an interactive session.
export function createSessionTracker({ ticksPerSec = 4, windowMs = 3000, idleAfterMs = 8000, minAgeMs = 10000 } = {}) {
  const seen = new Map(); // pid -> { start, lastActive, firstAt, history: [{at, cpu}] }
  return {
    sample(agents, projects, now = Date.now()) {
      const live = new Set();
      const tasks = [];
      for (const a of agents || []) {
        live.add(a.pid);
        let s = seen.get(a.pid);
        if (!s || s.start !== a.start) {
          // First sight is a baseline: history, not news.
          s = { start: a.start, lastActive: 0, firstAt: now, history: [] };
          seen.set(a.pid, s);
        }
        s.history.push({ at: now, cpu: a.cpu });
        while (s.history.length > 2 && now - s.history[1].at >= windowMs) s.history.shift();
        const oldest = s.history[0];
        const secs = (now - oldest.at) / 1000;
        if (secs > 0 && (a.cpu - oldest.cpu) / secs >= ticksPerSec) s.lastActive = now;
        if (now - s.firstAt < minAgeMs) continue;
        const running = s.lastActive > 0 && now - s.lastActive < idleAfterMs;
        const project = projectForCwd(a.cwd, projects);
        tasks.push({
          id: `session:${a.agent}:${a.pid}`,
          agent: a.agent,
          project,
          cwd: a.cwd,
          pid: a.pid,
          running,
          since: new Date(s.firstAt).toISOString(),
          lastActiveAt: s.lastActive ? new Date(s.lastActive).toISOString() : null
        });
      }
      for (const pid of [...seen.keys()]) if (!live.has(pid)) seen.delete(pid);
      return tasks;
    }
  };
}

/** True when some process is working inside `dir` (agent-dispatch has no pid file). */
export function dirHasProcess(dir, cwds) {
  return (cwds || []).some((cwd) => cwd === dir || cwd.startsWith(dir + path.sep));
}

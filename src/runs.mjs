import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { redactSecrets } from './strategy.mjs';

// Live execution adapter. agent-dispatch is the only execution backend that
// leaves durable state: one worktree per task with `.agent-status` (a single
// key=value line rewritten on every transition) and `.agent.log` (plain text).
// Nothing here starts, stops or changes a run; it only reads those files.

const TERMINAL = new Set(['done', 'failed', 'timeout', 'setup-failed']);
const SLUG_RE = /^[A-Za-z0-9._-]+$/;

// Orca terminals export ORCA_PANE_KEY / ORCA_AGENT_HOOK_PORT to their child
// processes. An installed `orca` CLI or a running orca-serve proves nothing
// about how *this* server was launched, so neither is consulted.
// Both launch shapes must run as the orca service user: it owns the agent
// configs, the project clones and every dispatch worktree. Any other user
// still renders, but can only see the runs it can read, so it is flagged.
export function runtimeContext(env = process.env, user = currentUser()) {
  const serviceUser = env.AGENT2MIND_SERVICE_USER || 'orca';
  const who = { user, serviceUser, asServiceUser: user === serviceUser };
  if (!who.asServiceUser) who.limited = `server runs as ${user || 'unknown'}, not ${serviceUser}; worktrees owned by ${serviceUser} may be unreadable`;
  const configured = String(env.AGENT2MIND_CONTEXT || '').toLowerCase();
  if (configured === 'orca' || configured === 'standalone') {
    return { kind: configured, source: 'configured', evidence: 'AGENT2MIND_CONTEXT=' + configured, ...who };
  }
  const marker = ['ORCA_PANE_KEY', 'ORCA_AGENT_HOOK_PORT'].find((k) => env[k]);
  if (marker) return { kind: 'orca', source: 'detected', evidence: marker + ' is set in the server environment', ...who };
  return { kind: 'standalone', source: 'detected', evidence: 'no Orca terminal variables in the server environment', ...who };
}

function currentUser() {
  try { return os.userInfo().username; } catch { return null; }
}

export function parseAgentStatus(text) {
  const out = {};
  for (const m of String(text || '').matchAll(/([a-z]+)=(\S*)/g)) out[m[1]] = m[2];
  if (!out.state) return null;
  return {
    state: out.state,
    agent: out.agent || null,
    base: out.base || null,
    started: out.started || null,
    finished: out.finished || null,
    exit: out.exit != null && out.exit !== '' ? Number(out.exit) : null,
    commits: out.commits != null && out.commits !== '' ? Number(out.commits) : null
  };
}

export const worktreeBase = (projectDir) => path.join(path.dirname(projectDir), '.worktrees', path.basename(projectDir));

const readSafe = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };

export function parseBriefType(text) {
  const m = String(text || '').match(/^\s*\**Type:\**\s*([a-z-]+)\s*$/im);
  return m ? m[1].toLowerCase() : null;
}

// agent-dispatch writes `== setup (<date>) ==` before dependency install and
// `== <agent> (<date>) ==` before the agent itself. The last marker is the
// only phase the log can defend; everything else in it is free text.
export function logPhase(text, agent) {
  const markers = [...String(text || '').matchAll(/^== (\S+) \(([^)]*)\) ==$/gm)];
  if (!markers.length) return null;
  const last = markers[markers.length - 1];
  return { phase: last[1] === 'setup' ? 'setup' : last[1] === agent ? 'agent' : last[1], at: last[2] || null };
}

function tailOf(file, bytes) {
  let fd;
  try {
    const size = fs.statSync(file).size;
    const len = Math.min(size, bytes);
    fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    return { size, text: buf.toString('utf8') };
  } catch { return { size: 0, text: '' }; } finally { if (fd != null) try { fs.closeSync(fd); } catch {} }
}

export function listRuns(projects, { tailBytes = 16384 } = {}) {
  const runs = [];
  for (const p of projects || []) {
    if (!p || !p.dir || !p.name) continue;
    const base = worktreeBase(p.dir);
    let entries = [];
    try { entries = fs.readdirSync(base); } catch { continue; }
    for (const slug of entries) {
      if (!SLUG_RE.test(slug)) continue;
      const status = parseAgentStatus(readSafe(path.join(base, slug, '.agent-status')));
      if (!status) continue;
      const logFile = path.join(base, slug, '.agent.log');
      const taskType = parseBriefType(readSafe(path.join(base, slug, '.agent-task.md')));
      const tail = tailOf(logFile, tailBytes);
      let mtime = null;
      try { mtime = fs.statSync(logFile).mtime.toISOString(); } catch {}
      runs.push({
        id: `${p.name}/${slug}@${status.started || 'unknown'}`,
        project: p.name,
        worktree: slug,
        ...status,
        taskType,
        terminal: TERMINAL.has(status.state),
        log: { bytes: tail.size, mtime, ...(logPhase(tail.text, status.agent) || { phase: null, at: null }) }
      });
    }
  }
  return runs.sort((a, b) => String(a.started || '').localeCompare(String(b.started || '')));
}

// Incremental log read for one worktree. `slug` must be an existing directory
// name under the project's worktree root; it is never joined unchecked.
export function readRunLog(projectDir, slug, { offset = 0, max = 65536 } = {}) {
  if (!SLUG_RE.test(String(slug || ''))) return { ok: false, error: 'invalid worktree name' };
  const base = worktreeBase(projectDir);
  let names = [];
  try { names = fs.readdirSync(base); } catch { return { ok: false, error: 'no worktrees for this project' }; }
  if (!names.includes(slug)) return { ok: false, error: 'unknown worktree' };
  const file = path.join(base, slug, '.agent.log');
  let size = 0;
  try { size = fs.statSync(file).size; } catch { return { ok: true, offset: 0, size: 0, text: '', reset: false }; }
  let from = Math.max(0, Number(offset) || 0);
  const reset = from > size; // the log was truncated or replaced
  if (reset) from = 0;
  const len = Math.min(size - from, Math.max(1, Math.min(Number(max) || 65536, 262144)));
  let text = '';
  if (len > 0) {
    let fd;
    try {
      fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, from);
      text = buf.toString('utf8');
    } catch (e) { return { ok: false, error: String((e && e.message) || e) }; } finally { if (fd != null) try { fs.closeSync(fd); } catch {} }
  }
  return { ok: true, offset: from + len, size, text: redactSecrets(text), reset };
}

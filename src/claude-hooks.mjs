import fs from 'node:fs';
import path from 'node:path';
import { backupFile } from './backup.mjs';
import { ROOT } from './paths.mjs';

// Claude Code session monitor.
//
// Claude Code runs a hook command on session, prompt and tool events and hands
// it a JSON payload on stdin. plugin/agent2mind-monitor/scripts/hook.mjs posts
// that payload to POST /api/hooks/claude; this module turns it into one small
// record per session, which rides the live feed beside the coordination state.
//
// What is kept is deliberately narrow: the event name, the tool name and a
// short target (a file's basename, the first word of a shell command). Prompt
// text, tool input, tool output and transcript paths are never stored, so a
// secret typed into a prompt or a command line cannot reach the dashboard.
// Sessions live in memory only: a restart forgets them and the next event from
// a running session recreates its record.

export const HOOK_EVENTS = Object.freeze([
  'SessionStart', 'UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'Notification',
  'SubagentStop', 'PreCompact', 'Stop', 'SessionEnd'
]);
// Tool events fire for every tool; the others take no matcher.
const MATCHER_EVENTS = new Set(['PreToolUse', 'PostToolUse']);

export const MAX_SESSIONS = 20;
export const RECENT_TOOLS = 6;
export const QUIET_AFTER_MS = 15 * 60 * 1000;
export const FORGET_ENDED_MS = 10 * 60 * 1000;
export const FORGET_QUIET_MS = 6 * 60 * 60 * 1000;

const SESSION_ID = /^[A-Za-z0-9._:-]{1,128}$/;
const clean = (value, max) => String(value == null ? '' : value).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max);
const baseName = (value) => clean(String(value || '').split(/[\\/]/).filter(Boolean).pop() || '', 80);

// A short, non-sensitive label for what a tool is acting on.
export function toolTarget(tool, input) {
  const i = input && typeof input === 'object' ? input : {};
  if (typeof i.file_path === 'string') return baseName(i.file_path);
  if (typeof i.notebook_path === 'string') return baseName(i.notebook_path);
  if (tool === 'Bash' || tool === 'PowerShell') {
    // First word only: arguments can carry tokens, paths and URLs.
    const first = clean(i.command, 400).split(/\s+/)[0] || '';
    return /^[A-Za-z0-9._/\\:-]{1,40}$/.test(first) ? baseName(first) : '';
  }
  if (tool === 'Task' || tool === 'Agent') return clean(i.subagent_type, 40);
  if (tool === 'Skill') return clean(i.skill, 60);
  return '';
}

// Accepts a Claude Code hook payload; returns null for anything else.
export function normalizeHookEvent(payload, { now = new Date() } = {}) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const event = clean(payload.hook_event_name, 40);
  if (!HOOK_EVENTS.includes(event)) return null;
  const sessionId = clean(payload.session_id, 128);
  if (!SESSION_ID.test(sessionId)) return null;
  const tool = MATCHER_EVENTS.has(event) ? clean(payload.tool_name, 80) : '';
  return {
    sessionId,
    event,
    at: now.toISOString(),
    project: baseName(payload.cwd),
    tool,
    target: tool ? toolTarget(tool, payload.tool_input) : '',
    source: event === 'SessionStart' ? clean(payload.source, 20) : '',
    reason: event === 'SessionEnd' ? clean(payload.reason, 40) : ''
  };
}

const freshSession = (event) => ({
  id: event.sessionId,
  project: event.project,
  state: 'idle',
  activity: 'Session observed',
  tool: '',
  target: '',
  startedAt: event.at,
  lastAt: event.at,
  lastEvent: event.event,
  prompts: 0,
  tools: 0,
  subagents: 0,
  recentTools: []
});

// One session record after one event. `state` is what Claude Code reported,
// never an inference about whether the work is going well.
export function applyHookEvent(session, event) {
  const s = session ? { ...session, recentTools: [...session.recentTools] } : freshSession(event);
  s.lastAt = event.at;
  s.lastEvent = event.event;
  if (event.project) s.project = event.project;
  switch (event.event) {
    case 'SessionStart':
      s.state = 'idle';
      s.activity = event.source === 'resume' ? 'Session resumed' : 'Session started';
      s.tool = ''; s.target = '';
      break;
    case 'UserPromptSubmit':
      s.state = 'working';
      s.activity = 'Thinking';
      s.prompts += 1;
      s.tool = ''; s.target = '';
      break;
    case 'PreToolUse':
      s.state = 'working';
      s.tool = event.tool;
      s.target = event.target;
      s.activity = 'Running ' + (event.tool || 'a tool');
      break;
    case 'PostToolUse':
      s.state = 'working';
      s.activity = 'Thinking';
      s.tools += 1;
      s.recentTools = [{ tool: event.tool, target: event.target, at: event.at }, ...s.recentTools].slice(0, RECENT_TOOLS);
      s.tool = ''; s.target = '';
      break;
    case 'Notification':
      s.state = 'waiting';
      s.activity = 'Waiting for the user';
      break;
    case 'SubagentStop':
      s.subagents += 1;
      break;
    case 'PreCompact':
      s.activity = 'Compacting context';
      break;
    case 'Stop':
      s.state = 'idle';
      s.activity = 'Turn finished';
      s.tool = ''; s.target = '';
      break;
    case 'SessionEnd':
      s.state = 'ended';
      s.activity = 'Session ended';
      s.tool = ''; s.target = '';
      break;
  }
  return s;
}

export function createClaudeMonitor() {
  const sessions = new Map();
  let events = 0;
  let lastEventAt = null;

  function prune(now) {
    const t = now.getTime();
    for (const [id, s] of sessions) {
      const age = t - Date.parse(s.lastAt);
      if ((s.state === 'ended' && age > FORGET_ENDED_MS) || age > FORGET_QUIET_MS) sessions.delete(id);
    }
    if (sessions.size > MAX_SESSIONS) {
      const oldest = [...sessions.values()].sort((a, b) => Date.parse(a.lastAt) - Date.parse(b.lastAt));
      for (const s of oldest.slice(0, sessions.size - MAX_SESSIONS)) sessions.delete(s.id);
    }
  }

  function ingest(payload, { now = new Date() } = {}) {
    const event = normalizeHookEvent(payload, { now });
    if (!event) return { accepted: false, reason: 'not a Claude Code hook payload' };
    sessions.set(event.sessionId, applyHookEvent(sessions.get(event.sessionId), event));
    events += 1;
    lastEventAt = event.at;
    prune(now);
    return { accepted: true, event };
  }

  // Stable between events: no ages, so an unchanged summary has an unchanged
  // signature and the live feed emits nothing. `quiet` flips once, when a
  // session that claimed to be working has sent nothing for QUIET_AFTER_MS —
  // it is then unknown, not working.
  function summary({ now = new Date() } = {}) {
    prune(now);
    const t = now.getTime();
    const list = [...sessions.values()]
      .sort((a, b) => Date.parse(b.lastAt) - Date.parse(a.lastAt))
      .map((s) => {
        const quiet = s.state === 'working' && t - Date.parse(s.lastAt) > QUIET_AFTER_MS;
        return { ...s, state: quiet ? 'unknown' : s.state, activity: quiet ? 'No hook event for 15 min' : s.activity };
      });
    const count = (state) => list.filter((s) => s.state === state).length;
    return {
      observed: events > 0,
      events,
      lastEventAt,
      counts: { working: count('working'), waiting: count('waiting'), idle: count('idle'), unknown: count('unknown'), ended: count('ended') },
      sessions: list
    };
  }

  return { ingest, summary, size: () => sessions.size };
}

/* ---------- hook installation --------------------------------------------------------------- */

export const HOOK_SCRIPT = path.join(ROOT, 'plugin', 'agent2mind-monitor', 'scripts', 'hook.mjs');
const MARK = 'agent2mind-monitor';

export function hookCommand(script = HOOK_SCRIPT) {
  // Forward slashes work for node on every platform and need no JSON escaping.
  return `node "${script.replace(/\\/g, '/')}"`;
}

const ours = (entry) => Array.isArray(entry && entry.hooks) && entry.hooks.some((h) => typeof (h && h.command) === 'string' && h.command.includes(MARK));

// Adds our entry to every hook event and leaves every other hook untouched.
// Idempotent: an existing agent2mind entry is replaced, never duplicated.
export function mergeHookSettings(settings, { command = hookCommand() } = {}) {
  const next = settings && typeof settings === 'object' && !Array.isArray(settings) ? { ...settings } : {};
  const hooks = next.hooks && typeof next.hooks === 'object' && !Array.isArray(next.hooks) ? { ...next.hooks } : {};
  for (const event of HOOK_EVENTS) {
    const kept = (Array.isArray(hooks[event]) ? hooks[event] : []).filter((entry) => !ours(entry));
    const entry = { hooks: [{ type: 'command', command, timeout: 5 }] };
    if (MATCHER_EVENTS.has(event)) entry.matcher = '*';
    hooks[event] = [...kept, entry];
  }
  next.hooks = hooks;
  return next;
}

export function removeHookSettings(settings) {
  if (!settings || typeof settings !== 'object' || !settings.hooks) return settings;
  const hooks = {};
  for (const [event, entries] of Object.entries(settings.hooks)) {
    const kept = (Array.isArray(entries) ? entries : []).filter((entry) => !ours(entry));
    if (kept.length) hooks[event] = kept;
  }
  const next = { ...settings };
  if (Object.keys(hooks).length) next.hooks = hooks; else delete next.hooks;
  return next;
}

export function planHookInstall(file, { remove = false, command = hookCommand() } = {}) {
  let before = null;
  let current = {};
  try {
    before = fs.readFileSync(file, 'utf8');
    current = JSON.parse(before);
  } catch (error) {
    if (before !== null) return { file, error: 'existing settings are not valid JSON: ' + error.message };
  }
  const merged = remove ? removeHookSettings(current) : mergeHookSettings(current, { command });
  const after = JSON.stringify(merged, null, 2) + '\n';
  return { file, exists: before !== null, changed: after !== before, after, remove };
}

export function applyHookInstall(plan) {
  if (plan.error) throw new Error(plan.error);
  if (!plan.changed) return { file: plan.file, written: false, backup: null };
  fs.mkdirSync(path.dirname(plan.file), { recursive: true });
  const backup = plan.exists ? backupFile(plan.file) : null;
  fs.writeFileSync(plan.file, plan.after);
  return { file: plan.file, written: true, backup };
}

// node src/cli.mjs claude-hooks [--global | --project <dir>] [--remove] [--yes]
// Dry-run by default; --yes writes, with a 600 backup of an existing file.
export function runClaudeHooksCli(argv, { home, cwd = process.cwd(), log = console.log } = {}) {
  const has = (flag) => argv.includes(flag);
  const projectAt = argv.indexOf('--project');
  const dir = projectAt >= 0 && argv[projectAt + 1] ? path.resolve(argv[projectAt + 1]) : cwd;
  const file = has('--global')
    ? path.join(home, '.claude', 'settings.json')
    : path.join(dir, '.claude', 'settings.local.json');
  const plan = planHookInstall(file, { remove: has('--remove') });
  if (plan.error) { log(`${file}: ${plan.error}`); return 1; }
  const verb = plan.remove ? 'remove the agent2mind hooks from' : 'add the agent2mind hooks to';
  if (!plan.changed) { log(`${file}: already up to date`); return 0; }
  if (!has('--yes')) {
    log(`dry run — would ${verb} ${file}`);
    log(`hook command: ${hookCommand()}`);
    log(`events: ${HOOK_EVENTS.join(', ')}`);
    log('re-run with --yes to write (an existing file is backed up first)');
    return 0;
  }
  const result = applyHookInstall(plan);
  log(`${plan.remove ? 'removed from' : 'written to'} ${result.file}${result.backup ? ' (backup: ' + result.backup + ')' : ''}`);
  if (!plan.remove) log('new Claude Code sessions in that scope now report to the dashboard at A2M_URL (default http://127.0.0.1:7317)');
  return 0;
}

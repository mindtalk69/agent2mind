import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { classifyFailure } from './delegation.mjs';
import * as P from './paths.mjs';
import { parseAgentStatus } from './runs.mjs';

const TAIL_BYTES = 64 * 1024;
const STATE_FILE = P.dataFile('notices-state.json');

// Runs older than this are stale history, not actionable notices: a run
// with no parseable `finished` is kept (its age is unknown).
export const RUN_MAX_AGE_DAYS = 14;
const RUN_MAX_AGE_MS = RUN_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;

// The account behind a CLI when its name differs: a codebuddy limit or sign-in is a Tencent one
// (CodeBuddy Pro; operator 2026-11-30, previously named WorkBuddy in T33).
const ACCOUNT_OF = { codebuddy: 'Tencent' };

export function noticeFor(failure, { agent, task = 'the task' }) {
  const base = agent ? agent[0].toUpperCase() + agent.slice(1) : 'An agent';
  const name = agent && ACCOUNT_OF[agent] ? `${base} (${ACCOUNT_OF[agent]})` : base;
  const failed = (title) => ({ kind: 'failure', severity: 'medium', title });
  switch (failure.class) {
    case 'credits':
      return { kind: 'top-up', severity: 'high', title: `${name} needs a top-up` };
    case 'rate_limit': {
      let when = 'reset time unknown';
      if (failure.resetAt) when = `resets ${failure.resetAt}`;
      else if (Number.isFinite(failure.resetMinutes)) when = `resets in ${failure.resetMinutes} min`;
      return { kind: 'plan-limit', severity: 'medium', title: `${name} hit its plan limit - ${when}` };
    }
    case 'auth':
      return { kind: 'sign-in', severity: 'high', title: `${name} needs to sign in again` };
    case 'network': return failed(`${name} could not reach its provider`);
    case 'context': return failed(`${name}: the task is too large for its model`);
    case 'timeout': return failed(`${name} ran out of time on ${task}`);
    case 'killed': return failed(`${name} was stopped before finishing ${task}`);
    case 'task': return failed(`${name} could not finish ${task}`);
    case 'question': return failed(`${name} has a question about ${task}`);
    default: return failed(`${name} failed on ${task} - cause unknown`);
  }
}

function directories(dir) {
  try { return fs.readdirSync(dir, { withFileTypes: true }).filter(entry => entry.isDirectory()); }
  catch { return []; }
}

function readTail(file, bytes) {
  try {
    const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
    const fd = fs.openSync(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
    try {
      const stat = fs.fstatSync(fd);
      if (!stat.isFile()) return null;
      const buffer = Buffer.alloc(Math.min(stat.size, bytes));
      const read = fs.readSync(fd, buffer, 0, buffer.length, stat.size - buffer.length);
      return buffer.toString('utf8', 0, read);
    } finally { fs.closeSync(fd); }
  } catch { return null; }
}

export function runFailures({ roots = P.PROJECT_ROOTS, readLogTail = readTail, now = new Date() } = {}) {
  const nowMs = new Date(now).getTime();
  const runs = [];
  for (const root of roots) {
    const worktrees = path.join(root, '.worktrees');
    for (const { name: project } of directories(worktrees)) {
      const base = path.join(worktrees, project);
      for (const { name: branch } of directories(base)) {
        const dir = path.join(base, branch);
        const status = parseAgentStatus(readTail(path.join(dir, '.agent-status'), TAIL_BYTES));
        const doneWithoutCommits = status?.state === 'done' && status.commits === 0;
        if (status?.state !== 'failed' && !doneWithoutCommits) continue;
        const { agent, finished: at, exit: exitCode, commits } = status;
        // Stale failures are history, not notices; dateless runs stay (age unknown).
        if (at != null && at !== '') {
          const finishedMs = Date.parse(at);
          if (Number.isFinite(finishedMs) && Number.isFinite(nowMs) && nowMs - finishedMs > RUN_MAX_AGE_MS) continue;
        }
        // Provider output is in .agent.log. Either log may be missing or unreadable.
        let agentLog, dispatchLog;
        try { agentLog = readLogTail(path.join(dir, '.agent.log'), TAIL_BYTES); } catch {}
        try { dispatchLog = readLogTail(`${dir}.dispatch.log`, TAIL_BYTES); } catch {}
        const log = `${agentLog ?? ''}\n${dispatchLog ?? ''}`;
        const failure = classifyFailure({ log, exitCode, commits });
        if (doneWithoutCommits && !['rate_limit', 'credits', 'auth', 'question'].includes(failure.class)) continue;
        if (failure.class === 'rate_limit') {
          const reset = log.match(/\bresets? at (\d{4}-\d{2}-\d{2} \d{2}:\d{2})(?::\d{2})? UTC([+-]\d{1,2})\b/i);
          if (reset) failure.resetAt = `${reset[1]} UTC${reset[2]}`;
        }
        runs.push({ source: 'run', project, branch, agent, at, failure });
      }
    }
  }
  return runs;
}

function noticeId(source, project, key) {
  return createHash('sha1').update(JSON.stringify([source, project, key])).digest('hex').slice(0, 12);
}

export function inboxNotices(events) {
  const notices = [];
  for (const event of events) {
    if (event?.type !== 'supervision.report') continue;
    const { at = null, data, project = null } = event;
    const branch = event.branch ?? data?.branch ?? null;
    let { agent = null, severity = 'info', detail = '' } = event;
    if (typeof detail !== 'string') detail = '';
    let kind, title, moved = null;
    switch (event.status) {
      case 'provider-credit':
        kind = severity === 'info' ? 'recovered' : 'top-up';
        title = detail;
        break;
      case 'auto-recovered': {
        const { from, to, failureClass = 'unknown' } = data?.autoRecovery ?? {};
        kind = 'recovered';
        severity = 'info';
        agent = from ?? agent;
        if (from && to) moved = { from, to };
        title = `${from || 'An agent'} failed (${failureClass}) - task moved to ${to || 'another agent'}`;
        break;
      }
      case 'awaiting-orchestrator':
      case 'blocked':
        kind = 'failure';
        severity = 'high';
        title = detail.slice(0, 140);
        break;
      case 'fleet-audit':
        kind = 'audit';
        title = detail.split(' · /', 1)[0];
        break;
      default: continue;
    }
    const source = 'inbox';
    notices.push({ id: noticeId(source, project, event.id), at, kind, severity, title, agent, project, branch, moved, source });
  }
  return notices;
}

function unreadCount(notices, dismissed) {
  return notices.filter(({ id, kind, severity }) => kind !== 'audit' && !Object.hasOwn(dismissed, id) && (severity === 'high' || severity === 'medium')).length;
}

export function collectNotices({ events = [], runs = [], dismissed = {}, now = new Date(), limit = 100 } = {}) {
  const notices = inboxNotices(events);
  for (const { project = null, branch = null, agent = null, at, failure } of runs) {
    const source = 'run';
    notices.push({
      id: noticeId(source, project, branch), at,
      ...noticeFor(failure, { agent, task: branch ?? undefined }),
      agent, project, branch, moved: null, source
    });
  }
  for (const notice of notices) notice.at ??= new Date(now).toISOString();
  notices.sort((a, b) => (Date.parse(b.at) || 0) - (Date.parse(a.at) || 0));
  const auditedProjects = new Set();
  const page = notices.filter(({ kind, project }) => {
    if (kind !== 'audit') return true;
    if (auditedProjects.has(project)) return false;
    auditedProjects.add(project);
    return true;
  }).slice(0, limit);
  for (const notice of page) notice.dismissed = Object.hasOwn(dismissed, notice.id);
  return { notices: page, unread: unreadCount(page, dismissed) };
}

export function readDismissed() {
  try {
    const dismissed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'))?.dismissed;
    return dismissed && typeof dismissed === 'object' && !Array.isArray(dismissed) ? dismissed : {};
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return {};
    throw error;
  }
}

export function dismissNotices({ ids = [], all = false, notices }) {
  const dismissed = readDismissed();
  const selected = all ? notices.map(notice => notice.id) : ids;
  if (selected.length) {
    const at = new Date().toISOString();
    for (const id of selected) dismissed[id] ??= at;
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true, mode: 0o700 });
    const tmp = `${STATE_FILE}.${randomUUID()}.tmp`;
    try {
      fs.writeFileSync(tmp, JSON.stringify({ dismissed }) + '\n', { mode: 0o600, flag: 'wx' });
      fs.renameSync(tmp, STATE_FILE);
    } finally { fs.rmSync(tmp, { force: true }); }
  }
  return { unread: unreadCount(notices, dismissed) };
}

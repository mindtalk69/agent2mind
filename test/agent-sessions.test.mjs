import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import '../public/live-store.js';
import {
  agentForCmdline, parseStat, readProcesses, projectForCwd, createSessionTracker, dirHasProcess
} from '../src/agent-sessions.mjs';
import { normalizeSessionTask, normalizeDispatchTask } from '../src/live-state.mjs';

const LS = globalThis.LIVE_STATE;
const IDS = new Set(['claude', 'agy', 'codex']);

test('agent binaries are recognised directly or behind an interpreter', () => {
  assert.equal(agentForCmdline(['agy'], IDS), 'agy');
  assert.equal(agentForCmdline(['/usr/local/bin/claude', '--resume', 'x'], IDS), 'claude');
  assert.equal(agentForCmdline(['node', '/opt/codex/bin/codex.js', 'exec'], IDS), 'codex');
  assert.equal(agentForCmdline(['node', 'src/server.mjs'], IDS), null);
  assert.equal(agentForCmdline(['bash', 'agy'], IDS), null);
});

test('stat parsing survives a command name with spaces and parentheses', () => {
  const fields = ['S', '42', ...Array(9).fill('0'), '100', '23', ...Array(6).fill('0'), '777'];
  const st = parseStat(`123 (we (ird) name) ${fields.join(' ')}`);
  assert.deepEqual(st, { ppid: 42, cpu: 123, start: 777 });
});

function fakeProc(rows) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-proc-'));
  for (const r of rows) {
    const dir = path.join(root, String(r.pid));
    fs.mkdirSync(dir);
    fs.symlinkSync(r.cwd, path.join(dir, 'cwd'));
    fs.writeFileSync(path.join(dir, 'cmdline'), r.argv.join('\0') + '\0');
    const f = ['S', String(r.ppid), ...Array(9).fill('0'), String(r.cpu), '0', ...Array(6).fill('0'), '5'];
    fs.writeFileSync(path.join(dir, 'stat'), `${r.pid} (x) ${f.join(' ')}`);
  }
  return root;
}

test('process scan folds same-agent children and skips our own probes', () => {
  const root = fakeProc([
    { pid: 10, ppid: 1, cwd: '/p/app', argv: ['agy'], cpu: 5 },
    { pid: 11, ppid: 10, cwd: '/p/app', argv: ['agy', 'helper'], cpu: 1 },
    { pid: 12, ppid: 99, cwd: '/p/app', argv: ['codex', 'models'], cpu: 1 },
    { pid: 13, ppid: 1, cwd: '/tmp', argv: ['vim'], cpu: 1 }
  ]);
  const { agents, cwds } = readProcesses({ agentIds: IDS, procRoot: root, selfPid: 99 });
  assert.deepEqual(agents.map((a) => a.pid), [10]);
  assert.equal(cwds.length, 4);
});

test('a session maps to the deepest matching project, including its worktrees', () => {
  const projects = [{ name: 'app', dir: '/p/app' }, { name: 'app-web', dir: '/p/app/web' }];
  assert.equal(projectForCwd('/p/app/src', projects), 'app');
  assert.equal(projectForCwd('/p/app/web/x', projects), 'app-web');
  assert.equal(projectForCwd('/p/.worktrees/app/agent-agy-x', projects), 'app');
  assert.equal(projectForCwd('/p/apple', projects), null);
});

test('a session is running on a CPU burst and stays so through a short pause', () => {
  const t = createSessionTracker({ ticksPerSec: 4, windowMs: 3000, idleAfterMs: 8000, minAgeMs: 0 });
  const p = [{ name: 'app', dir: '/p/app' }];
  const at = (cpu) => [{ pid: 7, agent: 'agy', cwd: '/p/app', cpu, start: 1 }];
  assert.equal(t.sample(at(100), p, 0)[0].running, false, 'first sight is a baseline');
  assert.equal(t.sample(at(101), p, 1000)[0].running, false, 'an idle prompt (1 tick/s)');
  assert.equal(t.sample(at(140), p, 2000)[0].running, true);
  assert.equal(t.sample(at(140), p, 6000)[0].running, true, 'quiet, but inside the idle grace');
  assert.equal(t.sample(at(140), p, 11000)[0].running, false);
  assert.deepEqual(t.sample([], p, 12000), [], 'an exited session leaves');
});

test('a short-lived agent invocation never becomes a session', () => {
  const t = createSessionTracker({ minAgeMs: 10000 });
  const probe = [{ pid: 9, agent: 'codex', cwd: '/p/app', cpu: 50, start: 1 }];
  assert.deepEqual(t.sample(probe, [], 0), []);
  assert.deepEqual(t.sample([{ ...probe[0], cpu: 90 }], [], 2000), []);
  assert.deepEqual(t.sample([], [], 3000), [], 'gone before it was old enough');
  t.sample(probe, [], 4000);
  assert.equal(t.sample(probe, [], 14000).length, 1, 'a long-lived one is listed');
});

test('session tasks go running → waiting and the store emits assign then return', () => {
  const session = (running) => normalizeSessionTask({ id: 'session:agy:7', agent: 'agy', project: 'app', running, since: '2026-01-01T00:00:00.000Z' });
  assert.equal(session(true).sourceKind, 'session');
  const store = LS.createStore('live');
  const base = { schemaVersion: 1, kind: 'snapshot', source: 'live', bootId: 'b', revision: 1, seq: 1,
    connection: { state: 'connected' }, scope: { scopeKind: 'project' }, agents: [], gates: [] };
  LS.applySnapshot(store, { ...base, tasks: [session(false)] });
  const patch = (seq, task) => ({ type: 'patch', source: 'live', bootId: 'b', seq, revision: seq, at: `2026-01-01T00:00:0${seq}.000Z`, tasks: [task], removed: [], connection: { state: 'connected' } });
  assert.deepEqual(LS.applyPatch(store, patch(2, session(true))).effects.map((e) => e.kind), ['assign']);
  assert.deepEqual(LS.applyPatch(store, patch(3, session(false))).effects.map((e) => e.kind), ['return']);
});

test('a dispatch run marked running with no process in its worktree is not shown working', () => {
  const run = { id: 'p/agent-agy-x@1', project: 'p', worktree: 'agent-agy-x', state: 'running', agent: 'agy', started: '2026-10-31T16:25:37+07:00' };
  assert.equal(normalizeDispatchTask(run).lifecycle, 'running');
  const orphan = normalizeDispatchTask({ ...run, orphaned: true });
  assert.equal(orphan.lifecycle, 'waiting');
  assert.match(orphan.reason, /no process is working in its worktree/);
  assert.equal(dirHasProcess('/w/agent-agy-x', ['/w/agent-agy-x/src']), true);
  assert.equal(dirHasProcess('/w/agent-agy-x', ['/w/agent-agy-xy']), false);
});

test('the Dashboard globe keeps the live stream open, not only the Architecture tab', () => {
  const src = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(src, /function execLiveWanted\(\) \{[\s\S]*?geoMapVisible\(\)/);
  assert.match(src, /function execSync\(\) \{\s*const want = execLiveWanted\(\);/);
  assert.match(src, /if \(!execLiveWanted\(\)\) \{ execStopLive\(\); return; \}/);
  assert.match(src, /task\.sourceKind === 'session'\) \{[\s\S]{0,200}emit\(\{ kind: 'inference'/);
});

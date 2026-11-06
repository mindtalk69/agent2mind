import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseAgentStatus, listRuns, readRunLog, runtimeContext, logPhase } from '../src/runs.mjs';

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-runs-'));
  const dir = path.join(root, 'proj');
  fs.mkdirSync(dir);
  const wt = (slug, status, log) => {
    const d = path.join(root, '.worktrees', 'proj', slug);
    fs.mkdirSync(d, { recursive: true });
    if (status != null) fs.writeFileSync(path.join(d, '.agent-status'), status + '\n');
    if (log != null) fs.writeFileSync(path.join(d, '.agent.log'), log);
  };
  return { project: { name: 'proj', dir }, wt };
}

test('parseAgentStatus reads every agent-dispatch field', () => {
  const s = parseAgentStatus('state=done exit=0 agent=pi base=main started=2026-01-01T10:00:00+07:00 finished=2026-01-01T10:04:00+07:00 commits=1');
  assert.deepEqual(s, { state: 'done', agent: 'pi', base: 'main', started: '2026-01-01T10:00:00+07:00', finished: '2026-01-01T10:04:00+07:00', exit: 0, commits: 1 });
  assert.equal(parseAgentStatus(''), null);
});

test('listRuns returns stable ids, terminal flags and the log phase', () => {
  const { project, wt } = fixture();
  wt('agent-pi-a', 'state=running agent=pi base=main started=2026-01-01T10:00:00+07:00', '== setup (2026-01-01T10:00:01+07:00) ==\nnpm ci\n== pi (2026-01-01T10:00:30+07:00) ==\nworking\n');
  wt('agent-codex-b', 'state=failed exit=2 agent=codex base=main started=2026-01-01T09:00:00+07:00 finished=2026-01-01T09:10:00+07:00 commits=0', '');
  wt('no-status', null, 'x');
  const runs = listRuns([project]);
  assert.equal(runs.length, 2);
  assert.equal(runs[0].agent, 'codex');
  assert.equal(runs[0].terminal, true);
  assert.equal(runs[1].id, 'proj/agent-pi-a@2026-01-01T10:00:00+07:00');
  assert.equal(runs[1].log.phase, 'agent');
  assert.deepEqual(listRuns([project]).map((r) => r.id), runs.map((r) => r.id));
});

test('logPhase reports setup until the agent marker appears', () => {
  assert.equal(logPhase('== setup (t) ==\n', 'pi').phase, 'setup');
  assert.equal(logPhase('== setup (t) ==\n== pi (u) ==\n', 'pi').phase, 'agent');
  assert.equal(logPhase('free text', 'pi'), null);
});

test('readRunLog is incremental, redacts secrets and rejects unknown paths', () => {
  const { project, wt } = fixture();
  wt('w1', 'state=running agent=pi', 'first OPENAI_API_KEY=sk-abcdefghijklmnopqrstuvwxyz\n');
  const a = readRunLog(project.dir, 'w1');
  assert.equal(a.ok, true);
  assert.doesNotMatch(a.text, /abcdefghijklmnop/);
  assert.equal(readRunLog(project.dir, 'w1', { offset: a.offset }).text, '');
  assert.equal(readRunLog(project.dir, '../proj').ok, false);
  assert.equal(readRunLog(project.dir, 'missing').ok, false);
  assert.equal(readRunLog(project.dir, 'w1', { offset: 1e9 }).reset, true);
});

test('runtimeContext only claims Orca from evidence, never from an installed CLI', () => {
  assert.equal(runtimeContext({}).kind, 'standalone');
  assert.equal(runtimeContext({ ORCA_PANE_KEY: 'p1' }).kind, 'orca');
  assert.equal(runtimeContext({ ORCA_PANE_KEY: '' }).kind, 'standalone');
  assert.equal(runtimeContext({ ORCA_PANE_KEY: 'p1', AGENT2MIND_CONTEXT: 'standalone' }).kind, 'standalone');
  assert.equal(runtimeContext({ AGENT2MIND_CONTEXT: 'orca' }).source, 'configured');
});

test('runtimeContext flags a server that is not running as the orca service user', () => {
  assert.equal(runtimeContext({}, 'orca').asServiceUser, true);
  assert.equal(runtimeContext({}, 'orca').limited, undefined);
  const mlk = runtimeContext({ ORCA_PANE_KEY: 'p' }, 'mlk');
  assert.equal(mlk.asServiceUser, false);
  assert.match(mlk.limited, /not orca/);
  assert.equal(runtimeContext({ AGENT2MIND_SERVICE_USER: 'svc' }, 'svc').asServiceUser, true);
});

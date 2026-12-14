import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessmentStore, createAssessor } from '../src/assessment.mjs';
import { recordCoordination, readCoordination } from '../src/coordination.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';

const NOW = Date.parse('2026-11-28T10:00:00Z');
const BRANCH = 'agent/codex/terminal-emit';

function setup(t, { status = 'done exit=0 commits=1' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-terminal-emit-'));
  const root = path.join(dir, 'project');
  const worktree = path.join(dir, 'worker');
  const storeFile = path.join(dir, 'jobs.jsonl');
  const coordinationFile = path.join(dir, 'coordination.jsonl');
  fs.mkdirSync(root);
  fs.mkdirSync(worktree);
  fs.writeFileSync(path.join(worktree, '.agent-status'), `state=${status} finished=2026-11-28T09:59:00Z\n`);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: storeFile });
  const assessor = createAssessor({
    briefCommitted: okBriefCommitted,
    store,
    now: () => NOW,
    readRoles: () => ({ roles: { reviewer: { reviewerPolicy: 'disabled' } } }),
    readCaps: () => ({ agents: [] }), readRegistrySnapshot: () => null,
    readEvents: () => [], readFleet: () => ({ ok: false }), assess: async () => ({ ok: true, outcome: 'accept' }),
    exec: async (bin, args) => {
      assert.equal(bin, 'git');
      assert.deepEqual(args, ['-C', root, 'worktree', 'list', '--porcelain', '-z']);
      return { stdout: `worktree ${root}\0HEAD a\0branch refs/heads/main\0\0worktree ${worktree}\0HEAD b\0branch refs/heads/${BRANCH}\0\0` };
    },
    record: (event) => recordCoordination(event, { file: coordinationFile, shared: null, now: new Date(NOW) }),
    inbox: () => {}, routingLog: () => {}
  });
  const submitted = assessor.submit({
    id: 'terminal-emit', project: 'project', projectRoot: root, objective: 'Terminal emit', deliverable: 'test',
    files: ['src/assessment.mjs'], acceptance: ['emits'], verify: 'node --test', taskType: 'core',
    authorization: { by: 'claude', dispatch: true, recovery: { maxAttempts: 0 } }
  });
  const job = store.put({ ...submitted.job, state: 'dispatched', steps: { dispatch: { branch: BRANCH, agent: 'codex', status: 'acknowledged' } } });
  return { store, assessor, coordinationFile, job, root, worktree };
}

function events(s, type) {
  return readCoordination({ file: s.coordinationFile, shared: null, limit: Infinity }).events.filter((event) => event.type === type);
}

function restart(s, record = s.assessor.deps.record) {
  return createAssessor({ ...s.assessor.deps, store: createAssessmentStore({ file: s.store.file }), record });
}

test('restart re-emits a terminal event recorded as pending after an emit crash, exactly once', async (t) => {
  const s = setup(t);
  const original = s.assessor.deps.record;
  let crashed = false;
  s.assessor.deps.record = (event) => {
    if (event.type === 'worker.done' && !crashed) {
      crashed = true;
      throw new Error('simulated emit crash');
    }
    return original(event);
  };
  await s.assessor.tick();
  const pending = s.store.get(s.job.id);
  assert.equal(pending.state, 'verifying');
  assert.equal(pending.steps.completion.terminalEmit.pending, true);
  assert.equal(events(s, 'worker.done').length, 0);

  const restarted = restart(s, original);
  await restarted.tick();
  await restarted.tick();
  const emitted = events(s, 'worker.done');
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].id, `${s.job.id}:${s.job.run}:worker.done`);
  assert.equal(restarted.deps.store.get(s.job.id).steps.completion.terminalEmit.pending, false);
});

test('failure replay after a first emit and restart keeps one deterministic result.reported', async (t) => {
  const s = setup(t, { status: 'failed exit=1 commits=0' });
  const original = s.assessor.deps.record;
  let interrupted = false;
  s.assessor.deps.record = (event) => {
    const result = original(event);
    if (event.type === 'result.reported' && !interrupted) {
      interrupted = true;
      throw new Error('simulated interruption after result.reported');
    }
    return result;
  };
  await s.assessor.tick();
  assert.equal(events(s, 'result.reported').length, 1);
  const restarted = restart(s, original);
  await restarted.tick();
  const emitted = events(s, 'result.reported');
  assert.equal(emitted.length, 1);
  assert.equal(emitted[0].id, `${s.job.id}:${s.job.run}:result.reported`);
});

test('failure replay after an emit throw reaches one result.reported after restart ticks', async (t) => {
  const s = setup(t, { status: 'failed exit=1 commits=0' });
  const original = s.assessor.deps.record;
  let crashed = false;
  s.assessor.deps.record = (event) => {
    if (event.type === 'result.reported' && !crashed) {
      crashed = true;
      throw new Error('simulated result emit crash');
    }
    return original(event);
  };
  await s.assessor.tick();
  assert.equal(events(s, 'result.reported').length, 0);
  const restarted = restart(s, original);
  await restarted.tick();
  await restarted.tick();
  assert.equal(events(s, 'result.reported').length, 1);
  assert.equal(events(s, 'result.reported')[0].id, `${s.job.id}:${s.job.run}:result.reported`);
});

test('success emits worker.done and the verifying owner report and inbox notice', async (t) => {
  const s = setup(t);
  const reports = [];
  const inbox = [];
  s.assessor.deps.record = (event) => {
    reports.push(event);
    return recordCoordination(event, { file: s.coordinationFile, shared: null, now: new Date(NOW) });
  };
  s.assessor.deps.inbox = (event) => inbox.push(event);
  await s.assessor.tick();
  assert.equal(s.store.get(s.job.id).state, 'verifying');
  assert.deepEqual(events(s, 'worker.done').map((event) => event.type), ['worker.done']);
  assert.equal(reports.filter((event) => event.type === 'supervision.report' && event.status === 'verifying').length, 1);
  assert.equal(inbox.filter((event) => event.type === 'supervision.report' && event.status === 'verifying').length, 1);
});

test('recording the deterministic terminal event twice produces one coordination record', (t) => {
  const s = setup(t);
  const event = {
    id: `${s.job.id}:${s.job.run}:worker.done`, type: 'worker.done', project: 'project', objective: 'Terminal emit',
    correlationId: s.job.correlationId, taskId: s.job.taskId, actor: 'hermes', from: 'hermes', to: 'hermes', agent: 'codex', status: 'done'
  };
  assert.equal(recordCoordination(event, { file: s.coordinationFile, shared: null, now: new Date(NOW) }).ok, true);
  assert.equal(recordCoordination(event, { file: s.coordinationFile, shared: null, now: new Date(NOW) }).duplicate, true);
  assert.equal(events(s, 'worker.done').filter((row) => row.id === event.id).length, 1);
});

test('replaying an id older than 2000 newer records appends no raw JSONL line', (t) => {
  const s = setup(t);
  const terminal = {
    id: 'old-terminal', type: 'result.reported', project: 'project', objective: 'Terminal emit',
    correlationId: s.job.correlationId, taskId: s.job.taskId, actor: 'hermes', from: 'hermes', to: 'hermes', agent: 'codex', status: 'failed'
  };
  assert.equal(recordCoordination(terminal, { file: s.coordinationFile, shared: null, now: new Date(NOW) }).ok, true);
  for (let i = 0; i < 2000; i += 1) {
    assert.equal(recordCoordination({ ...terminal, id: `newer-${i}`, type: 'notification' }, { file: s.coordinationFile, shared: null, now: new Date(NOW + i + 1) }).ok, true);
  }
  const before = fs.readFileSync(s.coordinationFile, 'utf8').trim().split('\n').length;
  assert.equal(recordCoordination(terminal, { file: s.coordinationFile, shared: null, now: new Date(NOW) }).duplicate, true);
  const after = fs.readFileSync(s.coordinationFile, 'utf8').trim().split('\n').length;
  assert.equal(after, before);
});

test('failure acknowledges terminalEmit after block so subsequent ticks do not re-emit result.reported', async (t) => {
  const s = setup(t, { status: 'failed exit=1 commits=0' });
  const original = s.assessor.deps.record;
  const calls = [];
  s.assessor.deps.record = (event) => {
    calls.push(event);
    return original(event);
  };
  await s.assessor.tick();
  await s.assessor.tick();
  await restart(s, s.assessor.deps.record).tick();
  const saved = s.store.get(s.job.id);
  assert.equal(saved.state, 'awaiting-orchestrator');
  assert.equal(saved.steps.completion.terminalEmit.pending, false);
  assert.equal(calls.filter((event) => event.type === 'result.reported').length, 1);
  assert.equal(events(s, 'result.reported').length, 1);
});

test('failure acknowledges terminalEmit when record returns undefined', async (t) => {
  const s = setup(t, { status: 'failed exit=1 commits=0' });
  const calls = [];
  s.assessor.deps.record = (event) => { calls.push(event); };
  await s.assessor.tick();
  await s.assessor.tick();
  const saved = s.store.get(s.job.id);
  assert.equal(saved.state, 'awaiting-orchestrator');
  assert.equal(saved.steps.completion.terminalEmit.pending, false);
  assert.equal(calls.filter((event) => event.type === 'result.reported').length, 1);
});

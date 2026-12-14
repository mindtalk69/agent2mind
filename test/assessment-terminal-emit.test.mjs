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

test('a second result.reported for the same failed run records no new JSONL line', async (t) => {
  const s = setup(t, { status: 'failed exit=1 commits=0' });
  const original = s.assessor.deps.record;
  const captured = [];
  s.assessor.deps.record = (event) => {
    if (event.type === 'result.reported') captured.push(event);
    return original(event);
  };
  await s.assessor.tick();
  assert.equal(captured.length, 1);
  assert.equal(events(s, 'result.reported').length, 1);
  assert.equal(events(s, 'result.reported')[0].id, `${s.job.id}:${s.job.run}:result.reported`);

  const beforeLines = fs.readFileSync(s.coordinationFile, 'utf8').trim().split('\n').length;
  const duplicate = original(captured[0]);
  assert.equal(duplicate.ok, true);
  assert.equal(duplicate.duplicate, true);
  const afterLines = fs.readFileSync(s.coordinationFile, 'utf8').trim().split('\n').length;
  assert.equal(afterLines, beforeLines);

  // Replaying the same failed run after an unpersisted transition still yields one result.reported JSONL line.
  s.store.put({ ...s.job, state: 'dispatched', steps: { ...s.job.steps, completion: undefined } });
  await restart(s, original).tick();
  const rawReported = fs.readFileSync(s.coordinationFile, 'utf8').trim().split('\n')
    .filter((line) => JSON.parse(line).type === 'result.reported');
  assert.equal(rawReported.length, 1);
  assert.equal(events(s, 'result.reported').length, 1);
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

for (const failureResult of [{ ok: false }, { disabled: true }]) {
  test(`terminalEmit is not acknowledged when recorder returns ${JSON.stringify(failureResult)}`, async (t) => {
    const s = setup(t);
    const original = s.assessor.deps.record;
    s.assessor.deps.record = () => failureResult;
    await s.assessor.tick();
    let saved = s.store.get(s.job.id);
    assert.equal(saved.state, 'verifying');
    assert.equal(saved.steps.completion.terminalEmit.pending, true);
    assert.equal(saved.steps.completion.terminalEmit.emittedAt, undefined);
    assert.equal(events(s, 'worker.done').length, 0);

    await restart(s, () => failureResult).tick();
    saved = s.store.get(s.job.id);
    assert.equal(saved.steps.completion.terminalEmit.pending, true);
    assert.equal(events(s, 'worker.done').length, 0);

    await restart(s, original).tick();
    saved = s.store.get(s.job.id);
    assert.equal(saved.steps.completion.terminalEmit.pending, false);
    assert.equal(events(s, 'worker.done').length, 1);
  });
}

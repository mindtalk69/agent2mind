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

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-terminal-emit-'));
  const root = path.join(dir, 'project');
  const worktree = path.join(dir, 'worker');
  const storeFile = path.join(dir, 'jobs.jsonl');
  const coordinationFile = path.join(dir, 'coordination.jsonl');
  fs.mkdirSync(root);
  fs.mkdirSync(worktree);
  fs.writeFileSync(path.join(worktree, '.agent-status'), 'state=done exit=0 commits=1 finished=2026-11-28T09:59:00Z\n');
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
  return { store, assessor, coordinationFile, job };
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
  assert.equal(readCoordination({ file: s.coordinationFile, shared: null }).events.filter((event) => event.type === 'worker.done').length, 0);

  const restarted = createAssessor({ ...s.assessor.deps, store: createAssessmentStore({ file: s.store.file }), record: original });
  await restarted.tick();
  await restarted.tick();
  const events = readCoordination({ file: s.coordinationFile, shared: null }).events.filter((event) => event.type === 'worker.done');
  assert.equal(events.length, 1);
  assert.equal(events[0].id, `${s.job.id}:${s.job.run}:worker.done`);
  assert.equal(restarted.deps.store.get(s.job.id).steps.completion.terminalEmit.pending, false);
});

test('recording the deterministic terminal event twice produces one coordination record', (t) => {
  const s = setup(t);
  const event = {
    id: `${s.job.id}:${s.job.run}:worker.done`, type: 'worker.done', project: 'project', objective: 'Terminal emit',
    correlationId: s.job.correlationId, taskId: s.job.taskId, actor: 'hermes', from: 'hermes', to: 'hermes', agent: 'codex', status: 'done'
  };
  assert.equal(recordCoordination(event, { file: s.coordinationFile, shared: null, now: new Date(NOW) }).ok, true);
  assert.equal(recordCoordination(event, { file: s.coordinationFile, shared: null, now: new Date(NOW) }).duplicate, true);
  assert.equal(readCoordination({ file: s.coordinationFile, shared: null }).events.filter((row) => row.id === event.id).length, 1);
});

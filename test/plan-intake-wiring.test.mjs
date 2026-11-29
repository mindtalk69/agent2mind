import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { authorizePlan, createPlanStore } from '../src/plan.mjs';

const NOW = Date.parse('2026-11-29T10:00:00Z');

function setup(t, { planIntake = true, verify = 'node --check src/example.mjs' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-plan-intake-wiring-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const planStore = createPlanStore({ file: path.join(dir, 'plans.jsonl') });
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const result = authorizePlan({
    id: 'plan-example', project: 'example', projectRoot: dir,
    objective: 'Complete the example', state: 'ready',
    tasks: [{
      id: 'T1', objective: 'Implement the example', deliverable: 'Working example',
      acceptance: ['Example passes its checks'], files: ['src/example.mjs'],
      verify, taskType: 'core', capabilities: ['core']
    }]
  }, { at: NOW });
  assert.equal(result.ok, true);
  const plan = planStore.put(result.plan);
  const briefDir = path.join(dir, 'plan-briefs');
  const options = {
    store, planStore, planIntake, now: () => NOW, record: () => {},
    readCaps: () => ({ agents: [] }), readRegistrySnapshot: () => null,
    readEvents: () => [], readRoles: () => ({}),
    dispatch: async () => assert.fail('intake test must not dispatch')
  };
  const assessor = createAssessor(options);
  return { plan, store, options, briefDir, tick: () => assessor.tick({ maxRuns: 0 }) };
}

test('tick submits a ready authorized plan task only once', async (t) => {
  const s = setup(t);
  const first = await s.tick();
  const jobs = s.store.list();
  assert.equal(jobs.length, 1);
  const [job] = jobs;
  assert.deepEqual(first.triggered, [{ id: job.id, reason: 'plan intake' }]);
  assert.deepEqual(first.planIntake.skipped, []);
  assert.equal(job.state, 'queued');
  assert.equal(job.task.planId, s.plan.id);
  assert.equal(job.task.planRevision, s.plan.revision);
  assert.equal(job.task.planTaskId, 'T1');
  assert.equal(job.task.brief, path.join(s.briefDir, `${s.plan.id}-T1-r${s.plan.revision}.md`));
  assert.ok(fs.existsSync(job.task.brief));

  assert.deepEqual((await s.tick()).triggered, []);
  assert.equal(s.store.list().length, 1);
});

test('planIntake false leaves ready tasks unsubmitted', async (t) => {
  const s = setup(t, { planIntake: false });
  const result = await s.tick();
  assert.deepEqual(result.triggered, []);
  assert.deepEqual(s.store.list(), []);
  assert.equal(fs.existsSync(s.briefDir), false);
});

test('an injected assessment store leaves the default plan store unread unless intake is enabled', async (t) => {
  const s = setup(t);
  const { planStore, planIntake, ...overrides } = s.options;
  const previous = process.env.AGENT2MIND_PLANS;
  t.after(() => {
    if (previous === undefined) delete process.env.AGENT2MIND_PLANS;
    else process.env.AGENT2MIND_PLANS = previous;
  });
  process.env.AGENT2MIND_PLANS = planStore.file;
  const readFile = t.mock.method(fs, 'readFileSync');
  const assessor = createAssessor(overrides);
  const result = await assessor.tick({ maxRuns: 0 });
  assert.deepEqual(result.planIntake, { skipped: [] });
  assert.deepEqual(result.triggered, []);
  assert.deepEqual(s.store.list(), []);
  assert.ok(readFile.mock.calls.every(({ arguments: [file] }) => file !== planStore.file));
});

test('tick reports skipped plan tasks', async (t) => {
  const s = setup(t, { verify: '' });
  const result = await s.tick();
  assert.deepEqual(result.triggered, []);
  assert.deepEqual(result.planIntake, {
    skipped: [{ planId: s.plan.id, taskId: 'T1', reason: 'missing: verify' }]
  });
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { inboxNotices } from '../src/notices.mjs';
import { authorizePlan, createPlanStore } from '../src/plan.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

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
    store, planStore, planIntake, now: () => NOW, record: () => {}, inbox: () => {},
    readCaps: () => ({ agents: [] }), readRegistrySnapshot: () => null,
    readEvents: () => [], readRoles: () => ({}),
    dispatch: async () => assert.fail('intake test must not dispatch')
  };
  const assessor = createTestAssessor(options);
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
  const assessor = createTestAssessor(overrides);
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

test('tick sends one failure notice per consecutive intake error text', async (t) => {
  const s = setup(t);
  const inbox = [];
  const initialError = 'intake import failed';
  let errorText = initialError;
  const assessor = createTestAssessor({ ...s.options, inbox: (event) => inbox.push(event),
    importPlanIntake: async () => {
      if (errorText) throw new Error(errorText);
      return import('../src/plan-intake.mjs');
    }
  });
  const tick = () => assessor.tick({ maxRuns: 0 });

  assert.equal((await tick()).planIntake.error, initialError);
  assert.equal(inbox.length, 1);
  const [{ id, ...event }] = inbox;
  assert.match(id, /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/);
  assert.deepEqual(event, {
    type: 'supervision.report', at: new Date(NOW).toISOString(),
    to: 'claude', actor: 'hermes', from: 'hermes', status: 'blocked', severity: 'high',
    project: null, agent: null, detail: 'Plan intake failed: intake import failed',
    requires: ['orchestrator-decision'], data: { source: 'plan-intake' }
  });
  assert.deepEqual(inboxNotices(inbox).map(({ kind }) => kind), ['failure']);
  assert.equal((await tick()).planIntake.error, initialError);
  assert.equal(inbox.length, 1);

  errorText = null;
  assert.equal((await tick()).planIntake.error, undefined);
  assert.equal(inbox.length, 1);
  errorText = initialError;
  assert.equal((await tick()).planIntake.error, initialError);
  assert.equal(inbox.length, 2);
  assert.notEqual(inbox[1].id, id);

  errorText = 'x'.repeat(301);
  assert.equal((await tick()).planIntake.error, errorText);
  assert.equal(inbox.length, 3);
  assert.equal(inbox[2].detail, `Plan intake failed: ${'x'.repeat(300)}`);
});

test('a plan scan failure also reaches the notice bell', async (t) => {
  const s = setup(t);
  const inbox = [];
  const assessor = createTestAssessor({ ...s.options, inbox: (event) => inbox.push(event),
    planStore: { list() { throw new Error('plan store unavailable'); } }
  });

  assert.equal((await assessor.tick({ maxRuns: 0 })).planIntake.error, 'plan store unavailable');
  assert.deepEqual(inboxNotices(inbox).map(({ kind, title }) => ({ kind, title })), [
    { kind: 'failure', title: 'Plan intake failed: plan store unavailable' }
  ]);
});

test('a stale failed review becomes final so intake can submit its replacement', async (t) => {
  const s = setup(t);
  const task = { ...s.plan.tasks[0], taskType: 'review', capabilities: ['review'] };
  s.options.planStore.put({ ...s.plan, tasks: [task] });
  const branch = 'agent/dsh/old-review';
  const inbox = [];
  let status = { state: 'running' };
  const assessor = createTestAssessor({ ...s.options, assess: async () => ({ ok: true, outcome: 'accept' }),
    readRunStatus: async () => status, record: (event) => ({ event }), inbox: (event) => inbox.push(event)
  });
  const { job } = assessor.submit({ ...task, id: 'old-review', project: s.plan.project,
    projectRoot: s.plan.projectRoot, planId: s.plan.id, planRevision: s.plan.revision, planTaskId: task.id,
    authorization: s.plan.authorization
  });
  s.store.put({ ...job, state: 'dispatched', steps: { dispatch: { branch, agent: 'dsh' } } });

  assert.deepEqual((await assessor.tick({ maxRuns: 0 })).triggered, []);
  status = { state: 'failed', exit: 1, commits: 0 };
  const result = await assessor.tick({ maxRuns: 0 });

  assert.equal(s.store.get(job.id).state, 'superseded');
  assert.deepEqual(inbox.map(({ status, severity }) => ({ status, severity })), [
    { status: 'superseded', severity: 'info' }
  ]);
  const fresh = s.store.list().find((row) => row.id !== job.id);
  assert.equal(fresh?.state, 'queued');
  assert.equal(fresh.task.planTaskId, task.id);
  assert.deepEqual(result.triggered, [{ id: fresh.id, reason: 'plan intake' }]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-assessment-readonly-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'assessments.jsonl');
  return { file, store: createAssessmentStore({ file }) };
}

const line = (job) => `${JSON.stringify(job)}\n`;

test('readonly list matches list while exposing a deeply frozen cache', (t) => {
  const { file, store } = fixture(t);
  const job = { id: 'a', state: 'queued', steps: { nested: { values: [1, 2] } } };
  fs.writeFileSync(file, line(job));
  const readonly = store.listReadonly();
  assert.deepEqual(readonly, store.list());
  assert.ok(Object.isFrozen(readonly[0]));
  assert.ok(Object.isFrozen(readonly[0].steps));
  assert.ok(Object.isFrozen(readonly[0].steps.nested.values));
  const clone = store.list();
  clone[0].steps.nested.values.push(3);
  assert.deepEqual(store.listReadonly()[0].steps.nested.values, [1, 2]);
});

test('readonly list reflects appended records', (t) => {
  const { store } = fixture(t);
  store.put({ id: 'first', steps: {} });
  assert.deepEqual(store.listReadonly().map(({ id }) => id), ['first']);
  store.put({ id: 'second', steps: {} });
  assert.deepEqual(store.listReadonly().map(({ id }) => id), ['first', 'second']);
});

test('put clones a record built from a frozen cached job before returning it', (t) => {
  const { file, store } = fixture(t);
  fs.writeFileSync(file, line({
    id: 'frozen-put', state: 'queued', run: 1,
    steps: { nested: { status: 'queued' } }
  }));

  const cached = store.listReadonly()[0];
  assert.ok(Object.isFrozen(cached.steps.nested));

  const saved = store.put({ ...cached, state: 'running' });
  assert.equal(saved.state, 'running');
  assert.doesNotThrow(() => { saved.steps.nested.status = 'mutated after return'; });

  const persisted = store.get('frozen-put');
  assert.equal(persisted.state, 'running');
  assert.equal(persisted.steps.nested.status, 'queued');
});

test('submit clones a frozen incoming task', (t) => {
  const { file, store } = fixture(t);
  const task = {
    id: 'frozen-submit', project: 'test', projectRoot: path.dirname(file),
    objective: 'submit frozen task', deliverable: 'module', acceptance: ['works'],
    files: ['src/task.mjs'], verify: 'npm test', taskType: 'core',
    capabilities: ['core'], tools: [], constraints: [], dependsOn: [], permissions: [],
    impact: 'routine', impactLevel: 'moderate', routine: true,
    authorization: { by: 'claude', dispatch: false, recovery: { maxAttempts: null } }
  };
  fs.writeFileSync(file, line({ id: 'seed', state: 'accepted', task, steps: {} }));

  const frozenTask = store.listReadonly()[0].task;
  assert.ok(Object.isFrozen(frozenTask.acceptance));

  const submitted = store.submit(frozenTask);
  assert.equal(submitted.duplicate, false);
  assert.doesNotThrow(() => { submitted.job.task.acceptance.push('mutated after return'); });

  const persisted = store.get(submitted.job.id);
  assert.deepEqual(persisted.task.acceptance, ['works']);
});

test('reassessment submit returns mutable previous credit outcomes clone', (t) => {
  const { file, store } = fixture(t);
  const task = {
    id: 'credit-reassess', project: 'test', projectRoot: path.dirname(file),
    objective: 'reassess with credit history', deliverable: 'module', acceptance: ['works'],
    files: ['src/task.mjs'], verify: 'npm test', taskType: 'core',
    authorization: { by: 'claude', dispatch: false }
  };
  const initial = store.submit(task).job;
  const prior = { agent: 'dry-agent', at: '2026-12-10T00:00:00.000Z', exhausted: true, signal: '402' };
  store.put({ ...initial, state: 'accepted', previousCreditOutcomes: [prior] });

  const reassessed = store.submit(task, { reassess: 'test reassessment' });
  assert.equal(reassessed.duplicate, false);
  assert.equal(reassessed.job.run, 2);
  assert.doesNotThrow(() => { reassessed.job.previousCreditOutcomes[0].note = 'mutated after return'; });

  const persisted = store.get(reassessed.job.id);
  assert.deepEqual(persisted.previousCreditOutcomes, [prior]);
});

test('block result from a readonly job returns mutable nested steps', async (t) => {
  const { file, store } = fixture(t);
  const projectRoot = path.dirname(file);
  fs.writeFileSync(file, line({
    schema: 1, id: 'readonly-block', taskId: 'readonly-block-task', project: 'test',
    revision: 'test', correlationId: 'test', state: 'queued', run: 1,
    task: { id: 'readonly-block-task', project: 'test', projectRoot, objective: '', authorization: { by: 'claude' } },
    steps: { nested: { status: 'cached' } }, createdAt: new Date().toISOString()
  }));

  const readonlyStore = {
    ...store,
    get(id) { return store.listReadonly().find((job) => job.id === id) ?? null; },
    claim(id) { return store.listReadonly().find((job) => job.id === id) ?? null; }
  };
  const cached = readonlyStore.get('readonly-block');
  assert.ok(Object.isFrozen(cached.steps.nested));

  const assessor = createTestAssessor({
    store: readonlyStore, planIntake: false,
    readRegistryVersion: () => null, record: () => ({}), inbox: () => {}
  });
  const result = await assessor.run('readonly-block');

  assert.equal(result.ok, true);
  assert.equal(result.job.state, 'needs-clarification');
  assert.doesNotThrow(() => { result.job.steps.nested.status = 'mutated after return'; });
  assert.equal(store.get('readonly-block').steps.nested.status, 'cached');
});

test('acknowledgeDispatchAfterCancel returns mutable nested steps clone', (t) => {
  const { file, store } = fixture(t);
  fs.writeFileSync(file, line({
    schema: 1, id: 'cancelled-dispatch', state: 'cancelled', run: 1,
    steps: { dispatch: { status: 'requested', at: new Date().toISOString() }, nested: { status: 'cached' } }
  }));

  const cached = store.listReadonly()[0];
  assert.ok(Object.isFrozen(cached.steps.nested));

  const acknowledged = store.acknowledgeDispatchAfterCancel('cancelled-dispatch', {
    run: 1, branch: 'agent/test', runtime: 'agent-dispatch', ref: null, now: Date.now()
  });

  assert.equal(acknowledged.steps.dispatch.status, 'acknowledged-after-cancel');
  assert.doesNotThrow(() => { acknowledged.steps.nested.status = 'mutated after return'; });
  assert.equal(store.get('cancelled-dispatch').steps.nested.status, 'cached');
});

test('qualified reassessment refusal relies on store writers to clone readonly jobs', async (t) => {
  const { file, store } = fixture(t);
  const projectRoot = path.dirname(file);
  const task = {
    id: 'untrusted', project: 'test', projectRoot, objective: 'test task', deliverable: 'module',
    acceptance: ['works'], files: ['src/task.mjs'], verify: 'npm test', taskType: 'core',
    brief: path.join(projectRoot, 'brief.md'), authorization: { by: 'claude' }, channel: 'remote'
  };
  const job = {
    schema: 1, id: 'asm-untrusted-test', taskId: task.id, project: task.project, revision: 'test',
    correlationId: 'test', state: 'qualified', run: 1, task, requires: ['capacity'],
    steps: { local: { fleetHash: 'old-fleet' } }, createdAt: new Date().toISOString(),
    reportedAt: new Date().toISOString()
  };
  fs.writeFileSync(file, line(job));
  const assessor = createTestAssessor({
    store, projectRoots: [projectRoot], planIntake: false,
    readCaps: () => ({ generatedAt: new Date().toISOString(), agents: [] }),
    readFleet: () => ({ ok: true, assignmentSource: 'local', hash: 'new-fleet', policy: {}, lanes: [] }),
    readRegistryVersion: () => null, readEvents: () => [], record: () => ({}), inbox: () => {}
  });

  const cached = store.listReadonly()[0];
  assert.ok(Object.isFrozen(cached));
  assert.ok(Object.isFrozen(cached.task));
  const result = await assessor.tick();

  assert.deepEqual(result.triggered, []);
  const persisted = store.get(job.id);
  assert.equal(persisted.state, 'awaiting-orchestrator');
  assert.match(persisted.summary, /reassessment refused/);
  assert.deepEqual(persisted.requires, ['orchestrator-decision']);
  assert.equal(persisted.task.id, 'untrusted');
  assert.ok(persisted.reportedAt);
});

test('research review-gate tick with an existing gate works from readonly jobs', async (t) => {
  const { file, store } = fixture(t);
  const projectRoot = path.dirname(file);
  const task = {
    id: 'research-gate', project: 'test', projectRoot, objective: 'research task',
    deliverable: 'report', acceptance: ['reviewed'], files: ['docs/report.md'],
    verify: 'npm test', taskType: 'research', impact: 'routine', impactLevel: 'moderate',
    authorization: { by: 'claude', dispatch: false }
  };
  const job = {
    schema: 1, id: 'asm-research-gate', taskId: task.id, project: task.project, revision: 'test',
    correlationId: 'test', state: 'verifying', run: 1, task,
    steps: {
      reviewGate: {
        hold: true, reasons: ['research reviewer unavailable'], jobs: [], reviewers: [],
        advisoryJobs: [], advisory: [], policy: 'advisory'
      }
    },
    createdAt: new Date().toISOString()
  };
  fs.writeFileSync(file, line(job));

  const cached = store.listReadonly()[0];
  assert.ok(Object.isFrozen(cached));
  assert.ok(Object.isFrozen(cached.steps.reviewGate));

  const assessor = createTestAssessor({
    store, planIntake: false,
    readRoles: () => ({ roles: { reviewer: { reviewerPolicy: 'advisory' } } }),
    readCaps: () => ({ generatedAt: new Date().toISOString(), agents: [] }),
    readRegistryVersion: () => null, readEvents: () => [], record: () => ({}), inbox: () => {}
  });
  await assessor.tick();

  const persisted = store.get(job.id);
  assert.equal(persisted.state, 'awaiting-orchestrator');
  assert.match(persisted.summary, /research reviewer unavailable/);
  assert.deepEqual(persisted.requires, ['orchestrator-decision']);
});

test('readonly list is at least 10x faster than cloning a large cache', (t) => {
  const { file, store } = fixture(t);
  const payload = 'x'.repeat(50 * 1024);
  fs.writeFileSync(file, Array.from({ length: 500 }, (_, i) => line({ id: `job-${i}`, payload, steps: { phase: { status: 'done' } } })).join(''));
  assert.equal(store.listReadonly().length, 500);
  // Warm, alternate order to avoid charging either method for the initial parse.
  let cloneDuration = 0;
  let readonlyDuration = 0;
  for (let i = 0; i < 5; i += 1) {
    let start = performance.now();
    store.listReadonly();
    readonlyDuration += performance.now() - start;
    start = performance.now();
    store.list();
    cloneDuration += performance.now() - start;
  }
  assert.ok(cloneDuration / readonlyDuration >= 10, `clone ${cloneDuration.toFixed(2)}ms; readonly ${readonlyDuration.toFixed(2)}ms`);
});

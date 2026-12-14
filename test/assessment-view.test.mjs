import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore, startAssessmentSupervisor } from '../src/assessment.mjs';
import { createPlanStore, authorizePlan } from '../src/plan.mjs';
import { submitReadyPlanTasks } from '../src/plan-intake.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const NOW = Date.parse('2026-12-13T09:00:00.000Z');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-assessment-view-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'assessments.jsonl');
  return { dir, file, store: createAssessmentStore({ file }) };
}

function projectFixture(t) {
  const f = fixture(t);
  const root = path.join(f.dir, 'proj');
  fs.mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'agents', 'fleet.json'), JSON.stringify({
    project: 'proj',
    policy: { exclude: ['claude'], maxConcurrentCeiling: null },
    lanes: [
      { agent: 'codex', lane: 'core', model: 'gpt-5.6-sol', capabilities: ['core'], verifiedAt: new Date(NOW).toISOString() }
    ]
  }));
  fs.writeFileSync(path.join(root, 'brief.md'), '# brief\n');
  const caps = {
    generatedAt: new Date(NOW - 10_000).toISOString(),
    policy: { rules: { core: ['codex'] } },
    agents: [{
      id: 'codex', lane: 'core', enabled: true, ready: true, dispatchable: true,
      currentModel: 'gpt-5.6-sol', flagVerified: true, tasks: ['core'],
      capacity: { status: 'idle', tokenHeadroom: 0.8 },
      models: [{ id: 'gpt-5.6-sol', available: true, context: 200000 }]
    }]
  };
  return { ...f, root, caps };
}

const line = (job) => `${JSON.stringify(job)}\n`;

test('view() returns deeply frozen objects; mutation throws and leaves disk unchanged', (t) => {
  const { file, store } = fixture(t);
  const initial = line({
    id: 'job-1',
    taskId: 't1',
    state: 'queued',
    task: { id: 't1', acceptance: ['a'], files: ['src/a.mjs'] },
    steps: { local: { nested: { list: [1, 2] } } }
  });
  fs.writeFileSync(file, initial);

  const viewed = store.view();
  assert.equal(viewed.length, 1);
  assert.ok(Object.isFrozen(viewed[0]));
  assert.ok(Object.isFrozen(viewed[0].task));
  assert.ok(Object.isFrozen(viewed[0].task.acceptance));
  assert.ok(Object.isFrozen(viewed[0].steps.local.nested.list));

  assert.throws(() => { viewed[0].state = 'accepted'; }, TypeError);
  assert.throws(() => { viewed[0].task.acceptance.push('b'); }, TypeError);
  assert.throws(() => { viewed[0].steps.local.nested.list[0] = 99; }, TypeError);

  assert.equal(fs.readFileSync(file, 'utf8'), initial);
  assert.deepEqual(store.view(), store.list());
});

test('view() and list() are deep-equal across initial load, append-only update, and full reload', (t) => {
  const { file, store } = fixture(t);
  const job1 = { id: 'j1', taskId: 't1', state: 'queued', steps: { a: { tags: ['x'] } } };
  const job2 = { id: 'j2', taskId: 't2', state: 'accepted', steps: { b: { count: 2 } } };
  fs.writeFileSync(file, line(job1) + line(job2));
  assert.deepEqual(store.view(), store.list());

  // Append-only update: new record plus update to an existing job.
  const job2Updated = { ...job2, state: 'superseded', steps: { b: { count: 3 } } };
  const job3 = { id: 'j3', taskId: 't3', state: 'dispatched', steps: { dispatch: { agent: 'codex' } } };
  fs.appendFileSync(file, line(job2Updated) + line(job3));
  assert.deepEqual(store.view(), store.list());
  assert.equal(store.view().length, 3);
  assert.ok(Object.isFrozen(store.view().find((j) => j.id === 'j3').steps.dispatch));

  // Full reload (rewrite with shorter content so the store reloads from offset 0).
  const replacement = { id: 'j4', taskId: 't4', state: 'queued', steps: { meta: { ok: true } } };
  fs.writeFileSync(file, line(replacement));
  assert.deepEqual(store.view(), store.list());
  assert.deepEqual(store.view(), [replacement]);
  assert.ok(Object.isFrozen(store.view()[0].steps.meta));
});

test('dependency check handles accepted, missing, and non-accepted deps with one view() read', async (t) => {
  const { dir, file, store, root, caps } = projectFixture(t);
  fs.writeFileSync(file, [
    line({ id: 'asm-dep-ok', taskId: 'dep-accepted', project: 'proj', state: 'accepted', steps: {} }),
    line({ id: 'asm-dep-pending', taskId: 'dep-queued', project: 'proj', state: 'queued', steps: {} }),
    line({ id: 'asm-dep-cancelled', taskId: 'dep-cancelled', project: 'proj', state: 'cancelled', steps: {} })
  ].join(''));

  let listCalls = 0;
  let viewCalls = 0;
  const wrappedStore = {
    ...store,
    list() { listCalls += 1; return store.list(); },
    view() { viewCalls += 1; return store.view(); }
  };

  const makeAssessor = () => createTestAssessor({
    store: wrappedStore,
    planStore: createPlanStore({ file: path.join(dir, 'plans.jsonl') }),
    planIntake: false,
    now: () => NOW,
    readCaps: () => caps,
    readRegistrySnapshot: () => null,
    readRegistryVersion: () => null,
    readEvents: () => [],
    aa: async () => ({ ok: false, error: 'offline' }),
    modelgrep: async () => ({ ok: false, error: 'offline' }),
    ranking: async () => ({ ok: false, error: 'offline' }),
    jev: async () => ({ ok: true, outcome: 'accept', probability: 0.9, confidence: 0.9 }),
    dispatch: async ({ lane }) => ({ ok: true, branch: `agent/${lane.agent}/dep-test` }),
    record: () => ({ ok: true, event: {} }),
    inbox: () => {}
  });

  const basePkg = (id, dependsOn) => ({
    id,
    project: 'proj',
    projectRoot: root,
    objective: `Run ${id}`,
    deliverable: 'output',
    acceptance: ['works'],
    files: ['src/a.mjs'],
    verify: 'npm test',
    taskType: 'core',
    brief: path.join(root, 'brief.md'),
    dependsOn,
    authorization: { by: 'claude', dispatch: true }
  });

  // 1. All accepted -> proceeds to dispatch without calling store.list()
  const okAssessor = makeAssessor();
  const okSub = okAssessor.submit(basePkg('task-ok', ['dep-accepted']));
  viewCalls = 0;
  listCalls = 0;
  const okRun = await okAssessor.run(okSub.job.id);
  assert.equal(okRun.job.state, 'dispatched');
  assert.equal(listCalls, 0);
  // liveEligibility calls view() once + dependency check calls view() once
  assert.equal(viewCalls, 2);

  // 2. Missing + non-accepted (queued & cancelled) deps -> blocked listing all unmet deps, single view() for dep check
  const blockedAssessor = makeAssessor();
  const blockedSub = blockedAssessor.submit(basePkg('task-blocked', ['dep-accepted', 'dep-missing', 'dep-queued', 'dep-cancelled']));
  viewCalls = 0;
  listCalls = 0;
  const blockedRun = await blockedAssessor.run(blockedSub.job.id);
  assert.equal(blockedRun.job.state, 'blocked');
  assert.match(blockedRun.job.summary, /dependencies not accepted: dep-missing, dep-queued, dep-cancelled/);
  assert.equal(listCalls, 0);
  // Still only 2 view() calls (1 in liveEligibility, 1 hoisted for all 4 dependencies)
  assert.equal(viewCalls, 2);
});

test('save/stage/report and store writers do not mutate frozen view() jobs or return frozen nested steps', async (t) => {
  const { dir, file, store, root, caps } = projectFixture(t);
  const nowIso = new Date(NOW).toISOString();
  const job = {
    schema: 1,
    id: 'asm-frozen-writers',
    taskId: 'frozen-writers',
    project: 'proj',
    revision: 'rev1',
    correlationId: 'corr-1',
    state: 'queued',
    run: 1,
    task: {
      id: 'frozen-writers',
      project: 'proj',
      projectRoot: root,
      objective: 'Exercise stage/report/save on frozen view job',
      deliverable: 'result',
      acceptance: ['passes'],
      files: ['src/x.mjs'],
      verify: 'npm test',
      taskType: 'core',
      capabilities: ['core'],
      tools: [],
      constraints: [],
      dependsOn: [],
      permissions: [],
      impact: 'routine',
      impactLevel: 'moderate',
      routine: true,
      brief: path.join(root, 'brief.md'),
      authorization: { by: 'claude', dispatch: false, recovery: { maxAttempts: null } }
    },
    steps: { nested: { marker: 'cached' } },
    createdAt: nowIso
  };
  fs.writeFileSync(file, line(job));

  // Force get() and claim() to hand frozen view() jobs directly into stage/report/save.
  const viewOnlyStore = {
    ...store,
    get(id) { return store.view().find((row) => row.id === id) ?? null; },
    claim(id) { return store.view().find((row) => row.id === id) ?? null; }
  };
  assert.ok(Object.isFrozen(viewOnlyStore.get(job.id)));

  const assessor = createTestAssessor({
    store: viewOnlyStore,
    planStore: createPlanStore({ file: path.join(dir, 'plans.jsonl') }),
    planIntake: false,
    now: () => NOW,
    readCaps: () => caps,
    readRegistrySnapshot: () => null,
    readRegistryVersion: () => null,
    readEvents: () => [],
    aa: async () => ({ ok: false, error: 'offline' }),
    modelgrep: async () => ({ ok: false, error: 'offline' }),
    ranking: async () => ({ ok: false, error: 'offline' }),
    jev: async () => ({ ok: true, outcome: 'accept', probability: 0.9, confidence: 0.9 }),
    record: () => ({ ok: true, event: {} }),
    inbox: () => {}
  });

  const runResult = await assessor.run(job.id);
  assert.equal(runResult.ok, true);
  assert.equal(runResult.job.state, 'qualified');
  assert.doesNotThrow(() => { runResult.job.steps.nested.marker = 'mutated-in-caller'; });
  assert.equal(store.get(job.id).steps.nested.marker, 'cached');

  // Verify remaining writer paths also return mutable nested objects when operating on frozen cached records.
  const dispatched = store.put({
    ...store.view().find((row) => row.id === job.id),
    state: 'dispatched',
    steps: {
      dispatch: { agent: 'codex', branch: 'agent/codex/frozen-writers', status: 'acknowledged' }
    }
  });
  const questioned = store.recordRuntimeQuestion(dispatched.id, { run: 1, detail: 'Need input', now: NOW });
  assert.ok(questioned);
  assert.doesNotThrow(() => { questioned.steps.dispatch.agent = 'mutated'; });

  const claimed = store.put({
    ...store.view().find((row) => row.id === job.id),
    state: 'dispatched',
    steps: {
      dispatch: { agent: 'codex', branch: 'agent/codex/frozen-writers', status: 'acknowledged' },
      completion: { branch: 'agent/codex/frozen-writers', claim: { id: 'claim-1', until: new Date(NOW + 60_000).toISOString() } }
    }
  });
  const updatedCompletion = store.updateClaimedCompletion(claimed, { state: 'done', exit: 0, commits: 1 }, NOW);
  assert.ok(updatedCompletion);
  assert.doesNotThrow(() => { updatedCompletion.steps.dispatch.agent = 'mutated'; });

  const credit = store.recordCreditFailure(claimed, nowIso, '402', undefined);
  assert.equal(credit.opened, true);
  assert.doesNotThrow(() => { credit.job.steps.dispatch.agent = 'mutated'; });
});

test('tick(), submitReadyPlanTasks(), and decide() duplicate check use view() without store.list()', async (t) => {
  const { dir, file, store, root, caps } = projectFixture(t);
  const planStore = createPlanStore({ file: path.join(dir, 'plans.jsonl') });
  const authorized = authorizePlan({
    id: 'plan-view',
    revision: 1,
    project: 'proj',
    projectRoot: root,
    objective: 'Check intake without list()',
    state: 'ready',
    tasks: [{
      id: 'P1',
      objective: 'Do P1',
      deliverable: 'done',
      acceptance: ['ok'],
      files: ['src/p1.mjs'],
      verify: 'npm test',
      taskType: 'core',
      capabilities: ['core'],
      routine: true
    }]
  }, { at: NOW });
  assert.equal(authorized.ok, true);
  planStore.put(authorized.plan);

  let listCalls = 0;
  const noListStore = {
    ...store,
    list() { listCalls += 1; throw new Error('store.list() must not be called'); }
  };

  const assessor = createTestAssessor({
    store: noListStore,
    planStore,
    planIntake: true,
    now: () => NOW,
    readCaps: () => caps,
    readRegistrySnapshot: () => null,
    readRegistryVersion: () => null,
    readEvents: () => [],
    aa: async () => ({ ok: false, error: 'offline' }),
    modelgrep: async () => ({ ok: false, error: 'offline' }),
    ranking: async () => ({ ok: false, error: 'offline' }),
    jev: async () => ({ ok: true, outcome: 'accept', probability: 0.9, confidence: 0.9 }),
    dispatch: async ({ lane }) => ({ ok: true, branch: `agent/${lane.agent}/p1` }),
    record: () => ({ ok: true, event: {} }),
    inbox: () => {}
  });

  // First tick triggers plan intake and runs P1 without calling store.list()
  const firstTick = await assessor.tick();
  assert.equal(firstTick.triggered.length, 1);
  assert.equal(firstTick.ran.length, 1);
  assert.equal(listCalls, 0);

  // Explicit submitReadyPlanTasks call also avoids store.list()
  const intake = submitReadyPlanTasks({
    planStore,
    store: noListStore,
    submit: (pkg, opts) => assessor.submit(pkg, opts),
    briefDir: path.join(dir, 'briefs'),
    now: () => NOW
  });
  assert.deepEqual(intake, { submitted: [], skipped: [] });
  assert.equal(listCalls, 0);

  // Duplicate recovery in decide() uses store.view() and returns a mutable clone
  const originalJob = store.get(firstTick.triggered[0].id);
  const replacement = store.put({
    ...originalJob,
    id: `${originalJob.id}-retry`,
    task: { ...originalJob.task, recovery: { failedAttempt: originalJob.id } }
  });
  const dup = assessor.decide({ assessmentId: originalJob.id, decision: 'retry', by: 'claude' });
  assert.equal(dup.ok, true);
  assert.equal(dup.duplicate, true);
  assert.equal(dup.job.id, replacement.id);
  assert.equal(listCalls, 0);
  assert.doesNotThrow(() => { dup.job.task.acceptance.push('mutable'); });
});

test('startAssessmentSupervisor().kick() on accepted job calls store.list() 0 times and structuredClone 0 times', async (t) => {
  const { dir, file, store, root, caps } = projectFixture(t);
  fs.writeFileSync(file, line({
    id: 'asm-accepted-1',
    taskId: 'accepted-1',
    project: 'proj',
    state: 'accepted',
    task: { id: 'accepted-1', project: 'proj', projectRoot: root },
    steps: {}
  }));

  let listCalls = 0;
  let viewCalls = 0;
  const wrappedStore = {
    ...store,
    list() { listCalls += 1; return store.list(); },
    view() { viewCalls += 1; return store.view(); }
  };

  const assessor = createTestAssessor({
    store: wrappedStore,
    planStore: createPlanStore({ file: path.join(dir, 'plans.jsonl') }),
    planIntake: false,
    now: () => NOW,
    readCaps: () => caps,
    readProviderCredits: () => null,
    readRegistrySnapshot: () => null,
    readRegistryVersion: () => null,
    readFleet: () => ({ ok: false, error: 'stubbed' }),
    readEvents: () => [],
    readRoles: () => ({ roles: { reviewer: { reviewerPolicy: 'advisory' } } }),
    readVerdicts: async () => [],
    readProcessLines: () => [],
    readRunStatus: async () => ({ state: 'running' }),
    readStatus: async () => ({ state: 'running' }),
    dispatch: async () => ({ ok: false, error: 'stubbed' }),
    assess: async () => ({ ok: false, error: 'stubbed' }),
    exec: async () => ({ stdout: '', stderr: '' }),
    record: () => ({ ok: true, event: {} }),
    inbox: () => {},
    routingLog: () => {}
  });

  const supervisor = startAssessmentSupervisor({
    assessor,
    intervalMs: 60_000,
    watch: () => ({ on() {}, close() {} })
  });
  t.after(() => supervisor.stop());

  let cloneCalls = 0;
  const originalStructuredClone = globalThis.structuredClone;
  globalThis.structuredClone = function countingStructuredClone(value, options) {
    cloneCalls += 1;
    return originalStructuredClone(value, options);
  };
  try {
    await supervisor.kick();
  } finally {
    globalThis.structuredClone = originalStructuredClone;
  }

  assert.equal(listCalls, 0);
  assert.equal(cloneCalls, 0);
  assert.ok(viewCalls >= 2, `expected store.view() calls from tick and watcher refresh, got ${viewCalls}`);
});

test('submit() superseding an open revision leaves cached view() objects untouched', (t) => {
  const { store } = fixture(t);
  const first = store.submit({
    id: 'superseded-task',
    project: 'proj',
    objective: 'v1',
    acceptance: ['a'],
    files: ['src/a.mjs']
  }, { now: NOW });
  store.put({
    ...first.job,
    lease: { owner: 'worker-1', until: new Date(NOW + 60_000).toISOString() },
    steps: { local: { marker: 'v1' } }
  });

  const before = store.view();
  assert.equal(before.length, 1);
  assert.ok(Object.isFrozen(before[0]));
  assert.ok(Object.isFrozen(before[0].steps.local));

  const second = store.submit({
    id: 'superseded-task',
    project: 'proj',
    objective: 'v2',
    acceptance: ['b'],
    files: ['src/b.mjs']
  }, { now: NOW + 1000 });

  assert.equal(second.duplicate, false);
  assert.equal(before[0].state, 'queued');
  assert.equal(before[0].steps.local.marker, 'v1');
  assert.doesNotThrow(() => { second.job.task.acceptance.push('c'); });

  const after = store.view();
  assert.equal(after.length, 2);
  const superseded = after.find((row) => row.id === first.job.id);
  assert.equal(superseded.state, 'superseded');
  assert.equal(superseded.supersededBy, second.job.id);
  assert.equal(superseded.lease, null);
  assert.equal(superseded.steps.local.marker, 'v1');
  assert.equal(store.get(first.job.id).steps.local.marker, 'v1');
});

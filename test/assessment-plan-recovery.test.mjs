import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore, readProjectFleet } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import {
  createPlanStore, validatePlan, applyValidation, authorizePlan, dispatchGate,
  authorizeRecovery, recordRevalidation, cancelPlan, amendPlan
} from '../src/plan.mjs';
import { readPinnedRoles } from './helpers/pinned-roles.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

function setup(t, { maxAttempts = 2, impact = 'routine', dispatchOk = true, advisoryRoutine, continueFrom } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-plan-recovery-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, 'docs', 'agents'), { recursive: true });
  const workers = ['codex', 'pi'].map((id) => ({
    id, model: `${id}-test`, currentModel: `${id}-test`, enabled: true, ready: true,
    dispatchable: true, capabilities: ['core'], tasks: ['core'], permissions: [],
    capacity: { status: 'idle' }, models: [{ id: `${id}-test`, available: true }]
  }));
  fs.writeFileSync(path.join(dir, 'docs', 'agents', 'fleet.json'), JSON.stringify({
    project: 'test', policy: { recovery: { maxAttempts, unknown: 'reassign' } },
    lanes: workers.map((w) => ({ agent: w.id, lane: 'core', model: w.model }))
  }));
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const planStore = createPlanStore({ file: path.join(dir, 'plans.jsonl') });
  const draft = planStore.draft({
    id: 'plan-recovery', project: 'test', projectRoot: dir,
    objective: 'Implement parser', outcome: 'Parser is covered', scope: { authorizedBy: 'user' },
    tasks: [{ id: 'T1', objective: 'Implement parser', taskType: 'core', capabilities: ['core'],
      files: ['src/parser.mjs'], acceptance: ['parses fixture'], verify: 'npm test', impact }]
  });
  const validation = validatePlan(draft, { workers });
  assert.equal(validation.ok, true);
  const authorized = authorizePlan(applyValidation(draft, validation), { by: 'claude' });
  assert.equal(authorized.ok, true);
  planStore.put(authorized.plan);
  let now = Date.now();
  let outcome = 'accept';
  const dispatched = [];
  const events = [];
  const assessor = createTestAssessor({ readRoles: readPinnedRoles,
    store, planStore, now: () => now, cache: createEvidenceCache({ file: path.join(dir, 'cache.json') }),
    config: { assessor: { advisoryRoutine } },
    readCaps: () => ({ generatedAt: new Date(now).toISOString(), agents: workers }),
    readFleet: readProjectFleet, readRegistrySnapshot: () => null, readRegistryVersion: () => null,
    readEvents: () => [], record: (e) => { events.push(e); return {}; }, inbox: () => {}, routingLog: () => {},
    aa: async () => ({ ok: false, error: 'offline fixture' }),
    modelgrep: async () => ({ ok: false, error: 'offline fixture' }),
    ranking: async () => ({ ok: false, error: 'offline fixture' }),
    assess: async () => ({ ok: true, outcome }),
    dispatch: async ({ lane, job }) => {
      dispatched.push({ agent: lane.agent, id: job.id });
      return { ok: dispatchOk, error: dispatchOk ? null : 'dispatch_error' };
    }
  });
  const initial = assessor.submit({
    id: 'parser-job', project: 'test', projectRoot: dir, objective: 'Implement parser',
    deliverable: 'Parser module', taskType: 'core', capabilities: ['core'], files: ['src/parser.mjs'],
    acceptance: ['parses fixture'], verify: 'npm test', brief: path.join(dir, 'brief.md'), base: 'main', continueFrom, impact,
    planId: draft.id, planRevision: 1, planTaskId: 'T1', authorization: { by: 'claude', dispatch: true }
  }).job;
  const task = () => planStore.get(draft.id).tasks.find((row) => row.id === 'T1');
  const fail = (id, log = 'network ECONNRESET') => assessor.failure({
    assessmentId: id, summary: 'worker exited', stopped: true, log, commits: 0, evidence: { log }
  });
  return { assessor, store, planStore, initial, dispatched, events, task, fail,
    advance: (ms) => { now += ms; }, setOutcome: (value) => { outcome = value; } };
}

test('assessment refuses an option-looking continuation branch', async (t) => {
  const s = setup(t);
  const { job } = s.assessor.submit({ ...s.initial.task, id: 'invalid-continuation', continueFrom: '--foo' });
  const result = await s.assessor.run(job.id);
  assert.equal(result.job.state, 'needs-clarification');
  assert.match(result.job.summary, /continueFrom "--foo" is not a plain git ref/);
  assert.deepEqual(s.dispatched, []);
});

const timeOut = (s, assessmentId, commits) => s.assessor.failure({
  assessmentId, summary: 'worker timed out', stopped: true, exitCode: 124, commits
});

for (const [decision, commits] of [['retry', 1], ['retry', 0], ['reassign', 1]]) {
  test(`${decision} after a timeout with ${commits} ${commits === 1 ? 'commit' : 'commits'} selects the recovery base`, async (t) => {
    const shouldContinue = decision === 'retry' && commits > 0;
    const s = setup(t, { maxAttempts: 0, continueFrom: shouldContinue ? null : 'agent/codex/earlier-attempt' });
    const { job: attempt } = await s.assessor.run(s.initial.id);
    const failure = await timeOut(s, attempt.id, commits);
    assert.equal(failure.job.state, 'awaiting-orchestrator');

    const result = s.assessor.decide({ assessmentId: attempt.id, decision, by: 'claude' });
    assert.equal(result.ok, true);
    assert.equal(result.job.task.continueFrom, shouldContinue ? attempt.steps.dispatch.branch : null);
    assert.equal(result.job.task.base, 'main');
    const { job } = await s.assessor.run(result.job.id);
    assert.equal(job.state, 'dispatched');
    assert.equal(job.steps.dispatch.agent, decision === 'retry' ? attempt.steps.dispatch.agent : 'pi');
  });
}

test('automatic timeout retry continues from the failed branch and a later retry uses the newest branch', async (t) => {
  const s = setup(t, { maxAttempts: 1 });
  const { job: first } = await s.assessor.run(s.initial.id);
  const failure = await timeOut(s, first.id, 1);
  assert.equal(failure.recovery.decision, 'retry');
  const retry = s.store.get(failure.recovery.assessmentId);
  assert.equal(retry.task.continueFrom, first.steps.dispatch.branch);

  const { job: second } = await s.assessor.run(retry.id);
  await timeOut(s, second.id, 1);
  const result = s.assessor.decide({ assessmentId: second.id, decision: 'retry', by: 'claude' });
  assert.equal(result.ok, true);
  assert.equal(result.job.task.continueFrom, second.steps.dispatch.branch);
  assert.notEqual(result.job.task.continueFrom, first.steps.dispatch.branch);
});

test('a timeout hold recorded before continuation was added can recover from its completion evidence', async (t) => {
  const s = setup(t, { maxAttempts: 0 });
  const { job: attempt } = await s.assessor.run(s.initial.id);
  const { job } = await timeOut(s, attempt.id, 1);
  const { continueFromBranch, ...legacyRecommendation } = job.failure.recommendation;
  s.store.put({ ...job, failure: { ...job.failure, evidence: { commits: 1 }, recommendation: legacyRecommendation } });

  const result = s.assessor.decide({ assessmentId: attempt.id, decision: 'retry', by: 'claude' });
  assert.equal(result.ok, true);
  assert.equal(result.job.task.continueFrom, attempt.steps.dispatch.branch);
});

test('plan-backed network failures retry, reassign and dispatch within budget; third failure returns to the orchestrator', async (t) => {
  const s = setup(t);
  assert.equal((await s.assessor.run(s.initial.id)).job.state, 'dispatched');
  const first = await s.fail(s.initial.id);
  assert.equal(first.recommendation.auto, true);
  assert.equal(first.job.state, 'awaiting-retry');
  assert.equal(s.task().state, 'awaiting-orchestrator');
  assert.equal(s.task().failure.agent, 'codex');
  assert.ok(s.task().failure.evidence.includes(s.initial.id));
  s.advance(2 * 60e3);
  await s.assessor.tick();
  assert.equal(s.dispatched.length, 2, 'scheduled retry reaches a real second dispatch');
  assert.equal(s.store.get(s.initial.id).state, 'superseded');
  assert.equal(s.store.get(s.initial.id).failure.scheduled.done, true);
  const retry = s.dispatched[1];
  assert.equal(retry.agent, 'codex');
  assert.equal(s.store.get(retry.id).state, 'dispatched');
  const second = await s.fail(retry.id);
  assert.equal(second.recommendation.auto, true);
  assert.equal(second.recovery.decision, 'reassign');
  assert.equal(s.task().state, 'ready');
  assert.equal(s.task().revalidationRequired, true);
  assert.equal((await s.assessor.run(second.recovery.assessmentId)).job.state, 'dispatched');
  assert.deepEqual(s.dispatched.map((d) => d.agent), ['codex', 'codex', 'pi']);
  assert.equal(s.task().attempt, 3);
  assert.equal(s.task().revalidationRequired, false);
  assert.equal(s.task().assessment.id, second.recovery.assessmentId);
  const third = await s.fail(second.recovery.assessmentId);
  assert.equal(third.recommendation.auto, false);
  assert.equal(third.job.state, 'awaiting-orchestrator');
  assert.equal(s.task().state, 'awaiting-orchestrator');
  assert.match(third.job.summary, /recovery budget used \(2\/2\)/);
  await s.assessor.tick();
  assert.equal(s.dispatched.length, 3, 'exhausted budget queues no fourth dispatch');
});

test('plan-backed unknown failure automatically reassigns to a second dispatch', async (t) => {
  const s = setup(t);
  await s.assessor.run(s.initial.id);
  const failure = await s.fail(s.initial.id, 'unexpected exit');
  assert.equal(failure.recovery.decision, 'reassign');
  assert.equal(s.store.get(s.initial.id).state, 'superseded');
  assert.equal(s.store.get(s.initial.id).failure.scheduled.done, true);
  assert.equal((await s.assessor.run(failure.recovery.assessmentId)).job.state, 'dispatched');
  assert.deepEqual(s.dispatched.map((d) => d.agent), ['codex', 'pi']);
});

for (const immediate of [false, true]) {
  test(`${immediate ? 'immediate' : 'scheduled'} automatic recovery reports a stale revision to the orchestrator instead of success`, async (t) => {
    const s = setup(t);
    await s.assessor.run(s.initial.id);
    const amend = () => {
      const changed = amendPlan(s.planStore.get('plan-recovery'), {}, { affectedTaskIds: ['T1'], reason: 'new scope' });
      assert.equal(changed.ok, true);
      s.planStore.put(changed.plan);
    };
    if (immediate) {
      const record = s.assessor.deps.record;
      s.assessor.deps.record = (event) => {
        const result = record(event);
        // The plan changes after failure is recorded, before immediate recovery authorizes it.
        if (event.type === 'result.reported' && event.data.failure) amend();
        return result;
      };
    }
    const failure = await s.fail(s.initial.id, immediate ? 'unexpected exit' : 'network ECONNRESET');
    if (immediate) {
      assert.equal(failure.ok, false);
      assert.equal(failure.error, 'stale-revision');
    } else {
      assert.equal(failure.job.state, 'awaiting-retry');
      amend();
      s.advance(2 * 60e3);
    }
    const tick = await s.assessor.tick();
    const job = s.store.get(s.initial.id);
    assert.equal(job.state, 'awaiting-orchestrator');
    assert.deepEqual(job.requires, ['orchestrator-decision']);
    assert.match(job.summary, /stale-revision/);
    assert.equal(job.failure.scheduled.done, false);
    assert.deepEqual(tick.triggered, []);
    assert.deepEqual(tick.ran, []);
    assert.equal(s.store.list().length, 1);
    assert.equal(s.dispatched.length, 1);
    assert.ok(s.events.some((event) => event.type === 'assessment.blocked'
      && event.status === 'awaiting-orchestrator' && event.detail.includes('stale-revision')));
    assert.ok(s.events.some((event) => event.type === 'supervision.report'
      && event.status === 'awaiting-orchestrator' && event.detail.includes('stale-revision')));
    await s.assessor.tick();
    assert.equal(s.dispatched.length, 1, 'later ticks leave recovery to the orchestrator');
    assert.equal(s.events.filter((event) => event.status === 'auto-recovered').length, 0);
  });
}

for (const decision of ['retry', 'reassign']) {
  test(`orchestrator ${decision} dispatches once and duplicate decisions preserve the active replacement`, async (t) => {
    const s = setup(t, { maxAttempts: 0 });
    await s.assessor.run(s.initial.id);
    assert.equal((await s.fail(s.initial.id)).job.state, 'awaiting-orchestrator');
    const request = { assessmentId: s.initial.id, decision, by: 'claude', note: 'recover the stopped attempt' };
    const recovery = s.assessor.decide(request);
    assert.equal(recovery.ok, true);
    assert.equal(s.task().state, 'ready');
    assert.equal(s.task().revalidationRequired, true);
    assert.equal(s.assessor.decide(request).job.id, recovery.job.id);
    assert.equal((await s.assessor.run(recovery.job.id)).job.state, 'dispatched');
    const before = s.planStore.get('plan-recovery');
    assert.equal(s.assessor.decide({ ...request, by: 'operator' }).job.id, recovery.job.id);
    assert.deepEqual(s.planStore.get('plan-recovery'), before, 'stale decisions cannot reopen the dispatched task');
    await s.assessor.tick();
    assert.deepEqual(s.dispatched.map((d) => d.agent), ['codex', decision === 'retry' ? 'codex' : 'pi']);
    assert.equal(s.task().attempt, 2);
    assert.equal(s.store.list().length, 2);
  });
}

test('replacement held by JEV keeps revalidation pending until a valid assessment is recorded', async (t) => {
  const s = setup(t, { advisoryRoutine: false });
  await s.assessor.run(s.initial.id);
  const failure = await s.fail(s.initial.id, 'unexpected exit');
  s.setOutcome('escalate');
  assert.equal((await s.assessor.run(failure.recovery.assessmentId)).job.state, 'awaiting-orchestrator');
  assert.equal(s.task().revalidationRequired, true);
  assert.equal(s.dispatched.length, 1);
  assert.equal(dispatchGate(s.planStore.get('plan-recovery'), { taskId: 'T1' }).blockers[0].code, 'revalidation-pending');
  assert.equal(s.assessor.decide({ assessmentId: failure.recovery.assessmentId, decision: 'authorize',
    agent: s.store.get(failure.recovery.assessmentId).steps.local.proposed.agent, by: 'claude', note: 'reviewed escalation' }).ok, true);
  assert.equal((await s.assessor.run(failure.recovery.assessmentId)).job.state, 'dispatched');
  assert.equal(s.task().revalidationRequired, false);
  assert.equal(s.dispatched.length, 2);
});

test('repeating recovery after an interrupted replacement submission resumes without losing the task', async (t) => {
  const s = setup(t, { maxAttempts: 0 });
  await s.assessor.run(s.initial.id);
  await s.fail(s.initial.id);
  const submit = s.store.submit;
  s.store.submit = () => { throw new Error('interrupted submission'); };
  const request = { assessmentId: s.initial.id, decision: 'reassign', by: 'claude' };
  assert.throws(() => s.assessor.decide(request), /interrupted submission/);
  s.store.submit = submit;
  const recovery = s.assessor.decide(request);
  assert.equal(recovery.ok, true);
  assert.equal((await s.assessor.run(recovery.job.id)).job.state, 'dispatched');
  assert.deepEqual(s.dispatched.map((d) => d.agent), ['codex', 'pi']);
});

test('an unrelated job assessment cannot clear the replacement revalidation gate', async (t) => {
  const s = setup(t);
  await s.assessor.run(s.initial.id);
  await s.fail(s.initial.id, 'unexpected exit');
  const unrelated = s.assessor.submit({ ...s.initial.task, id: 'unrelated-job' });
  assert.equal((await s.assessor.run(unrelated.job.id)).job.state, 'awaiting-orchestrator');
  assert.equal(s.task().revalidationRequired, true);
  assert.equal(s.dispatched.length, 1);
});

test('revalidation requires a supplied valid current-revision assessment, even when the task has old approval', async (t) => {
  const s = setup(t);
  await s.assessor.run(s.initial.id);
  await s.fail(s.initial.id, 'unexpected exit');
  const plan = s.planStore.get('plan-recovery');
  for (const assessment of [null, { outcome: 'escalate' }, { outcome: 'accept', revision: 2 }]) {
    const result = recordRevalidation(plan, { taskId: 'T1', assessment });
    assert.equal(result.ok, false);
    assert.equal(result.plan.tasks[0].revalidationRequired, true);
  }
});

test('recovery cannot reopen a task that has no stopped failure', async (t) => {
  const s = setup(t);
  await s.assessor.run(s.initial.id);
  const plan = s.planStore.get('plan-recovery');
  const result = authorizeRecovery(plan, { taskId: 'T1', decision: 'retry' });
  assert.equal(result.ok, false);
  assert.equal(result.plan.tasks[0].state, 'dispatched');
  assert.equal(s.assessor.decide({ assessmentId: s.initial.id, decision: 'retry', by: 'claude' }).ok, false);
});

test('failure of a dispatch can be authorized for recovery', async (t) => {
  const s = setup(t, { dispatchOk: false });
  assert.equal((await s.assessor.run(s.initial.id)).job.state, 'awaiting-orchestrator');
  s.assessor.deps.dispatch = async ({ lane, job }) => { s.dispatched.push({ agent: lane.agent, id: job.id }); return { ok: true }; };
  const recovery = s.assessor.decide({ assessmentId: s.initial.id, decision: 'reassign', by: 'claude' });
  assert.equal(recovery.ok, true);
  assert.equal((await s.assessor.run(recovery.job.id)).job.state, 'dispatched');
  assert.equal(s.dispatched.length, 2);
});

for (const change of ['cancel', 'amend']) {
  test(`${change} prevents a failed old attempt from authorizing recovery`, async (t) => {
    const s = setup(t, { maxAttempts: 0 });
    await s.assessor.run(s.initial.id);
    await s.fail(s.initial.id);
    const plan = s.planStore.get('plan-recovery');
    const changed = change === 'cancel' ? cancelPlan(plan) : amendPlan(plan, {}, { affectedTaskIds: ['T1'], reason: 'new scope' });
    assert.equal(changed.ok, true);
    s.planStore.put(changed.plan);
    const recovery = s.assessor.decide({ assessmentId: s.initial.id, decision: 'reassign', by: 'claude' });
    assert.equal(recovery.ok, false);
    assert.equal(s.store.get(s.initial.id).state, 'awaiting-orchestrator');
    assert.equal(s.store.list().length, 1);
  });
}

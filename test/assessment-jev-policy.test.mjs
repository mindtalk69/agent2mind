import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { createPlanStore, validTaskAssessment } from '../src/plan.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

function setup(t, verdict, { unsurePolicy, advisoryRoutine, assessMai, assess, decisionProfiles } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-jev-policy-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const planStore = createPlanStore({ file: path.join(dir, 'plans.jsonl') });
  const agent = { id: 'codex', enabled: true, ready: true, dispatchable: true,
    currentModel: 'test-model', models: [{ id: 'test-model', available: true }] };
  const events = [];
  const dispatched = [];
  const jev = t.mock.fn(async () => verdict);
  const assessor = createTestAssessor({
    store, planStore, cache: createEvidenceCache({ file: null }),
    config: { assessor: { provider: 'jev', fallback: !!assessMai, assessMai, unsurePolicy, advisoryRoutine } },
    readCaps: () => ({ generatedAt: new Date().toISOString(), agents: [agent] }),
    readRoles: () => decisionProfiles ? { roles: { decisionProfiles }, decisionProfiles } : { roles: {} },
    readFleet: () => ({ ok: true, assignmentSource: 'local', policy: { exclude: [] },
      lanes: [{ agent: agent.id, lane: 'core', model: agent.currentModel }] }),
    readRegistrySnapshot: () => ({ version: 'registry-test', models: {}, workers: [{
      project: 'test', worker: agent.id, key: 'test/codex', lane: 'core',
      configured: { model: agent.currentModel }, observed: { model: agent.currentModel },
      readiness: { modelAvailable: true, ready: true, dispatchable: true, caveats: [] }, outcomes: {}
    }] }),
    readEvents: () => [], record: (event) => { events.push(event); return {}; },
    aa: async () => ({ ok: false, error: 'offline fixture' }),
    modelgrep: async () => ({ ok: false, error: 'offline fixture' }),
    ranking: async () => ({ ok: false, error: 'offline fixture' }),
    jev, assess,
    dispatch: async ({ job }) => { dispatched.push(job.id); return { ok: true }; },
    readRunStatus: () => ({ state: 'failed', exit: 1, commits: 0, logTail: 'network timeout' })
  });
  const submit = (impact, extra = {}) => assessor.submit({
    id: 'test', project: 'test', projectRoot: dir, objective: 'test assessment', deliverable: 'module',
    acceptance: ['tests pass'], files: ['src/test.mjs'], verify: 'npm test', taskType: 'core',
    brief: path.join(dir, 'brief.md'), authorization: { by: 'claude', dispatch: true },
    impact, routine: true, ...extra
  }).job;
  return { assessor, store, planStore, submit, events, dispatched, jev };
}

const escalation = (confidence, level, inScope) => ({
  ok: true, verdict: 'escalate', probability: 0.55, confidence, level, inScope
});

const objection = escalation(0.7, 'wrong');
const apiError = { ok: false, error: 'api_error' };

test('implicit decision profile leaves deps.jev called without profile on assignment and recovery', async (t) => {
  const s = setup(t, { ok: true, verdict: 'accept' });
  const decisionCheck = t.mock.method(s.assessor.deps, 'jev');
  const submitted = s.submit('routine');
  const { job: assigned } = await s.assessor.run(submitted.id);
  assert.equal(decisionCheck.mock.callCount(), 1);
  assert.equal(decisionCheck.mock.calls[0].arguments[1], undefined);
  assert.equal(s.jev.mock.calls[0].arguments.length, 1);

  const failed = s.submit('routine', { id: 'failed', authorization: {
    by: 'claude', dispatch: true, recovery: { maxAttempts: 0 }
  } });
  const dispatchedJob = s.store.get(failed.id);
  s.store.put({ ...dispatchedJob, state: 'dispatched', steps: { ...dispatchedJob.steps,
    local: assigned.steps.local,
    dispatch: { agent: 'codex', branch: 'test-branch' }, completion: { branch: 'test-branch' } } });
  const claimed = s.store.claimCompletion(failed.id, {
    state: 'failed', exit: 1, commits: 0, logTail: 'network timeout', branch: 'test-branch'
  }, { run: dispatchedJob.run, now: Date.now() });
  assert.ok(claimed);
  await s.assessor.failure({ assessmentId: failed.id, stopped: true, summary: 'worker failed', log: 'network timeout' });
  assert.equal(decisionCheck.mock.callCount(), 2);
  const [recovery, recoveryProfile] = decisionCheck.mock.calls[1].arguments;
  assert.match(recovery.decision, /^Recovery:/);
  assert.equal(recoveryProfile, undefined);
  assert.equal(s.jev.mock.calls[1].arguments.length, 1);
});

test('explicit decision profile is passed to deps.jev on assignment and recovery', async (t) => {
  const decisionProfiles = { custom: { provider: 'jev', fallback: [] } };
  const s = setup(t, { ok: true, verdict: 'accept' }, { decisionProfiles });
  const decisionCheck = t.mock.method(s.assessor.deps, 'jev');
  s.assessor.deps.readFleet = () => ({ ok: true, assignmentSource: 'local', policy: { decision: 'custom', exclude: [] },
    lanes: [{ agent: 'codex', lane: 'core', model: 'test-model' }] });
  s.assessor.deps.readRoles = () => ({ decisionProfiles });
  s.assessor.deps.config.assessor.advisoryRoutine = false;
  const submitted = s.submit('routine', { id: 'explicit-assignment' });
  const { job: assigned } = await s.assessor.run(submitted.id);

  assert.equal(decisionCheck.mock.callCount(), 1);
  const [, assignmentProfile] = decisionCheck.mock.calls[0].arguments;
  assert.equal(assignmentProfile?.name, 'custom');
  assert.equal(assignmentProfile?.provider, 'jev');
  assert.equal(s.jev.mock.calls[0].arguments.length, 1);
  assert.equal(s.jev.mock.calls[0].arguments[1], undefined);

  const failed = s.submit('routine', { id: 'explicit-recovery', authorization: {
    by: 'claude', dispatch: true, recovery: { maxAttempts: 0 }
  } });
  s.assessor.deps.readFleet = () => ({ ok: true, policy: { decision: 'custom', recovery: { maxAttempts: 0 } },
    lanes: [{ agent: 'codex', lane: 'core', model: 'test-model' }] });
  const current = s.store.get(failed.id);
  s.store.put({ ...current, state: 'dispatched', steps: { ...current.steps,
    local: assigned.steps.local,
    dispatch: { agent: 'codex', branch: 'explicit-branch' }, completion: { branch: 'explicit-branch' } } });
  const claimed = s.store.claimCompletion(failed.id, {
    state: 'failed', exit: 1, commits: 0, logTail: 'network timeout', branch: 'explicit-branch'
  }, { run: current.run, now: Date.now() });
  assert.ok(claimed);
  await s.assessor.failure({ assessmentId: failed.id, stopped: true, summary: 'worker failed', log: 'network timeout' });
  assert.equal(decisionCheck.mock.callCount(), 2);
  const [recovery, recoveryProfile] = decisionCheck.mock.calls[1].arguments;
  assert.match(recovery.decision, /^Recovery:/);
  assert.equal(recoveryProfile?.name, 'custom');
  assert.equal(recoveryProfile?.provider, 'jev');
  assert.equal(s.jev.mock.calls[1].arguments.length, 1);
  assert.equal(s.jev.mock.calls[1].arguments[1], undefined);
});

for (const [name, impact, verdict, jevOutcome, reason] of [
  ['routine objection', 'routine', objection, 'escalate', 'objects'],
  ['routine API error', 'routine', apiError, 'unavailable', 'api_error'],
  ['routine timeout', 'routine', { ok: false, error: 'timeout' }, 'unavailable', 'timeout'],
  ['routine missing key', 'routine', { ok: false, error: 'no_api_key' }, 'unavailable', 'no_api_key'],
  ['routine no answer', 'routine', null, 'unavailable', 'no answer'],
  ['moderate objection', 'moderate', objection, 'escalate', 'objects'],
  ['moderate uncertainty above the cutoff', 'moderate', escalation(0.5, 'best'), 'escalate', 'unsure']
]) {
  test(`JEV advisory routine policy: ${name} dispatches`, async (t) => {
    const s = setup(t, verdict);
    const writePolicy = t.mock.method(s.store, 'writePolicy');
    const { job } = await s.assessor.run(s.submit(impact).id);
    const { outcome, via, policyRef } = job.steps.jev;
    assert.equal(job.state, 'dispatched');
    assert.deepEqual(s.dispatched, [job.id]);
    assert.equal(outcome, 'accept');
    assert.equal(via, 'policy-advisory-routine');
    assert.equal(job.steps.jev.jevOutcome, jevOutcome);
    assert.equal(policyRef, 'jev-advisory-routine/2026-12-06');
    const verified = s.events.find((event) => event.type === 'assignment.verified');
    assert.equal(verified.to, 'claude');
    assert.equal(verified.detail, `JEV ${jevOutcome} (${reason}) for codex/test-model; proceeded under ${policyRef} (impact moderate)`);
    assert.equal(writePolicy.mock.callCount(), 0);
    assert.deepEqual(s.store.readPolicies().policies, {});
  });
}

for (const [name, impact, verdict, advisoryRoutine, reason] of [
  ['high-impact objection', 'high', objection, undefined, /JEV escalated the routing decision/],
  ['high-impact API error', 'high', apiError, undefined, /JEV is unavailable \(api_error\)/],
  ['routine objection with advisory disabled', 'routine', objection, false, /JEV escalated the routing decision/]
]) {
  test(`JEV advisory routine policy: ${name} holds`, async (t) => {
    const s = setup(t, verdict, { advisoryRoutine });
    const { job } = await s.assessor.run(s.submit(impact).id);
    assert.equal(job.state, 'awaiting-orchestrator');
    assert.deepEqual(s.dispatched, []);
    assert.match(job.summary, reason);
    assert.ok(!s.events.some((event) => event.type === 'assignment.verified'));
  });
}

for (const [name, impact, verdict, impactLevel, jevClass, proceed, unsurePolicy] of [
  ['low uncertainty', 'low', escalation(0.2), 'low', 'unsure', true],
  ['moderate with confidence below the cutoff', 'moderate', escalation(0.2), 'moderate', 'unsure', true],
  ['moderate ranked best with sufficient scope', 'moderate', escalation(0.48, 'best', 0.52), 'moderate', 'unsure', true],
  ['moderate ranked plausible at the scope cutoff', 'moderate', escalation(0.48, 'plausible', 0.5), 'moderate', 'unsure', true],
  ['moderate ranked best with insufficient scope', 'moderate', escalation(0.48, 'best', 0.45), 'moderate', 'unsure', false],
  ['moderate ranked best with null scope', 'moderate', escalation(0.48, 'best', null), 'moderate', 'unsure', false],
  ['moderate ranked best below a raised scope cutoff', 'moderate', escalation(0.48, 'best', 0.52),
    'moderate', 'unsure', false, { moderateMinInScopeWhenAgrees: 0.6 }],
  ['moderate ranked best with null scope and a zero scope cutoff', 'moderate', escalation(0.48, 'best', null),
    'moderate', 'unsure', false, { moderateMinInScopeWhenAgrees: 0 }],
  ['moderate without agreement and above a lowered confidence cutoff', 'moderate', escalation(0.35, 'risky', 0.8),
    'moderate', 'unsure', false, { moderateMaxConfidence: 0.3 }],
  ['moderate at the cutoff', 'moderate', escalation(0.4, 'best'), 'moderate', 'unsure', false],
  ['high even with zero confidence', 'high', escalation(0, 'best'), 'high', 'unsure', false],
  ['high ranked best with sufficient scope', 'high', escalation(0.9, 'best', 0.69), 'high', 'unsure', false],
  ['low with a confident objection', 'low', escalation(0.7, 'wrong'), 'low', 'objects', false],
  ['low with a scope objection', 'low', escalation(0.2, 'risky', 0.3), 'low', 'objects', false],
  ['moderate with low confidence and inScope above the scope cutoff', 'moderate', escalation(0.05, 'risky', 0.45), 'moderate', 'unsure', true],
  ['moderate with low confidence and inScope below the scope cutoff', 'moderate', escalation(0.05, 'risky', 0.35), 'moderate', 'objects', false],
  ['moderate with a confident objection despite high inScope', 'moderate', escalation(0.45, 'risky', 0.8), 'moderate', 'objects', false],
  ['low with best and low scope', 'low', escalation(0.2, 'best', 0.3), 'low', 'unsure', true],
  ['moderate with plausible and low scope', 'moderate', escalation(0.3, 'plausible', 0.2), 'moderate', 'unsure', true],
  ['low with best and high confidence', 'low', escalation(0.8, 'best', 0.3), 'low', 'unsure', true],
  ['unavailable JEV', 'low', { ok: false, error: 'no_api_key' }, 'low', null, false],
  ['missing impact', undefined, escalation(0.5, 'plausible'), 'moderate', 'unsure', false],
  ['unknown impact', 'unknown', escalation(0.3), 'moderate', 'unsure', true],
  ['moderate with missing confidence', 'moderate', escalation(null, 'best'), 'moderate', 'unsure', false]
]) {
  test(`JEV unsure policy: ${name}`, async (t) => {
    const s = setup(t, verdict, { unsurePolicy, advisoryRoutine: false });
    const submitted = s.submit(impact);
    const { job } = await s.assessor.run(submitted.id);
    assert.equal(job.steps.jev.jevClass ?? null, jevClass);
    assert.equal(job.state, proceed ? 'dispatched' : 'awaiting-orchestrator');
    assert.equal(job.task.impactLevel, impactLevel);
    assert.equal(job.task.impact, impact === 'high' ? 'high' : 'routine');
    assert.equal(job.task.routine, impact !== 'high');
    assert.deepEqual(s.dispatched, proceed ? [job.id] : []);
    if (proceed) {
      const { outcome, via, jevOutcome, jevClass, impactLevel: recordedImpact, probability,
        confidence, inScope, level, policyRef } = job.steps.jev;
      assert.deepEqual({ outcome, via, jevOutcome, jevClass, recordedImpact, probability, confidence, inScope, level, policyRef }, {
        outcome: 'accept', via: 'policy-unsure', jevOutcome: 'escalate', jevClass: 'unsure',
        recordedImpact: impactLevel, probability: 0.55, confidence: verdict.confidence, inScope: verdict.inScope ?? null,
        level: verdict.level ?? null, policyRef: 'jev-unsure-policy/2026-12-04'
      });
      const verified = s.events.find((event) => event.type === 'assignment.verified');
      assert.match(verified.detail, /jev-unsure-policy\/2026-12-04/);
      assert.match(verified.detail, /p=0\.55 conf=/);
      assert.ok(job.summary.includes(`JEV escalate (unsure) p=0.55 conf=${confidence}, proceeded under jev-unsure-policy (impact ${impactLevel})`));
    } else {
      const blocked = s.events.find((event) => event.type === 'assessment.blocked');
      assert.equal(blocked.data.jevClass, jevClass);
      assert.equal(blocked.data.impactLevel, impactLevel);
      assert.match(blocked.detail, verdict.ok ? /JEV escalated the routing decision/ : /JEV is unavailable \(no_api_key\)/);
      assert.ok(!s.events.some((event) => event.type === 'assignment.verified'));
    }
  });
}

test('policy-unsure dispatch never writes a reusable routine policy', async (t) => {
  const s = setup(t, escalation(0.2));
  const writePolicy = t.mock.method(s.store, 'writePolicy');
  const first = s.submit('low');
  assert.equal((await s.assessor.run(first.id)).job.state, 'dispatched');
  assert.equal(s.assessor.decide({ assessmentId: first.id, decision: 'accept', by: 'claude' }).ok, true);
  const next = s.submit('low', { id: 'next' });
  assert.equal((await s.assessor.run(next.id)).job.state, 'dispatched');
  assert.equal(s.jev.mock.callCount(), 2);
  assert.equal(writePolicy.mock.callCount(), 0);
  assert.deepEqual(s.store.readPolicies().policies, {});
});

test('the assessor can override the default actions for low and moderate uncertainty', async (t) => {
  const s = setup(t, escalation(0.5, 'best'), {
    advisoryRoutine: false, unsurePolicy: { low: 'hold', moderateMaxConfidence: 0.6 }
  });
  assert.equal((await s.assessor.run(s.submit('low').id)).job.state, 'awaiting-orchestrator');
  assert.equal((await s.assessor.run(s.submit('moderate', { id: 'moderate' }).id)).job.state, 'dispatched');
});

test('an MS Decision fallback escalation stays held after JEV is unavailable', async (t) => {
  const s = setup(t, { ok: false, error: 'no_api_key' }, {
    advisoryRoutine: false,
    assessMai: async () => ({ ok: true, outcome: 'escalate', provider: 'mai-decision', confidence: 0.2 })
  });
  const { job } = await s.assessor.run(s.submit('low').id);
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.equal(job.steps.jev.outcome, 'escalate');
  assert.equal(s.events.find((event) => event.type === 'assessment.blocked').data.jevClass, null);
});

test('an unsure escalation with no provider stays held', async (t) => {
  const s = setup(t, null, {
    advisoryRoutine: false,
    assess: async () => ({ ...escalation(0.2, 'best', 0.9), outcome: 'escalate' })
  });
  const { job } = await s.assessor.run(s.submit('low').id);
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.equal(job.steps.jev.outcome, 'escalate');
  assert.equal(job.steps.jev.provider, null);
  assert.notEqual(job.steps.jev.via, 'policy-unsure');
  assert.deepEqual(s.dispatched, []);
});

test('an explicit high impact level holds a routine package when JEV is unsure', async (t) => {
  const s = setup(t, escalation(0.2, 'best', 0.9));
  const routine = s.submit('routine');
  const high = s.submit('routine', { impactLevel: 'high' });
  const { job } = await s.assessor.run(high.id);
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.equal(job.task.impactLevel, 'high');
  assert.equal(job.steps.jev.jevClass, 'unsure');
  assert.equal(s.store.get(routine.id).state, 'superseded');
  assert.deepEqual(s.dispatched, []);
});

test('a high-impact plan task holds a linked low-impact package when JEV is unsure', async (t) => {
  const s = setup(t, escalation(0.2, 'best', 0.9));
  const low = s.submit('low', { planId: 'plan-test', planRevision: 1, planTaskId: 'T1' });
  s.planStore.draft({
    id: 'plan-test', project: low.project, projectRoot: low.task.projectRoot,
    objective: low.task.objective, tasks: [{ id: 'T1', impact: 'high' }]
  });
  const { job } = await s.assessor.run(low.id);
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.equal(job.task.impactLevel, 'low');
  assert.equal(job.steps.jev.outcome, 'escalate');
  assert.equal(job.steps.jev.jevClass, 'unsure');
  assert.equal(job.steps.jev.impactLevel, 'high');
  assert.deepEqual(s.dispatched, []);
});

test('reassessing a stored low-impact package preserves its eligibility for the unsure policy', async (t) => {
  const s = setup(t, escalation(0.5, 'best', 0.9));
  const first = s.submit('low');
  assert.equal((await s.assessor.run(first.id)).job.state, 'dispatched');
  assert.equal(s.assessor.decide({ assessmentId: first.id, decision: 'accept', by: 'claude' }).ok, true);

  const reassessed = s.assessor.decide({ assessmentId: first.id, decision: 'reassess', by: 'claude' });
  assert.equal(reassessed.ok, true);
  assert.equal(reassessed.job.id, first.id);
  assert.equal(reassessed.job.run, first.run + 1);
  const { job } = await s.assessor.run(first.id);
  assert.equal(job.task.impactLevel, 'low');
  assert.equal(job.state, 'dispatched');
  assert.equal(job.steps.jev.via, 'policy-unsure');
  assert.deepEqual(s.dispatched, [first.id, first.id]);
});

test('revising a task from low to moderate changes its assessment revision', (t) => {
  const s = setup(t, escalation(0.2));
  const low = s.submit('low');
  const moderate = s.submit('moderate');
  assert.notEqual(low.id, moderate.id);
  assert.equal(s.store.get(low.id).state, 'superseded');
});

test('plan task assessments accept policy-unsure for moderate impact and hold high impact', () => {
  const assessment = { outcome: 'accept', via: 'policy-unsure', policyRef: 'jev-unsure-policy/2026-12-01', revision: 1 };
  const plan = { revision: 1 };
  assert.equal(validTaskAssessment({ impact: 'moderate', assessment }, plan).via, 'policy-unsure');
  assert.equal(validTaskAssessment({ impact: 'high', assessment }, plan).ok, false);
});

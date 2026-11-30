import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { normalizePlan, markDispatched, markVerifying, markTaskAccepted, recordReview, recordFailure, authorizeRecovery, validatePlan, dispatchGate, createPlanStore, effectiveReviewPolicy, REVIEWER_POLICIES } from '../src/plan.mjs';

function dispatched(task = {}, reviewerPolicy) {
  const plan = normalizePlan({ id: 'review-test', objective: 'Test review', state: 'authorized',
    authorization: { revision: 1, by: 'user' }, tasks: [{ id: 'T1', objective: 'Implement', impact: 'high',
      taskType: 'core', files: ['src/example.mjs'], acceptance: ['works'], verify: 'npm test', ...task }] });
  return markDispatched(plan, { taskId: 'T1', agent: 'codex', reviewerPolicy }).plan;
}
const reviewed = (plan, extra = {}) => recordReview(plan, { taskId: 'T1', agent: 'goose', outcome: 'accept', ...extra }).plan;
const accept = (plan) => markTaskAccepted(plan, { taskId: 'T1' });

test('an assessment on review hold requires explicit authority and a matching review reference', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-review-hold-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(dir, 'assessments.jsonl') });
  const assessor = createAssessor({ store, record: () => {} });
  const task = { id: 'example', objective: 'Implement example', projectRoot: dir };
  const held = { id: 'implementation', taskId: task.id, task, state: 'awaiting-orchestrator',
    steps: { dispatch: { agent: 'codex' }, reviewGate: { jobs: ['gate-review'] } } };
  const jevHeld = { ...held, id: 'jev-hold', steps: { jev: { outcome: 'escalate' } } };
  store.put(held);
  store.put(jevHeld);

  const note = 'review:gate-review accept';
  for (const [assessmentId, by, decisionNote] of [
    [held.id, 'hermes (review gate)', note],
    [held.id, undefined, note],
    [held.id, 'claude', 'review:another-review accept'],
    [held.id, 'claude', 'review:gate-review reject'],
    [held.id, 'claude', 'operator override'],
    [jevHeld.id, 'claude', note]
  ]) {
    const before = store.get(assessmentId);
    const result = assessor.decide({ assessmentId, decision: 'accept', by, note: decisionNote });
    assert.equal(result.ok, false, JSON.stringify({ assessmentId, by, note: decisionNote }));
    assert.deepEqual(store.get(assessmentId), before);
  }

  const result = assessor.decide({ assessmentId: held.id, decision: 'accept', by: 'claude', note });
  assert.equal(result.ok, true, result.error);
  const accepted = store.get(held.id);
  assert.equal(accepted.state, 'accepted');
  assert.equal(accepted.acceptedBy, 'claude');
  assert.equal(accepted.reviewRef, 'review:gate-review');
});

test('dispatch creates exactly one routine reviewer task and preserves it on normalization', () => {
  const plan = dispatched();
  const again = markDispatched(plan, { taskId: 'T1', agent: 'codex' }).plan;
  assert.equal(again.tasks.length, 2);
  const review = normalizePlan(again).tasks[1];
  assert.equal(review.id, 'review:T1');
  assert.equal(review.taskType, 'review');
  assert.deepEqual(review.capabilities, ['review']);
  assert.equal(review.impact, 'routine');
  assert.equal(review.origin, 'reviewer-gate');
  assert.deepEqual(review.dependsOn, ['T1']);
});

test('high impact acceptance enforces independent accepted review and resolved findings', () => {
  const plan = dispatched();
  assert.equal(accept(plan).error, 'review-required');
  assert.equal(accept(reviewed(plan, { agent: 'codex' })).error, 'reviewer-not-independent');
  assert.equal(accept(reviewed(plan, { outcome: 'reject' })).error, 'review-rejected');
  assert.equal(accept(reviewed(plan, { findings: [{ severity: 'blocking' }] })).error, 'review-findings-unresolved');
  const next = reviewed(plan, { findings: [{ severity: 'blocking', resolved: true }, { severity: 'advisory' }] });
  assert.equal(accept(next).ok, true);
  assert.equal(plan.tasks[0].reviewer, null);
});

test('routine dispatch adds no review task and reviewer validation rejects malformed records', () => {
  const plan = dispatched({ impact: 'routine' });
  assert.equal(plan.tasks.length, 1);
  assert.equal(recordReview(plan, { taskId: 'unknown' }).error, 'task-unknown');
  assert.equal(recordReview(plan, { taskId: 'T1', agent: 'goose', outcome: 'maybe' }).error, 'invalid-review-outcome');
  assert.equal(recordReview(plan, { taskId: 'T1', outcome: 'accept' }).error, 'reviewer-required');
});

for (const reviewerPolicy of ['mandatory', 'automatic']) {
  test(`routine re-dispatch clears the previous review under ${reviewerPolicy} policy`, () => {
    // The previous attempt may have started before mandatory review was configured.
    const plan = reviewed(dispatched({ impact: 'routine' }));
    const failed = recordFailure(plan, { taskId: 'T1', summary: 'verification failed', stopped: true });
    assert.equal(failed.ok, true);
    const recovery = authorizeRecovery(failed.plan, { taskId: 'T1', decision: 'retry', revalidate: false });
    assert.equal(recovery.ok, true);
    const retry = markDispatched(recovery.plan, { taskId: 'T1', agent: 'codex', reviewerPolicy });
    assert.equal(retry.ok, true);
    assert.equal(retry.task.attempt, 2);
    const acceptance = markTaskAccepted(retry.plan, { taskId: 'T1', reviewerPolicy });
    if (reviewerPolicy === 'mandatory') {
      assert.equal(acceptance.error, 'review-required');
      assert.deepEqual(retry.plan.tasks.map((task) => task.id), ['T1', 'review:T1']);
    } else {
      assert.equal(acceptance.ok, true);
      assert.deepEqual(retry.plan.tasks.map((task) => task.id), ['T1']);
    }
    assert.equal(retry.task.reviewer, null);
  });
}

test('mandatory re-dispatch requeues the previous attempt’s accepted review task', () => {
  const reviewerPolicy = 'mandatory';
  const reviewId = 'review:T1';
  const plan = dispatched({ impact: 'routine' }, reviewerPolicy);
  const verifying = markVerifying(plan, { taskId: 'T1' });
  const reviewDispatch = markDispatched(verifying.plan, { taskId: reviewId, agent: 'goose', reviewerPolicy });
  const review = recordReview(reviewed(reviewDispatch.plan), { taskId: reviewId, agent: 'muse', outcome: 'accept' });
  const accepted = markTaskAccepted(review.plan, { taskId: reviewId, result: { outcome: 'accept' }, reviewerPolicy });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.task.state, 'accepted');

  const failed = recordFailure(accepted.plan, { taskId: 'T1', summary: 'verification failed', stopped: true });
  const recovery = authorizeRecovery(failed.plan, { taskId: 'T1', decision: 'retry', revalidate: false });
  const retry = markDispatched(recovery.plan, { taskId: 'T1', agent: 'codex', reviewerPolicy });
  assert.equal(retry.ok, true);
  assert.equal(retry.task.attempt, 2);
  assert.equal(retry.task.reviewer, null);
  const reviewTasks = retry.plan.tasks.filter((task) => task.id === reviewId);
  assert.deepEqual(reviewTasks.map(({ state, dispatch, result, reviewer }) => ({ state, dispatch, result, reviewer })), [
    { state: 'queued', dispatch: null, result: null, reviewer: null }
  ]);
});

test('mandatory review does not block validation before dispatch', () => {
  const plan = dispatched({ impact: 'routine' });
  plan.tasks[0].dispatch = null;
  assert.equal(validatePlan(plan, { reviewerPolicy: 'mandatory' }).ok, true);
});

test('reviewer can dispatch when implementation is verifying, before acceptance', () => {
  const plan = dispatched();
  assert.equal(dispatchGate(plan, { taskId: 'review:T1' }).blockers[0].code, 'dependency-pending');
  plan.tasks[0].state = 'verifying';
  assert.equal(dispatchGate(plan, { taskId: 'review:T1' }).ok, true);
});

test('effective reviewer policy defaults to automatic and preserves high-impact review', () => {
  assert.deepEqual(REVIEWER_POLICIES, ['disabled', 'advisory', 'automatic', 'mandatory']);
  assert.equal(effectiveReviewPolicy({ impact: 'high' }, 'disabled'), 'automatic', 'high-impact cannot be disabled');
  assert.equal(effectiveReviewPolicy({ impact: 'high' }, 'advisory'), 'automatic');
  assert.equal(effectiveReviewPolicy({ impact: 'high' }, 'mandatory'), 'mandatory');
  assert.equal(effectiveReviewPolicy({ impact: 'routine' }, 'disabled'), 'disabled');
  assert.equal(effectiveReviewPolicy({ impact: 'routine' }, 'bogus'), 'automatic');
});

const securityTask = { capabilities: ['core', 'security'] };
const highImpactTask = { impact: 'high', assessment: { outcome: 'accept' } };
for (const [name, reviewerPolicy, task, reviewRequired] of [
  ['routine implementation', 'mandatory', {}, true],
  ['routine implementation', 'automatic', {}, false],
  ['security implementation', 'automatic', securityTask, true],
  ['security implementation', 'advisory', securityTask, false],
  ['security implementation', 'disabled', securityTask, false],
  ['reviewer-gate task', 'mandatory', { origin: 'reviewer-gate' }, false],
  ['review task type', 'mandatory', { taskType: 'review' }, false],
  ['high-impact implementation', 'mandatory', highImpactTask, true],
  ['high-impact implementation', 'advisory', highImpactTask, true],
  ['high-impact implementation', 'disabled', highImpactTask, true]
]) {
  test(`${reviewerPolicy} policy for ${name} at dispatch, validation and acceptance`, () => {
    const plan = dispatched({ impact: 'routine', ...task }, reviewerPolicy);
    assert.equal(plan.tasks.some((row) => row.id === 'review:T1'), reviewRequired);
    const options = { reviewerPolicy };
    const validation = validatePlan(plan, options);
    const acceptance = markTaskAccepted(plan, { taskId: 'T1', ...options });
    if (reviewRequired) {
      assert.ok(validation.blocking.some((f) => f.taskId === 'T1' && f.code === 'review-required'));
      assert.equal(acceptance.error, 'review-required');
      const reviewedPlan = reviewed(plan);
      assert.equal(validatePlan(reviewedPlan, options).ok, true);
      assert.equal(markTaskAccepted(reviewedPlan, { taskId: 'T1', ...options }).ok, true);
    } else {
      assert.equal(validation.ok, true);
      assert.equal(acceptance.ok, true);
    }
  });
}

test('workplan validate and accept-task use the configured reviewer policy and default to automatic', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-policy-'));
  try {
    const file = path.join(dir, 'plans.jsonl');
    const roles = path.join(dir, 'roles.json');
    const store = createPlanStore({ file });
    const run = (action, ...args) => spawnSync(process.execPath, ['src/cli.mjs', 'workplan', action, 'review-test', ...args, '--json'], {
      encoding: 'utf8', env: {
        ...process.env, AGENT2MIND_PLANS: file, AGENT2MIND_STATE: dir, AGENT2MIND_ROLES: roles,
        AGENT2MIND_DATA: dir, AGENT2MIND_AGENT_HOME: dir, AGENT2MIND_PROJECT_ROOTS: dir, PATH: dir
      }
    });
    const assertReviewRequired = (plan) => {
      store.put(plan);
      const validation = run('validate');
      assert.equal(validation.status, 4, validation.stderr || validation.stdout);
      assert.ok(JSON.parse(validation.stdout).plan.blocking.some((f) => f.code === 'review-required'));
      const acceptance = run('accept-task', '--task', 'T1');
      assert.equal(acceptance.status, 4);
      assert.match(acceptance.stderr, /review-required/);
    };

    const routine = dispatched({ impact: 'routine' });
    fs.writeFileSync(roles, JSON.stringify({ roles: { reviewer: { reviewerPolicy: 'mandatory' } } }));
    assertReviewRequired(routine);
    store.put(reviewed(routine));
    assert.equal(run('accept-task', '--task', 'T1').status, 0);

    fs.rmSync(roles);
    assertReviewRequired(dispatched({ impact: 'routine', ...securityTask }));
    store.put(routine);
    assert.equal(run('validate').status, 0);
    assert.equal(run('accept-task', '--task', 'T1').status, 0);

    fs.writeFileSync(roles, '{');
    store.put(dispatched({ impact: 'routine', ...securityTask }));
    const validation = run('validate');
    assert.equal(validation.status, 4, validation.stderr || validation.stdout);
    assert.ok(JSON.parse(validation.stdout).plan.blocking.some((f) => f.code === 'review-required'));
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('task-review CLI persists outcomes and repeated findings', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'review-gate-'));
  try {
    const file = path.join(dir, 'plans.jsonl');
    const store = createPlanStore({ file });
    store.put(dispatched());
    const run = (...args) => spawnSync(process.execPath, ['src/cli.mjs', 'workplan', 'task-review', 'review-test', '--task', 'T1', '--agent', 'goose', ...args, '--json'], {
      encoding: 'utf8', env: { ...process.env, AGENT2MIND_PLANS: file, AGENT2MIND_STATE: dir }
    });
    const result = run('--outcome', 'accept', '--finding', 'first', '--finding', 'second');
    assert.equal(result.status, 0, result.stderr);
    assert.equal(JSON.parse(result.stdout).ok, true);
    assert.equal(store.get('review-test').tasks[0].reviewer.findings.length, 2);
    assert.equal(accept(store.get('review-test')).error, 'review-findings-unresolved');
    assert.equal(run('--outcome', 'invalid').status, 4);
    assert.equal(run('--outcome', 'accept').status, 0);
    assert.equal(accept(store.get('review-test')).ok, true);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

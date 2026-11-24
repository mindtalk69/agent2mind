import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { normalizePlan, markDispatched, markTaskAccepted, recordReview, validatePlan, dispatchGate, createPlanStore, effectiveReviewPolicy, REVIEWER_POLICIES } from '../src/plan.mjs';

function dispatched(impact = 'high') {
  const plan = normalizePlan({ id: 'review-test', objective: 'Test review', state: 'authorized',
    authorization: { revision: 1, by: 'user' }, tasks: [{ id: 'T1', objective: 'Implement', impact,
      taskType: 'core', files: ['src/example.mjs'], acceptance: ['works'], verify: 'npm test' }] });
  return markDispatched(plan, { taskId: 'T1', agent: 'codex' }).plan;
}
const reviewed = (plan, extra = {}) => recordReview(plan, { taskId: 'T1', agent: 'goose', outcome: 'accept', ...extra }).plan;
const accept = (plan) => markTaskAccepted(plan, { taskId: 'T1' });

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

test('routine work skips review and reviewer validation rejects malformed records', () => {
  const plan = dispatched('routine');
  assert.equal(plan.tasks.length, 1);
  assert.equal(accept(plan).ok, true);
  assert.equal(recordReview(plan, { taskId: 'unknown' }).error, 'task-unknown');
  assert.equal(recordReview(plan, { taskId: 'T1', agent: 'goose', outcome: 'maybe' }).error, 'invalid-review-outcome');
  assert.equal(recordReview(plan, { taskId: 'T1', outcome: 'accept' }).error, 'reviewer-required');
});

test('missing review blocks validation after dispatch but does not prevent initial planning', () => {
  const plan = dispatched();
  assert.ok(validatePlan(plan).blocking.some((f) => f.code === 'review-required'));
  assert.ok(!validatePlan(reviewed(plan)).blocking.some((f) => f.code.startsWith('review-')));
  plan.tasks[0].dispatch = null;
  assert.ok(!validatePlan(plan).blocking.some((f) => f.code === 'review-required'));
});

test('reviewer can dispatch when implementation is verifying, before acceptance', () => {
  const plan = dispatched();
  assert.equal(dispatchGate(plan, { taskId: 'review:T1' }).blockers[0].code, 'dependency-pending');
  plan.tasks[0].state = 'verifying';
  assert.equal(dispatchGate(plan, { taskId: 'review:T1' }).ok, true);
});

test('reviewer policies: disabled/advisory skip, mandatory requires human approval, high-impact never disabled', () => {
  assert.deepEqual(REVIEWER_POLICIES, ['disabled', 'advisory', 'automatic', 'mandatory']);
  assert.equal(effectiveReviewPolicy({ impact: 'high' }, 'disabled'), 'automatic', 'high-impact cannot be disabled');
  assert.equal(effectiveReviewPolicy({ impact: 'high' }, 'advisory'), 'automatic');
  assert.equal(effectiveReviewPolicy({ impact: 'high' }, 'mandatory'), 'mandatory');
  assert.equal(effectiveReviewPolicy({ impact: 'routine' }, 'disabled'), 'disabled');
  assert.equal(effectiveReviewPolicy({ impact: 'routine' }, 'bogus'), 'automatic');

  const plan = dispatched(); // high-impact, no reviewer recorded yet
  assert.equal(markTaskAccepted(plan, { taskId: 'T1' }).error, 'review-required');
  // disabled/advisory on high-impact is bumped to automatic, so review is still required.
  assert.equal(markTaskAccepted(plan, { taskId: 'T1', reviewerPolicy: 'disabled' }).error, 'review-required');

  const reviewedPlan = reviewed(plan); // independent accepted review by goose
  assert.equal(markTaskAccepted(reviewedPlan, { taskId: 'T1', reviewerPolicy: 'mandatory' }).error, 'human-approval-required');
  const humanOk = { ...reviewedPlan, tasks: reviewedPlan.tasks.map((t) => (t.id === 'T1' ? { ...t, humanApproval: true } : t)) };
  assert.equal(markTaskAccepted(humanOk, { taskId: 'T1', reviewerPolicy: 'mandatory' }).ok, true);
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

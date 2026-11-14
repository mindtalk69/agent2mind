import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  draftPlan, startPreparation, submitPlan, validatePlan, applyValidation, finalizePlan, authorizePlan,
  planNeedsHumanApproval, dispatchGate, markDispatched, markRunning, markVerifying, markTaskAccepted,
  acceptPlan, recordFailure, authorizeRecovery, recordRevalidation, amendPlan, cancelPlan,
  recordDecisionReview, recordSkillUse, recordTaskAssessment, planSummary, jevAssessmentState,
  decisionReviewState, dependencyCycles, fileConflicts, createPlanStore, PLAN_STATES,
  PLAN_STATE_LABELS
} from '../src/plan.mjs';
import { evaluateAssignment, validatePreparation } from '../src/delegation.mjs';
import { deriveCoordination } from '../src/coordination.mjs';

const worker = (over = {}) => ({
  id: 'codex', lane: 'core implementation', model: 'gpt-5.6-sol',
  ready: true, dispatchable: true, enabled: true,
  capabilities: ['core'], permissions: ['workspace-write'],
  capacity: { status: 'idle', activeRuns: 0 },
  ...over
});

function planInput(over = {}) {
  return {
    id: 'plan-test',
    project: 'demo',
    projectRoot: '/tmp/demo',
    objective: 'Add a parser and cover it with tests',
    outcome: 'Parser module exists and the suite passes',
    evidence: ['src/parser.mjs does not exist yet'],
    scope: { in: ['src/parser.mjs', 'test/parser.test.mjs'], out: ['network'], authorizedBy: 'user', authorizationRef: 'OBJ-1' },
    approach: 'Small pure parser plus focused tests',
    assumptions: ['Node 20 is the target'],
    stopping: ['npm test is green', 'no unrelated files changed'],
    tasks: [
      {
        id: 'T1', objective: 'Implement parser', taskType: 'core', capabilities: ['core'],
        files: ['src/parser.mjs'], acceptance: ['parses the fixture'], verify: 'npm test',
        dependsOn: [], permissions: ['workspace-write']
      },
      {
        id: 'T2', objective: 'Add parser tests', taskType: 'tests', capabilities: ['tests'],
        files: ['test/parser.test.mjs'], acceptance: ['covers the fixture'], verify: 'npm test',
        dependsOn: ['T1'], permissions: ['workspace-write']
      }
    ],
    ...over
  };
}

function readyPlan(over = {}, validationOptions = {}) {
  const draft = draftPlan(planInput(over));
  const result = validatePlan(draft, { workers: [worker({ id: 'codex', capabilities: ['core', 'tests', 'api', 'docs', 'ui'] })], ...validationOptions });
  assert.equal(result.ok, true, JSON.stringify(result.blocking));
  const ready = applyValidation(draft, result);
  assert.equal(ready.state, 'ready');
  return ready;
}

test('a draft plan cannot dispatch; validation is not execution authorization', () => {
  const draft = draftPlan(planInput());
  assert.equal(draft.state, 'draft');
  assert.equal(draft.revision, 1);
  const gate = dispatchGate(draft, { taskId: 'T1', revision: 1 });
  assert.equal(gate.ok, false);
  assert.equal(gate.blockers[0].code, 'plan-draft');

  const submitted = submitPlan(draft);
  assert.equal(submitted.plan.state, 'validating');
  const validating = dispatchGate(submitted.plan, { taskId: 'T1', revision: 1 });
  assert.equal(validating.ok, false);
  assert.equal(validating.blockers[0].code, 'plan-validating');

  const ready = readyPlan();
  const unauthorized = dispatchGate(ready, { taskId: 'T1', revision: ready.revision });
  assert.equal(unauthorized.ok, false);
  assert.equal(unauthorized.blockers[0].code, 'authorization-missing');
});

test('preparation is a normal Orchestrator duty, not an implementation exception', () => {
  const prepared = evaluateAssignment({
    task: { id: 'P1', preparation: true, action: 'inspect', objective: 'Inspect the parser seam' },
    workers: [worker()]
  });
  assert.equal(prepared.decision, 'prepare');
  assert.equal(prepared.exception, null);
  assert.equal(prepared.preparation, true);
  assert.equal(prepared.orchestrator.permitted, true);
  assert.match(prepared.reasons.join(' '), /normal Orchestrator duty/);

  const disguised = evaluateAssignment({
    task: { id: 'P2', preparation: true, action: 'plan', objective: 'Implement the feature', producesCode: true },
    workers: [worker()]
  });
  assert.equal(disguised.decision, 'blocked');
  assert.match(disguised.reasons.join(' '), /cannot change production code/);

  const investigation = evaluateAssignment({
    task: { id: 'P3', preparation: true, action: 'investigate', objective: 'Find the parser seam', deliverable: 'note' },
    workers: [worker()]
  });
  assert.equal(investigation.decision, 'blocked');
  assert.match(investigation.reasons.join(' '), /limits\.minutes/);
  assert.equal(validatePreparation({ action: 'inspect', objective: 'x' }).valid, true);
});

test('missing acceptance criteria block plan readiness', () => {
  const draft = draftPlan(planInput({
    tasks: [{ id: 'T1', objective: 'Implement', taskType: 'core', files: ['src/parser.mjs'], acceptance: [], verify: 'npm test' }]
  }));
  const result = validatePlan(draft, { workers: [worker()] });
  assert.equal(result.ok, false);
  assert.equal(result.state, 'needs-revision');
  assert.ok(result.blocking.some((f) => f.code === 'acceptance-missing' && f.taskId === 'T1'));
  const applied = applyValidation(draft, result);
  assert.equal(applied.state, 'needs-revision');
  const auth = authorizePlan(applied, { by: 'claude' });
  assert.equal(auth.ok, false);
  assert.equal(auth.error, 'plan-not-ready');
});

test('busy qualified agents cause queuing rather than a blocking plan finding', () => {
  const draft = draftPlan(planInput());
  const result = validatePlan(draft, {
    workers: [worker({ id: 'codex', capabilities: ['core', 'tests'], capacity: { status: 'busy', activeRuns: 2 } })]
  });
  assert.equal(result.ok, true);
  assert.equal(result.state, 'ready');
  assert.equal(result.assignments.T1.status, 'queued');
  assert.equal(result.assignments.T2.status, 'queued');
  assert.ok(result.advisory.some((f) => f.code === 'assignment-queued'));
  assert.equal(result.blocking.some((f) => f.code === 'assignment-queued'), false);
});

test('required JEV checks cannot be silently skipped', () => {
  const draft = draftPlan(planInput({
    tasks: [{
      id: 'T1', objective: 'Change the public API', taskType: 'api', capabilities: ['api'],
      impact: 'high', files: ['src/api.mjs'], acceptance: ['compatible'], verify: 'npm test'
    }]
  }));
  const missing = validatePlan(draft, { workers: [worker({ capabilities: ['api'] })] });
  assert.equal(missing.ok, false);
  assert.equal(missing.state, 'needs-revision');
  assert.ok(missing.blocking.some((f) => f.code === 'assessment-required'));

  const review = decisionReviewState(draft);
  assert.equal(review.required, true);
  assert.equal(decisionReviewState({ ...draft, routinePolicy: { ref: 'policy-1', outcome: 'accept' } }).required, true, 'a routine policy cannot cover a high-impact task');
  assert.equal(review.satisfied, false);
  assert.equal(jevAssessmentState(draft).state, 'pending');

  const reviewed = recordDecisionReview(draft, { source: 'jev', outcome: 'accept', probability: 0.9 });
  assert.equal(jevAssessmentState(reviewed).state, 'accepted');

  const ready = applyValidation(draft, { ...validatePlan(draft, { workers: [worker({ capabilities: ['api'] })] }), ok: true, state: 'ready', blocking: [], findings: [] });
  const authorized = authorizePlan(ready, { by: 'claude' });
  assert.equal(authorized.ok, true);
  const gate = dispatchGate(authorized.plan, { taskId: 'T1', revision: 1 });
  assert.equal(gate.ok, false);
  assert.equal(gate.blockers[0].code, 'assessment-required');
});

test('already authorized work does not demand repeated human approval', () => {
  const ready = readyPlan();
  const first = authorizePlan(ready, { by: 'claude', authority: 'user-approved-objective' });
  assert.equal(first.ok, true);
  assert.equal(first.plan.state, 'authorized');
  assert.equal(planNeedsHumanApproval(first.plan).required, false);

  const again = authorizePlan(first.plan, { by: 'claude' });
  assert.equal(again.ok, true);
  assert.equal(again.duplicate, true);
  assert.equal(again.plan.revision, first.plan.revision);
  assert.equal(again.plan.authorization.at, first.plan.authorization.at);

  const gate = dispatchGate(again.plan, { taskId: 'T1', revision: again.plan.revision });
  assert.equal(gate.ok, true);

  const newScope = readyPlan({ scope: { in: ['src/parser.mjs'], out: [], newScope: true } });
  const needsHuman = authorizePlan(newScope, { by: 'claude' });
  assert.equal(needsHuman.ok, false);
  assert.equal(needsHuman.error, 'human-approval-required');

  const approved = authorizePlan(newScope, { by: 'claude', humanApproval: true });
  assert.equal(approved.ok, true);
});

test('duplicate authorization cannot duplicate execution', () => {
  const ready = readyPlan();
  const authorized = authorizePlan(ready, { by: 'claude' });
  const secondAuth = authorizePlan(authorized.plan, { by: 'claude' });
  assert.equal(secondAuth.duplicate, true);

  const first = markDispatched(authorized.plan, { taskId: 'T1', agent: 'codex', attemptId: 'a1' });
  assert.equal(first.ok, true);
  assert.equal(first.duplicate, false);
  assert.equal(first.plan.tasks.find((task) => task.id === 'T1').attempt, 1);

  const second = markDispatched(first.plan, { taskId: 'T1', agent: 'codex', attemptId: 'a2' });
  assert.equal(second.ok, true);
  assert.equal(second.duplicate, true);
  assert.equal(second.plan.tasks.find((task) => task.id === 'T1').attempt, 1);
  assert.equal(second.plan.tasks.find((task) => task.id === 'T1').dispatch.attemptId, 'a1');

  const gate = dispatchGate(first.plan, { taskId: 'T1', revision: first.plan.revision });
  assert.equal(gate.ok, false);
  assert.equal(gate.duplicate, true);
  assert.equal(gate.blockers[0].code, 'already-dispatched');
});

test('stale plan revisions cannot launch tasks', () => {
  const ready = readyPlan();
  const authorized = authorizePlan(ready, { by: 'claude' });
  assert.equal(authorized.plan.revision, 1);

  const amended = amendPlan(authorized.plan, {}, { reason: 'verification evidence changed', affectedTaskIds: ['T1'] });
  assert.equal(amended.ok, true);
  assert.equal(amended.plan.revision, 2);
  assert.equal(amended.plan.state, 'needs-revision');
  assert.equal(amended.plan.authorization, null);

  const stale = dispatchGate(amended.plan, { taskId: 'T1', revision: 1 });
  assert.equal(stale.ok, false);
  assert.equal(stale.blockers[0].code, 'stale-revision');

  const oldAuth = authorizePlan(amended.plan, { by: 'claude', revision: 1 });
  assert.equal(oldAuth.ok, false);
  assert.equal(oldAuth.error, 'stale-revision');
});

test('a plan amendment preserves completed work and isolates affected tasks', () => {
  const ready = readyPlan({
    tasks: [
      { id: 'T1', objective: 'Implement', taskType: 'core', files: ['src/a.mjs'], acceptance: ['ok'], verify: 'npm test' },
      { id: 'T2', objective: 'Integrate', taskType: 'api', files: ['src/b.mjs'], acceptance: ['ok'], verify: 'npm test', dependsOn: ['T1'] },
      { id: 'T3', objective: 'Document', taskType: 'docs', files: ['docs/a.md'], acceptance: ['ok'], verify: 'npm test', dependsOn: ['T2'] }
    ]
  });
  const authorized = authorizePlan(ready, { by: 'claude' });
  let plan = authorized.plan;
  plan = markDispatched(plan, { taskId: 'T1', agent: 'codex', attemptId: 'a1' }).plan;
  plan = markTaskAccepted(plan, { taskId: 'T1', result: { commit: 'abc123' } }).plan;
  plan = markDispatched(plan, { taskId: 'T2', agent: 'pi', attemptId: 'a2' }).plan;
  plan = markRunning(plan, { taskId: 'T2' }).plan;
  assert.equal(plan.tasks.find((t) => t.id === 'T1').state, 'accepted');
  assert.equal(plan.tasks.find((t) => t.id === 'T2').state, 'running');

  const amended = amendPlan(plan, {}, { reason: 'the integration seam changed', affectedTaskIds: ['T2'] });
  assert.equal(amended.ok, true);
  const byId = new Map(amended.plan.tasks.map((task) => [task.id, task]));
  assert.equal(byId.get('T1').state, 'accepted');
  assert.deepEqual(byId.get('T1').result, { commit: 'abc123' });
  assert.equal(byId.get('T2').state, 'needs-revision');
  assert.equal(byId.get('T3').state, 'blocked');
  assert.equal(amended.plan.authorization, null);
  assert.equal(amended.plan.revision, 2);
  assert.deepEqual(amended.plan.amendments[0].preservedCompleted, ['T1']);
  assert.deepEqual(amended.plan.amendments[0].affectedTaskIds, ['T2']);
});

test('failure recovery returns to the Orchestrator and needs revalidation', () => {
  const ready = readyPlan();
  const authorized = authorizePlan(ready, { by: 'claude' });
  const dispatched = markDispatched(authorized.plan, { taskId: 'T1', agent: 'codex', attemptId: 'a1' });
  assert.equal(dispatched.ok, true);

  const unconfirmed = recordFailure(dispatched.plan, { taskId: 'T1', summary: 'tests failed' });
  assert.equal(unconfirmed.ok, false);
  assert.equal(unconfirmed.error, 'execution_not_confirmed_stopped');

  const failed = recordFailure(dispatched.plan, {
    taskId: 'T1', summary: 'tests failed', evidence: ['npm test: 2 failures'], stopped: true
  });
  assert.equal(failed.ok, true);
  assert.equal(failed.decisionRequired, true);
  assert.equal(failed.task.state, 'awaiting-orchestrator');
  assert.equal(failed.authority, 'orchestrator');
  const stillFailed = dispatchGate(failed.plan, { taskId: 'T1', revision: failed.plan.revision });
  assert.equal(stillFailed.ok, false);
  assert.equal(stillFailed.blockers[0].code, 'task-awaiting-decision');

  const recovery = authorizeRecovery(failed.plan, { taskId: 'T1', decision: 'retry', by: 'claude', note: 'fix the fixture' });
  assert.equal(recovery.ok, true);
  assert.equal(recovery.task.state, 'ready');
  assert.equal(recovery.revalidationRequired, true);
  const needsRevalidation = dispatchGate(recovery.plan, { taskId: 'T1', revision: recovery.plan.revision });
  assert.equal(needsRevalidation.ok, false);
  assert.equal(needsRevalidation.blockers[0].code, 'revalidation-pending');

  const revalidated = recordRevalidation(recovery.plan, {
    taskId: 'T1', assessment: { source: 'jev', outcome: 'accept', probability: 0.8 }
  });
  assert.equal(revalidated.ok, true);
  assert.equal(dispatchGate(revalidated.plan, { taskId: 'T1', revision: revalidated.plan.revision }).ok, true);
});

test('cancellation prevents further dispatch and never triggers recovery', () => {
  const ready = readyPlan();
  const authorized = authorizePlan(ready, { by: 'claude' });
  const cancelled = cancelPlan(authorized.plan, { reason: 'operator stopped the work' });
  assert.equal(cancelled.plan.state, 'cancelled');
  assert.equal(cancelled.plan.tasks.every((task) => task.state === 'cancelled'), true);
  const gate = dispatchGate(cancelled.plan, { taskId: 'T1', revision: cancelled.plan.revision });
  assert.equal(gate.ok, false);
  assert.equal(gate.blockers[0].code, 'plan-cancelled');
  assert.deepEqual(gate.requires, ['operator-restart']);
});

test('the observed lifecycle distinguishes preparation, validation, authorization, execution and acceptance', () => {
  let plan = draftPlan(planInput());
  assert.equal(plan.state, 'draft');
  plan = startPreparation(plan, { phase: 'clarifying' }).plan;
  assert.equal(plan.state, 'clarifying');
  plan = startPreparation(plan, { phase: 'planning' }).plan;
  assert.equal(plan.state, 'planning');
  plan = submitPlan(plan).plan;
  assert.equal(plan.state, 'validating');
  plan = applyValidation(plan, validatePlan(plan, { workers: [worker({ capabilities: ['core', 'tests'] })] }));
  assert.equal(plan.state, 'ready');
  plan = authorizePlan(plan, { by: 'claude' }).plan;
  assert.equal(plan.state, 'authorized');
  plan = markDispatched(plan, { taskId: 'T1', agent: 'codex', attemptId: 'a1' }).plan;
  assert.equal(plan.state, 'executing');
  plan = markRunning(plan, { taskId: 'T1' }).plan;
  plan = markVerifying(plan, { taskId: 'T1' }).plan;
  assert.equal(plan.state, 'verifying');
  plan = markTaskAccepted(plan, { taskId: 'T1', result: { ok: true } }).plan;
  plan = markTaskAccepted(plan, { taskId: 'T2', result: { ok: true } }).plan;
  const accepted = acceptPlan(plan, { by: 'claude' });
  assert.equal(accepted.ok, true);
  assert.equal(accepted.plan.state, 'accepted');
  for (const state of ['clarifying', 'planning', 'draft', 'validating', 'decision-review', 'ready', 'authorized', 'executing', 'verifying', 'accepted', 'needs-revision', 'blocked', 'cancelled']) {
    assert.ok(PLAN_STATES.includes(state), `missing plan state ${state}`);
    assert.ok(PLAN_STATE_LABELS[state], `missing label for ${state}`);
  }
});

test('dependency cycles and overlapping files are blocking; ordered overlaps are allowed', () => {
  const cyclic = planInput({
    tasks: [
      { id: 'T1', objective: 'a', taskType: 'core', files: ['a.mjs'], acceptance: ['ok'], verify: 'npm test', dependsOn: ['T2'] },
      { id: 'T2', objective: 'b', taskType: 'core', files: ['b.mjs'], acceptance: ['ok'], verify: 'npm test', dependsOn: ['T1'] }
    ]
  });
  assert.deepEqual(dependencyCycles(cyclic.tasks), ['T1', 'T2']);
  const cyclicResult = validatePlan(draftPlan(cyclic), { workers: [worker()] });
  assert.ok(cyclicResult.blocking.some((f) => f.code === 'dependency-cycle'));

  const conflicting = planInput({
    tasks: [
      { id: 'T1', objective: 'a', taskType: 'core', files: ['src/shared.mjs'], acceptance: ['ok'], verify: 'npm test' },
      { id: 'T2', objective: 'b', taskType: 'core', files: ['src/shared.mjs'], acceptance: ['ok'], verify: 'npm test' }
    ]
  });
  assert.equal(fileConflicts(conflicting.tasks).length, 1);
  const conflictResult = validatePlan(draftPlan(conflicting), { workers: [worker()] });
  assert.ok(conflictResult.blocking.some((f) => f.code === 'file-conflict'));

  const ordered = planInput({
    tasks: [
      { id: 'T1', objective: 'a', taskType: 'core', files: ['src/shared.mjs'], acceptance: ['ok'], verify: 'npm test' },
      { id: 'T2', objective: 'b', taskType: 'core', files: ['src/shared.mjs'], acceptance: ['ok'], verify: 'npm test', dependsOn: ['T1'] }
    ]
  });
  assert.deepEqual(fileConflicts(ordered.tasks), []);
});

test('the plan store persists revisions, skill uses and separate JEV evidence', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-plan-'));
  const store = createPlanStore({ file: path.join(dir, 'plans.jsonl') });
  const plan = store.draft(planInput({
    tasks: [{ ...planInput().tasks[0], requiresJev: true }, planInput().tasks[1]]
  }));
  assert.equal(store.get(plan.id).revision, 1);
  assert.equal(fs.statSync(store.file).mode & 0o777, 0o600);

  const skilled = recordSkillUse(plan, {
    skill: 'superpowers:writing-plans', source: '~/.claude/skills/writing-plans/SKILL.md',
    artifact: 'tasks/plan-test.md', findings: ['one unresolved interface question'],
    verification: ['npm test'], status: 'used'
  });
  assert.equal(skilled.ok, true);
  store.put(skilled.plan);
  const loaded = store.get(plan.id);
  const summary = planSummary(loaded);
  assert.equal(summary.skillUses.length, 1);
  assert.equal(summary.skillUses[0].skill, 'superpowers:writing-plans');
  assert.deepEqual(summary.skillUses[0].findings, ['one unresolved interface question']);

  const tasked = recordTaskAssessment(loaded, { taskId: 'T1', assessment: { source: 'jev', outcome: 'escalate', detail: 'needs review' } });
  assert.equal(jevAssessmentState(tasked.plan).tasks[0].outcome, 'escalate');
  assert.equal(summary.jev.required, true);
  const redraft = store.draft(planInput({ objective: 'Changed objective' }));
  assert.equal(redraft.revision, 2, 're-saving a draft starts a new revision');
  assert.equal(redraft.state, 'draft');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a plan missing the task verification command cannot be finalized', () => {
  const draft = draftPlan(planInput({
    tasks: [{ id: 'T1', objective: 'Implement', taskType: 'core', files: ['src/a.mjs'], acceptance: ['ok'], verify: '' }]
  }));
  const result = validatePlan(draft, { workers: [worker()] });
  assert.ok(result.blocking.some((f) => f.code === 'verify-missing'));
  const finalized = finalizePlan(draft, result, { by: 'claude' });
  assert.equal(finalized.ok, false);
  assert.equal(finalized.ready, false);
  assert.equal(finalized.plan.state, 'needs-revision');
});


test('coordination exposes plan state, revision and blocking findings without inventing workers', () => {
  const at = '2026-11-14T09:00:00.000Z';
  const base = { project: 'demo', objective: 'Add parser', correlationId: 'plan-c', handoffId: 'plan-c', actor: 'orchestrator' };
  const events = [
    { ...base, id: '1', type: 'plan.preparation', at, data: { planId: 'plan-c', revision: 1, phase: 'planning' } },
    { ...base, id: '2', type: 'plan.drafted', at, data: { planId: 'plan-c', revision: 1 } },
    { ...base, id: '3', type: 'plan.submitted', at, data: { planId: 'plan-c', revision: 1 } },
    {
      ...base, id: '4', type: 'plan.validated', at,
      data: {
        planId: 'plan-c', revision: 1, state: 'needs-revision',
        findings: [{ code: 'acceptance-missing', severity: 'blocking', detail: 'T1 has no acceptance criteria', taskId: 'T1' }]
      }
    }
  ];
  const derived = deriveCoordination(events, { now: Date.parse(at) + 1000 });
  assert.equal(derived.plan.observed, true);
  assert.equal(derived.plan.state, 'needs-revision');
  assert.equal(derived.plan.revision, 1);
  assert.equal(derived.plan.blocking.length, 1);
  assert.equal(derived.plan.orchestratorLabel, 'Resolving findings');
  assert.equal(derived.plan.hermes.stateLabel, 'Awaiting revised plan');
  assert.equal(derived.counts.planBlocking, 1);
  assert.equal(derived.handoffs.length, 0, 'plan events must not be counted as worker handoffs');

  const dispatched = [
    ...events.slice(0, 3),
    { ...base, id: '5', type: 'plan.authorized', at: '2026-11-14T09:01:00.000Z', data: { planId: 'plan-c', revision: 1, authorization: { by: 'claude', revision: 1, at } } },
    {
      ...base, id: '6', type: 'plan.task.dispatched', at: '2026-11-14T09:02:00.000Z',
      taskId: 'T1', agent: 'codex',
      data: { planId: 'plan-c', revision: 1, state: 'executing', task: { id: 'T1', state: 'dispatched', agent: 'codex', attempt: 1, revision: 1 } }
    }
  ];
  const running = deriveCoordination(dispatched, { now: Date.parse('2026-11-14T09:02:30.000Z') });
  assert.equal(running.plan.state, 'executing');
  assert.equal(running.plan.tasks[0].state, 'dispatched');
  assert.equal(running.plan.counts.dispatched, 1);
  assert.equal(running.plan.authorization.revision, 1);
  assert.equal(running.hermes.stateLabel, 'Dispatching approved revision');
  assert.equal(running.handoffs.length, 0);
});

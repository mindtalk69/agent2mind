import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ASSESSMENT_DEFAULTS, createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { planRecovery } from '../src/delegation.mjs';
import { createPlanStore } from '../src/plan.mjs';

function setup(t, maxAttempts = 2, taskRecovery = null, { config, recovery, impact } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-recovery-budget-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'jobs.jsonl');
  const store = createAssessmentStore({ file });
  const events = [];
  const statuses = new Map();
  let now = Date.now();
  const agents = ['codex', 'pi', 'codebuddy'].map((id) => ({
    id, currentModel: 'test', enabled: true, ready: true, dispatchable: true,
    models: [{ id: 'test', available: true }], capacity: { status: 'idle', tokenHeadroom: 'ok' }
  }));
  const options = {
    config, now: () => now, readEvents: () => [],
    planStore: createPlanStore({ file: path.join(dir, 'plans.jsonl') }),
    readFleet: () => ({ ok: true, assignmentSource: 'local', lanes: agents.map(({ id }) => ({
      agent: id, lane: 'core', model: 'test', capabilities: ['core'], permissions: []
    })), policy: { recovery: { maxAttempts, unknown: 'reassign' } } }),
    readRegistrySnapshot: () => null, readRegistryVersion: () => null,
    readCaps: () => ({ generatedAt: new Date(now).toISOString(), agents, policy: { rules: { core: agents.map(({ id }) => id) } } }),
    readRoles: () => ({ reviewer: { reviewerPolicy: 'disabled' } }),
    readRunStatus: async (root, branch) => statuses.get(branch),
    aa: async () => ({ ok: false, error: 'offline fixture' }),
    modelgrep: async () => ({ ok: false, error: 'offline fixture' }),
    ranking: async () => ({ ok: false, error: 'offline fixture' }),
    assess: async () => ({ ok: true, outcome: 'accept' }),
    dispatch: async () => ({ ok: true }),
    record: (e) => { events.push(e); return {}; }, inbox: () => {}, routingLog: () => {}
  };
  const assessor = createAssessor({ ...options, store });
  const submit = (id, runner = assessor, dispatch = false, project = 'test') => runner.submit({
    id, project, projectRoot: dir, taskType: 'core', capabilities: ['core'],
    objective: 'Implement parser', deliverable: 'Parser module', files: ['src/parser.mjs'],
    acceptance: ['parses fixture'], verify: 'npm test', brief: path.join(dir, 'brief.md'),
    recovery, impact, authorization: { by: 'claude', dispatch, ...(taskRecovery ? { recovery: taskRecovery } : {}) }
  }).job;
  const initial = submit('task', assessor, true);
  const dispatch = (id, agent = 'codex') => {
    const job = store.get(id);
    store.put({ ...job, state: 'dispatched', steps: {
      dispatch: { agent, branch: id, status: 'acknowledged' },
      local: { shortlist: agents.map(({ id }) => ({ agent: id, model: 'test', busy: false })) }
    } });
  };
  dispatch(initial.id);
  const fail = async (id, log = 'network ECONNRESET') => {
    const result = await assessor.failure({ assessmentId: id, stopped: true, log, commits: 0 });
    if (result.job?.state === 'awaiting-retry') {
      now = Date.parse(result.job.failure.scheduled.at);
      await assessor.tick({ maxRuns: 0 });
      const next = store.list().find((job) => job.task.recovery?.failedAttempt === id);
      return { ...result, recovery: { assessmentId: next.id, decision: 'retry', agent: result.recommendation.agent } };
    }
    return result;
  };
  return {
    store, assessor, initial, dispatch, fail, events, submit,
    restart: () => createAssessor({ ...options, store: createAssessmentStore({ file }) }),
    advance: (ms) => { now += ms; },
    complete: async (id) => {
      statuses.set(id, { state: 'done', exit: 0, commits: 1, finished: new Date(now).toISOString() });
      await assessor.tick({ maxRuns: 0 });
      assert.equal(store.get(id).state, 'verifying');
    }
  };
}

test('maxAttempts 2 allows two automatic recoveries; the third failure returns to the orchestrator', async (t) => {
  const s = setup(t);
  const first = await s.fail(s.initial.id);
  assert.equal(first.recommendation.auto, true);
  assert.equal(first.recovery.decision, 'retry');
  s.dispatch(first.recovery.assessmentId);
  const second = await s.fail(first.recovery.assessmentId);
  assert.equal(second.recommendation.auto, true, 'the second automatic recovery is still within budget');
  assert.equal(second.recovery.decision, 'reassign');
  assert.equal(second.recovery.agent, 'pi');
  s.dispatch(second.recovery.assessmentId, 'pi');
  const third = await s.fail(second.recovery.assessmentId);
  assert.equal(third.recommendation.auto, false);
  assert.equal(third.job.state, 'awaiting-orchestrator');
  assert.match(third.job.summary, /recovery budget used \(2\/2\)/);
  assert.equal(s.store.list().length, 3, 'no fourth execution is queued');
  assert.equal(s.events.filter((e) => e.data?.autoRecovery).length, 2);
});

for (const budget of [0, 1]) {
  test(`maxAttempts ${budget} permits exactly ${budget} automatic recoveries`, async (t) => {
    const s = setup(t, budget);
    let id = s.initial.id;
    for (let i = 0; i < budget; i += 1) {
      const result = await s.fail(id);
      assert.equal(result.recommendation.auto, true);
      id = result.recovery.assessmentId;
      s.dispatch(id);
    }
    const exhausted = await s.fail(id);
    assert.equal(exhausted.recommendation.auto, false);
    assert.equal(exhausted.job.state, 'awaiting-orchestrator');
  });
}

test('an explicit task budget overrides the project budget in both recovery gates', async (t) => {
  const s = setup(t, 0, { maxAttempts: 2 });
  const first = await s.fail(s.initial.id);
  assert.equal(first.recommendation.auto, true);
  s.dispatch(first.recovery.assessmentId);
  assert.equal((await s.fail(first.recovery.assessmentId)).recommendation.auto, true);
});

test('unknown failures without commits use the configured reassignment policy', async (t) => {
  const s = setup(t);
  const first = await s.fail(s.initial.id, 'unexpected exit');
  assert.equal(first.recommendation.auto, true);
  assert.equal(first.recovery.decision, 'reassign');
});

test('high-impact failures still require the orchestrator within an unused budget', async (t) => {
  const s = setup(t);
  const job = s.store.get(s.initial.id);
  s.store.put({ ...job, task: { ...job.task, impact: 'high' } });
  const failure = await s.fail(s.initial.id);
  assert.equal(failure.recommendation.auto, false);
  assert.equal(failure.job.state, 'awaiting-orchestrator');
});

const creditFailure = 'API error (status 402 Payment Required): Grok Build usage balance exhausted';

for (const [impact, log] of [['routine', creditFailure], ['high', creditFailure], ['high', '429 rate limit resets in 2 hours']]) {
  test(`${impact} ${log} forwards the first failure within a one-attempt budget`, async (t) => {
    const s = setup(t, 1, null, { recovery: { authorizedBy: 'claude' }, impact });
    const result = await s.fail(s.initial.id, log);
    assert.equal(result.recommendation.auto, true);
    assert.equal(result.recovery.decision, 'reassign');
    const replacement = await s.assessor.run(result.recovery.assessmentId);
    assert.equal(replacement.job.state, 'dispatched');
    assert.equal(replacement.job.steps.dispatch.agent, 'pi');
    assert.equal(replacement.job.steps.jev.outcome, 'accept');
    const next = await s.fail(replacement.job.id, log);
    assert.equal(next.job.state, 'awaiting-orchestrator');
    assert.match(next.job.summary, /recovery budget used \(1\/1\)/);
  });
}

for (const log of ['tests failed', 'unexpected exit', '429 rate limit resets in 2 minutes']) {
  test(`high-impact ${log} still returns to the Orchestrator`, async (t) => {
    const s = setup(t, 1, null, { recovery: { authorizedBy: 'claude' }, impact: 'high' });
    const result = await s.fail(s.initial.id, log);
    assert.equal(result.recommendation.auto, false);
    assert.equal(result.job.state, 'awaiting-orchestrator');
  });
}

test('high-impact credit forwarding still holds the replacement when JEV is unsure', async (t) => {
  const s = setup(t, 1, null, { impact: 'high' });
  const result = await s.fail(s.initial.id, creditFailure);
  s.assessor.deps.jev = async () => ({ ok: true, provider: 'jev', outcome: 'escalate', confidence: 0, level: 'best' });
  const replacement = await s.assessor.run(result.recovery.assessmentId);
  assert.equal(replacement.job.steps.local.proposed.agent, 'pi');
  assert.equal(replacement.job.steps.jev.jevClass, 'unsure');
  assert.equal(replacement.job.state, 'awaiting-orchestrator');
  assert.equal(replacement.job.steps.dispatch, undefined);
});

test('a manual replacement uses one budget slot even if reassessed', async (t) => {
  const s = setup(t, 2, null, { recovery: { authorizedBy: 'claude' } });
  const held = await s.fail(s.initial.id, 'tests failed');
  const manual = s.assessor.decide({ assessmentId: held.job.id, decision: 'reassign', by: 'claude' });
  const first = await s.assessor.run(manual.job.id);
  assert.equal(first.job.state, 'dispatched');
  const reassessed = s.assessor.decide({ assessmentId: first.job.id, decision: 'reassess', by: 'claude' });
  assert.equal(reassessed.job.id, manual.job.id);
  s.dispatch(reassessed.job.id, 'pi');
  const forwarded = await s.fail(reassessed.job.id, creditFailure);
  assert.equal(forwarded.recommendation.auto, true);
  s.dispatch(forwarded.recovery.assessmentId, 'codebuddy');
  const exhausted = await s.fail(forwarded.recovery.assessmentId, creditFailure);
  assert.match(exhausted.job.summary, /recovery budget used \(2\/2\)/);
});

test('the assessor defaults to a six-hour credit cooldown', () => {
  assert.equal(ASSESSMENT_DEFAULTS.creditCooldownHours, 6);
});

for (const cooldown of [6, 2]) {
  test(`credit exhaustion persists across restart until the ${cooldown}-hour cooldown ends`, async (t) => {
    const config = cooldown === 6 ? undefined : { creditCooldownHours: cooldown };
    const s = setup(t, 0, null, { config });
    s.store.put({ ...s.store.get(s.initial.id), state: 'queued', steps: {} });
    const before = await s.assessor.run(s.initial.id);
    assert.equal(before.job.steps.dispatch.agent, 'codex');
    const failure = await s.fail(s.initial.id, creditFailure);

    const restarted = s.restart();
    const reassessment = restarted.decide({ assessmentId: s.initial.id, decision: 'reassess', by: 'claude' });
    assert.equal(reassessment.job.run, 2);
    s.advance(cooldown * 3600e3 - 1);
    const dry = await restarted.run(s.submit('dry', restarted).id);
    assert.equal(dry.job.steps.local.proposed.agent, 'pi');
    assert.ok(dry.job.steps.local.ineligible.find((row) => row.agent === 'codex')
      .reasons.includes(`capacity exhausted (credits failure ${failure.job.failure.at})`));

    s.advance(1);
    const after = await restarted.run(s.submit('after', restarted).id);
    assert.equal(after.job.steps.local.proposed.agent, 'codex');
  });
}

test('a later successful worker completion clears the credit cooldown across restart', async (t) => {
  const s = setup(t, 0);
  const success = s.submit('success');
  s.dispatch(success.id);
  await s.fail(s.initial.id, creditFailure);
  const dry = await s.assessor.run(s.submit('dry').id);
  assert.ok(dry.job.steps.local.ineligible.find((row) => row.agent === 'codex')
    .reasons.some((reason) => reason.startsWith('capacity exhausted (credits failure ')));
  s.advance(1000);
  await s.complete(success.id);

  const restarted = s.restart();
  const after = await restarted.run(s.submit('after', restarted).id);
  assert.equal(after.job.steps.local.proposed.agent, 'codex');
});

test('a credit failure is visible during recovery advice and invalidates an in-flight proposal', async (t) => {
  const s = setup(t, 0);
  const assignment = Promise.withResolvers();
  const assignmentStarted = Promise.withResolvers();
  const advice = Promise.withResolvers();
  const adviceStarted = Promise.withResolvers();
  s.assessor.deps.jev = async ({ decision }) => {
    if (decision.startsWith('Assign codex/')) {
      assignmentStarted.resolve();
      await assignment.promise;
    } else if (decision.startsWith('Recovery:')) {
      adviceStarted.resolve();
      await advice.promise;
    }
    return { ok: true, outcome: 'accept' };
  };
  const other = s.submit('in-flight', s.assessor, true, 'other');
  const running = s.assessor.run(other.id);
  await assignmentStarted.promise;
  const failing = s.fail(s.initial.id, creditFailure);
  await adviceStarted.promise;
  assignment.resolve();
  const held = await running;
  advice.resolve();
  await failing;
  assert.equal(held.job.state, 'qualified');
  assert.match(held.job.summary, /codex.*credits failure/);
  await s.assessor.tick();
  assert.equal(s.store.get(other.id).steps.dispatch.agent, 'pi');
});

test('cancelling while credit recovery advice is pending prevents the replacement', async (t) => {
  const s = setup(t, 1, null, { impact: 'high' });
  const entered = Promise.withResolvers();
  const advice = Promise.withResolvers();
  s.assessor.deps.jev = async () => {
    entered.resolve();
    return advice.promise;
  };
  const failing = s.fail(s.initial.id, creditFailure);
  await entered.promise;
  s.assessor.decide({ assessmentId: s.initial.id, decision: 'cancel', by: 'claude' });
  advice.resolve({ ok: true, outcome: 'accept' });
  const result = await failing;
  assert.equal(result.job.state, 'cancelled');
  assert.equal(s.store.list().length, 1);
});

test('cancelling after the failure report still prevents credit forwarding', async (t) => {
  const s = setup(t, 1, null, { impact: 'high' });
  s.assessor.deps.record = (event) => {
    if (event.type === 'result.reported') s.assessor.decide({ assessmentId: s.initial.id, decision: 'cancel', by: 'claude' });
    return {};
  };
  const result = await s.fail(s.initial.id, creditFailure);
  assert.equal(result.job.state, 'cancelled');
  assert.equal(s.store.list().length, 1);
});

test('credit evidence persists even if the failed task plan cannot be updated', async (t) => {
  const s = setup(t, 1);
  const initial = s.store.get(s.initial.id);
  s.store.put({ ...initial, task: { ...initial.task, planId: 'missing-plan', planRevision: 1 } });
  const failure = await s.fail(s.initial.id, creditFailure);
  assert.equal(failure.error, 'plan-missing');
  const next = await s.assessor.run(s.submit('next', s.assessor, false, 'other').id);
  assert.equal(next.job.steps.local.proposed.agent, 'pi');
});

test('Hermes holds a credit failure and names every dry lane when no fallback remains', async (t) => {
  const s = setup(t, 1);
  for (const agent of ['pi', 'codebuddy']) {
    const job = s.submit(agent);
    s.dispatch(job.id, agent);
    await s.fail(job.id, creditFailure);
  }
  const result = await s.fail(s.initial.id, creditFailure);
  assert.equal(result.recommendation.auto, false);
  assert.equal(result.job.state, 'awaiting-orchestrator');
  for (const agent of ['codex', 'pi', 'codebuddy']) assert.match(result.job.summary, new RegExp(agent));
});

test('planRecovery counts recoveries already used and keeps its public exhaustion boundary', () => {
  const workers = [{ id: 'pi', ready: true, dispatchable: true, capabilities: ['core'] }];
  for (const attempts of [0, 1, 2]) {
    const result = planRecovery({ task: { capabilities: ['core'] }, workers,
      policy: { maxDelegatedRecoveryAttempts: 2 }, evidence: { attempts } });
    assert.equal(result.action, attempts < 2 ? 'reassign' : 'blocked');
    assert.equal(result.attempts, attempts);
  }
});

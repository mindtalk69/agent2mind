import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { planRecovery } from '../src/delegation.mjs';
import { applyValidation, authorizePlan, createPlanStore, validatePlan } from '../src/plan.mjs';
import { readProviderCredits } from '../src/provider-credit.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

function setup(t, maxAttempts = 2, taskRecovery = null, { recovery, impact } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-recovery-budget-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'jobs.jsonl');
  const creditFile = path.join(dir, 'provider-credits.json');
  const store = createAssessmentStore({ file });
  const events = [];
  const inbox = [];
  const statuses = new Map();
  let now = Date.now();
  const agents = ['codex', 'pi', 'codebuddy'].map((id) => ({
    id, currentModel: 'test', enabled: true, ready: true, dispatchable: true,
    models: [{ id: 'test', available: true }], capacity: { status: 'idle', tokenHeadroom: 'ok' }
  }));
  const options = {
    now: () => now, readEvents: () => [],
    planStore: createPlanStore({ file: path.join(dir, 'plans.jsonl') }),
    readFleet: () => ({ ok: true, assignmentSource: 'local', lanes: agents.map(({ id }) => ({
      agent: id, lane: 'core', model: 'test', capabilities: ['core'], permissions: []
    })), policy: { recovery: { maxAttempts, unknown: 'reassign' } } }),
    readRegistrySnapshot: () => null, readRegistryVersion: () => null,
    readCaps: () => ({ generatedAt: new Date(now).toISOString(), agents, policy: { rules: { core: agents.map(({ id }) => id) } } }),
    readProviderCredits: (clock) => readProviderCredits(creditFile, { now: clock }),
    readRoles: () => ({ reviewer: { reviewerPolicy: 'disabled' } }),
    readRunStatus: async (root, branch) => statuses.get(branch),
    aa: async () => ({ ok: false, error: 'offline fixture' }),
    modelgrep: async () => ({ ok: false, error: 'offline fixture' }),
    ranking: async () => ({ ok: false, error: 'offline fixture' }),
    assess: async () => ({ ok: true, outcome: 'accept' }),
    dispatch: async () => ({ ok: true }),
    record: (event) => { events.push(event); return { event }; },
    inbox: (event) => inbox.push(event), routingLog: () => {}
  };
  const assessor = createTestAssessor({ ...options, store });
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
    store, assessor, initial, dispatch, fail, events, inbox, submit, agents,
    cli: (...args) => {
      const result = spawnSync(process.execPath, ['src/hermes-cli.mjs', ...args], {
        cwd: new URL('..', import.meta.url), encoding: 'utf8',
        env: { ...process.env, AGENT2MIND_STATE: dir, AGENT2MIND_DATA: dir,
          AGENT2MIND_ASSESSMENTS: file, AGENT2MIND_CAPABILITIES: path.join(dir, 'capabilities.json') }
      });
      assert.ifError(result.error);
      return result;
    },
    setCredits: (status, at = new Date(now).toISOString(), provider = 'openrouter') => fs.writeFileSync(creditFile, JSON.stringify({
      at: new Date(now).toISOString(),
      providers: { [provider]: { status, at } }
    })),
    restart: () => createTestAssessor({ ...options, store: createAssessmentStore({ file }) }),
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

test('credit forwarding preserves exclusions in the recommendation and replacement dispatch', async (t) => {
  const s = setup(t, 1, null, { recovery: { excludeAgents: ['pi'] } });
  const result = await s.fail(s.initial.id, creditFailure);
  assert.equal(result.recovery?.agent, 'codebuddy');
  const replacement = await s.assessor.run(result.recovery.assessmentId);
  assert.deepEqual(replacement.job.task.recovery.excludeAgents, ['pi', 'codex']);
  assert.equal(replacement.job.state, 'dispatched');
  assert.equal(replacement.job.steps.dispatch.agent, 'codebuddy');
});

test('credit forwarding is held when the remaining lane is excluded', async (t) => {
  const s = setup(t, 1, null, { recovery: { excludeAgents: ['pi'] } });
  s.agents.pop(); // Only codex and pi are currently assigned.
  const result = await s.fail(s.initial.id, creditFailure);
  assert.equal(result.job?.state, 'awaiting-orchestrator');
  assert.match(result.job.summary, /no eligible fallback/);
  assert.equal(result.recommendation.agent, null);
  assert.equal(s.store.list().length, 1, 'no replacement is queued');
});

test('the same-worker retry keeps exclusions and counts as a retry on the next failure', async (t) => {
  const s = setup(t, 2, null, { recovery: { excludeAgents: ['pi'] } });
  const first = await s.fail(s.initial.id);
  assert.equal(first.recovery?.decision, 'retry');
  const retry = await s.assessor.run(first.recovery.assessmentId);
  assert.deepEqual(retry.job.task.recovery.excludeAgents, ['pi']);
  assert.equal(retry.job.steps.dispatch.agent, 'codex');

  const second = await s.fail(retry.job.id);
  assert.equal(second.recovery?.decision, 'reassign');
  assert.equal(second.recovery.agent, 'codebuddy');
});

test('a replacement on a different worker still gets its same-worker retry', async (t) => {
  const s = setup(t, 2, null, { recovery: { excludeAgents: ['pi'] } });
  const first = await s.fail(s.initial.id, 'unexpected exit');
  assert.equal(first.recovery?.decision, 'reassign');
  const replacement = await s.assessor.run(first.recovery.assessmentId);
  assert.equal(replacement.job.steps.dispatch.agent, 'codebuddy');

  const second = await s.fail(replacement.job.id);
  assert.equal(second.recovery?.decision, 'retry');
  assert.equal(second.recovery.agent, 'codebuddy');
});

test('manual reassignment records the ordered exclusion union on the assessment and plan', async (t) => {
  const s = setup(t, 1);
  s.assessor.decide({ assessmentId: s.initial.id, decision: 'cancel', by: 'claude' });
  const { planStore } = s.assessor.deps;
  const { project, projectRoot, objective, files, acceptance, verify } = s.initial.task;
  const draft = planStore.draft({
    id: 'parser-plan', project, projectRoot, objective, outcome: 'Parser is covered', scope: { authorizedBy: 'user' },
    tasks: [{ id: 'parser', objective, taskType: 'core', capabilities: ['core'], files, acceptance, verify }]
  });
  const validation = validatePlan(draft, { workers: s.agents.map((agent) => ({ ...agent, capabilities: ['core'] })) });
  assert.equal(validation.ok, true);
  const authorized = authorizePlan(applyValidation(draft, validation), { by: 'claude' });
  assert.equal(authorized.ok, true);
  planStore.put(authorized.plan);
  const submitted = s.assessor.submit({
    ...s.initial.task, id: 'planned-parser', planId: draft.id, planRevision: 1, planTaskId: 'parser',
    recovery: { excludeAgents: ['pi'] }
  });
  assert.equal(submitted.ok, true);
  const initial = await s.assessor.run(submitted.job.id);
  assert.equal(initial.job.state, 'dispatched');
  assert.equal(initial.job.steps.dispatch.agent, 'codex');
  const held = await s.fail(initial.job.id, 'tests failed');
  const manual = s.assessor.decide({
    assessmentId: held.job.id, decision: 'reassign', by: 'claude', excludeAgents: ['codebuddy', 'pi', 'codebuddy']
  });
  assert.equal(manual.ok, true);
  assert.deepEqual(manual.job.task.recovery.excludeAgents, ['pi', 'codebuddy']);
  assert.deepEqual(planStore.get(draft.id).tasks[0].recovery.excludeAgents, ['pi', 'codebuddy']);
});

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

test('credit exhaustion survives restart and seven hours until the operator clears it', async (t) => {
  const s = setup(t, 0);
  const failure = await s.fail(s.initial.id, creditFailure);
  const mark = failure.job.failure.at;
  const signal = failure.recommendation.signal;

  const restarted = s.restart();
  const reassessment = restarted.decide({ assessmentId: s.initial.id, decision: 'reassess', by: 'claude' });
  assert.equal(reassessment.job.run, 2);
  s.advance(7 * 3600e3);
  const dry = await restarted.run(s.submit('dry', restarted).id);
  assert.equal(dry.job.steps.local.proposed.agent, 'pi');
  assert.ok(dry.job.steps.local.ineligible.find((row) => row.agent === 'codex')
    .reasons.includes(`capacity exhausted (credits failure ${mark}; cleared by the operator)`));

  const listing = s.cli('dry', '--json');
  assert.equal(listing.status, 0, listing.stderr);
  assert.deepEqual(JSON.parse(listing.stdout).map(({ agent, at, signal }) => ({ agent, at, signal })), [
    { agent: 'codex', at: mark, signal }
  ]);
  const clear = s.cli('clear-dry', 'codex', '--note', 'Topped up');
  assert.equal(clear.status, 0, clear.stderr);
  assert.match(clear.stdout, /^[^\n]*codex[^\n]*\n$/);
  assert.deepEqual(s.store.creditOutcome('codex'), {
    agent: 'codex', at: s.store.creditOutcome('codex').at, exhausted: false, clearedBy: 'operator', note: 'Topped up'
  });
  const after = await restarted.run(s.submit('after', restarted).id);
  assert.equal(after.job.steps.local.proposed.agent, 'codex');
  assert.deepEqual(JSON.parse(s.cli('dry', '--json').stdout), []);

  for (const agent of ['missing', 'codex']) {
    const result = s.cli('clear-dry', agent);
    assert.equal(result.status, 1);
    assert.match(result.stderr, new RegExp(agent));
  }
  const next = s.submit('dry-again');
  s.dispatch(next.id);
  await s.fail(next.id, creditFailure);
  assert.equal(s.cli('clear-dry', 'codex').status, 0);
  assert.deepEqual(JSON.parse(s.cli('dry', '--json').stdout), []);
});

test('only a newer ok balance for the billing provider clears a dry mark', async (t) => {
  const s = setup(t, 0);
  s.agents[0].capacity.provider = 'openrouter';
  const failure = await s.fail(s.initial.id, creditFailure);
  s.advance(1000);
  s.setCredits('ok', failure.job.failure.at);
  const unchanged = await s.assessor.run(s.submit('same-time').id);
  assert.equal(unchanged.job.steps.local.proposed.agent, 'pi');
  s.setCredits('ok', undefined, 'deepseek');
  const unrelated = await s.assessor.run(s.submit('different-provider').id);
  assert.equal(unrelated.job.steps.local.proposed.agent, 'pi');
  for (const status of ['low', 'empty', 'unknown']) {
    s.setCredits(status);
    const dry = await s.assessor.run(s.submit(status).id);
    assert.equal(dry.job.steps.local.proposed.agent, 'pi', status);
  }
  s.setCredits('ok');
  const after = await s.assessor.run(s.submit('ok').id);
  assert.equal(after.job.steps.local.proposed.agent, 'codex');
  s.advance(25 * 3600e3);
  const restarted = s.restart();
  const stale = await restarted.run(s.submit('stale-cache', restarted).id);
  assert.equal(stale.job.steps.local.proposed.agent, 'codex');
});

test('Hermes sends one operator report per dry period and none for rate limits', async (t) => {
  const s = setup(t, 0);
  s.agents[0].capacity.provider = 'openrouter';
  const first = await s.fail(s.initial.id, creditFailure);
  const repeat = s.submit('repeat');
  s.dispatch(repeat.id);
  s.advance(1000);
  await s.fail(repeat.id, creditFailure);
  const rateLimited = s.submit('rate-limited');
  s.dispatch(rateLimited.id, 'pi');
  await s.fail(rateLimited.id, '429 rate limit resets in 2 hours');
  assert.equal(s.store.creditOutcome('pi'), undefined);

  const notices = () => s.events.filter((event) => event.type === 'supervision.report' && event.data.notifyUser);
  const [notice] = notices();
  assert.equal(notices().length, 1);
  assert.equal(notice.to, 'claude');
  assert.equal(notice.detail, `Agent codex is out of credit (openrouter, signal ${first.recommendation.signal}). Its work is forwarded to other agents. Top up, then run: node src/hermes-cli.mjs clear-dry codex`);
  assert.deepEqual(s.inbox.filter((event) => event.data.notifyUser), [notice]);

  s.advance(1000);
  s.setCredits('ok');
  await s.assessor.run(s.submit('provider-restored').id);
  const next = s.submit('new-dry-period');
  s.dispatch(next.id);
  s.advance(1000);
  await s.fail(next.id, creditFailure);
  assert.equal(notices().length, 2);
});

test('a later successful worker completion clears the dry mark across restart', async (t) => {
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

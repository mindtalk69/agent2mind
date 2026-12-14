import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { createPlanStore } from '../src/plan.mjs';
import { reviewTaskFor } from '../src/review-gate.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const now = Date.parse('2026-12-05T10:00:00Z');

function setup(t, { advisory = true, readStatus, assess, dispatch, beforeVerdicts } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-review-advisory-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(root, 'jobs.jsonl') });
  const events = [];
  const verdicts = new Map();
  const lanes = [
    { agent: 'peer', model: 'peer-model', provider: 'peer', capabilities: ['review', 'core'] },
    ...(advisory ? [{ agent: 'adk-pilot', model: 'gemini-4-hydrogen', provider: 'google', advisory: true }] : [])
  ].map((lane) => ({ capabilities: ['review'], enabled: true, ready: true, dispatchable: true, permissions: [], ...lane }));
  fs.mkdirSync(path.join(root, 'docs/agents'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs/agents/fleet.json'), JSON.stringify({ lanes }));
  const assessor = createTestAssessor({
    store, planStore: createPlanStore({ file: path.join(root, 'plans.jsonl') }),
    projectRoots: [path.dirname(root)],
    now: () => now, cache: createEvidenceCache({ file: null }),
    readCaps: () => ({ generatedAt: new Date(now).toISOString(), agents: lanes.map(({ agent, model }) => ({
      id: agent, enabled: true, ready: true, dispatchable: true, currentModel: model,
      models: [{ id: model, available: true }], capacity: { status: 'idle' }
    })) }),
    readRoles: () => ({ reviewer: { provider: 'peer', model: 'peer-model', reviewerPolicy: 'mandatory' } }),
    readRegistrySnapshot: () => null, readProviderCredits: () => null, readEvents: () => [],
    aa: async () => ({ ok: false }), modelgrep: async () => ({ ok: false }), ranking: async () => ({ ok: false }),
    assess: assess || (async () => ({ ok: true, outcome: 'accept' })),
    dispatch: dispatch || (async ({ task, lane }) => ({ ok: true, branch: `agent/${lane.agent}/${task.id}` })),
    record: (event) => { events.push(event); return { event }; }, inbox: () => {}, routingLog: () => {},
    exec: async (_bin, args) => {
      if (args[2] === 'rev-parse') return { stdout: 'bbbbbbb\n' };
      if (args[2] === 'worktree') return { stdout: '' };
      assert.equal(args[2], 'merge-base');
      return { stdout: 'aaaaaaa\n' };
    },
    readStatus,
    readVerdicts: async (reviews) => {
      beforeVerdicts?.(reviews);
      return reviews.map((review) => {
        assert.equal(review.state, 'verifying');
        const verdict = verdicts.get(review.id);
        assert.ok(verdict, `unexpected verdict read for ${review.task.reviewOf.agent}`);
        return verdict;
      });
    }
  });
  const { job } = assessor.submit({
    id: 'AR1', project: 'fixture', projectRoot: root, taskType: 'core',
    objective: 'Fix the example', deliverable: 'Working example',
    files: ['src/example.mjs'], acceptance: ['Correct result'], verify: 'npm test', base: 'main',
    authorization: { by: 'claude', dispatch: true }
  });
  store.put({ ...job, state: 'verifying', steps: { dispatch: { agent: 'codex', branch: 'agent/codex/ar1' } } });
  const parent = () => store.get(job.id);
  const gate = () => parent().steps.reviewGate;
  const setState = (id, state, patch) => store.put({ ...store.get(id), state, ...patch });
  const fail = async (id, log = '503 UNAVAILABLE: provider is experiencing high demand') => {
    const { agent } = store.get(id).task.reviewOf;
    setState(id, 'dispatched', { steps: { dispatch: { agent, branch: `agent/${agent}/review` } } });
    const result = await assessor.failure({ assessmentId: id, stopped: true, summary: 'worker failed',
      log, exitCode: 1, commits: 0, evidence: { state: 'failed' } });
    assert.equal(result.ok, true);
    return store.get(id);
  };
  const finish = (id, outcome = 'accept') => {
    setState(id, 'verifying');
    const findings = outcome === 'reject'
      ? [{ id: 'B1', severity: 'blocking', summary: 'Wrong result' }] : [];
    const result = outcome === 'invalid'
      ? { jobId: id, ok: false, verdict: null, errors: ['invalid JSON'] }
      : { jobId: id, ok: true, verdict: { verdict: outcome, findings }, errors: [] };
    verdicts.set(id, result);
    return result;
  };
  const start = async () => {
    await assessor.tick({ maxRuns: 0 });
    return [gate().jobs[0], gate().advisoryJobs?.[0]];
  };
  const tick = () => assessor.tick({ maxRuns: 0 });
  return { assessor, store, parent, gate, setState, fail, finish, start, tick, events };
}

test('blocking and advisory jobs are distinct and keep the existing task id and paths', async (t) => {
  const s = setup(t);
  const [peer, pilot] = await s.start();
  assert.deepEqual(s.gate().reviewers.map(({ agent }) => agent), ['peer']);
  assert.deepEqual(s.gate().advisory, [{ agent: 'adk-pilot', model: 'gemini-4-hydrogen', why: 'advisory' }]);
  assert.deepEqual(s.gate().jobs, [peer]);
  assert.deepEqual(s.gate().advisoryJobs, [pilot]);
  assert.notEqual(peer, pilot);
  assert.equal(s.store.get(peer).task.reviewOf.advisory, undefined);
  const task = s.store.get(pilot).task;
  const original = reviewTaskFor(s.parent(), s.gate().advisory[0]);
  assert.equal(task.reviewOf.advisory, true);
  assert.equal(task.id, original.id);
  assert.deepEqual(task.files, original.files);
  await s.tick();
  assert.equal(s.store.list().length, 3);
});

test('a ready advisory rejection is recorded and summarized alongside a blocking acceptance', async (t) => {
  const s = setup(t);
  const [peer, pilot] = await s.start();
  s.finish(peer);
  const rejection = s.finish(pilot, 'reject');
  await s.tick();
  assert.equal(s.parent().state, 'accepted');
  assert.equal(s.parent().reviewRef, `review:${peer}`);
  assert.deepEqual(s.gate().advisoryVerdicts, [rejection]);
  assert.deepEqual(s.gate().reasons, []);
  const accepted = s.events.find(({ type, status }) => type === 'orchestrator.decision' && status === 'accept');
  assert.match(accepted.detail, /advisory: adk-pilot reject/);
  assert.doesNotMatch(accepted.detail, /Wrong result/);
});

test('an advisory acceptance cannot serve as the gate verdict reference', async (t) => {
  const s = setup(t);
  const [, pilot] = await s.start();
  s.finish(pilot);
  const result = s.assessor.decide({ assessmentId: s.parent().id, decision: 'accept',
    by: 'hermes (review gate)', note: `review:${pilot} accept` });
  assert.equal(result.ok, false);
  assert.equal(s.parent().state, 'verifying');
});

for (const state of ['running', 'dispatched']) {
  test(`the gate accepts with an advisory review still ${state}`, async (t) => {
    const s = setup(t, { readStatus: () => new Promise(() => {}) });
    const [peer, pilot] = await s.start();
    s.finish(peer);
    const steps = state === 'dispatched' ? { dispatch: { runtime: 'a2a', branch: 'pilot' } } : {};
    s.setState(pilot, state, { steps });
    await s.tick();
    assert.equal(s.parent().state, 'accepted');
    assert.equal(s.store.get(pilot).state, state);
    assert.equal(s.gate().advisoryVerdicts, undefined);
  });
}

test('an in-flight advisory assessment does not keep the supervisor from deciding the gate', async (t) => {
  let startAssessment;
  const started = new Promise((resolve) => { startAssessment = resolve; });
  let completeAssessment;
  const assessment = new Promise((resolve) => { completeAssessment = resolve; });
  t.after(() => completeAssessment({ ok: true, outcome: 'accept' }));
  const s = setup(t, { assess: () => { startAssessment(); return assessment; } });
  const [peer, pilot] = await s.start();
  // Run only the advisory assessment while the already-dispatched peer finishes.
  s.setState(peer, 'running', { lease: { until: new Date(now + 5000).toISOString() } });
  await s.assessor.tick();
  await started;
  s.finish(peer);
  await s.tick();
  assert.equal(s.parent().state, 'accepted');
  assert.equal(s.store.get(pilot).state, 'running');
  completeAssessment({ ok: true, outcome: 'accept' });
  await new Promise(setImmediate);
});

for (const state of ['queued', 'awaiting-orchestrator', 'blocked', 'needs-clarification']) {
  test(`acceptance cancels an advisory review in ${state} without replacing it`, async (t) => {
    const s = setup(t);
    const [peer, pilot] = await s.start();
    s.setState(pilot, state);
    await s.tick();
    assert.equal(s.parent().state, 'verifying');
    assert.equal(s.assessor.decide({ assessmentId: pilot, decision: 'reassign', by: 'claude' }).ok, false);
    s.finish(peer);
    await s.tick();
    assert.equal(s.parent().state, 'accepted');
    assert.equal(s.store.get(pilot).state, 'cancelled');
    assert.equal(s.gate().replaced, undefined);
    await s.tick();
    assert.equal(s.gate().advisoryVerdicts, undefined);
    const cancelled = s.events.find(({ type, status }) => type === 'orchestrator.decision' && status === 'cancel');
    assert.equal(cancelled.actor, 'hermes (review gate)');
    assert.equal(cancelled.detail, 'cancel: advisory review not needed after gate decision');
  });
}

test('a cancelled advisory without failure evidence is ignored by an open gate', async (t) => {
  const s = setup(t);
  const [peer, pilot] = await s.start();
  assert.equal(s.assessor.decide({ assessmentId: pilot, decision: 'cancel', by: 'claude' }).ok, true);
  s.finish(peer);
  await s.tick();
  assert.equal(s.parent().state, 'accepted');
  assert.equal(s.gate().advisoryVerdicts, undefined);
});

const unsure = { ok: true, outcome: 'escalate', provider: 'jev', probability: 0.43,
  confidence: 0.5, level: 'plausible', inScope: 0.7 };

function externalReview(parent) {
  const task = reviewTaskFor(parent, { agent: 'adk-pilot', model: 'gemini-4-hydrogen' }, { advisory: true });
  fs.mkdirSync(path.dirname(task.brief), { recursive: true });
  fs.writeFileSync(task.brief, task.briefText);
  return { ...task, id: 'external-review', impact: 'high' };
}

for (const channel of ['mcp', 'coordination']) {
  test(`a review submitted over ${channel} is held when JEV is unsure even with the advisory flag`, async (t) => {
    const s = setup(t, { assess: async () => unsure });
    const task = externalReview(s.parent());
    let submitted;
    if (channel === 'mcp') {
      const result = s.assessor.submit(task, { channel });
      assert.equal(result.ok, true, result.detail);
      submitted = result.job;
    } else {
      s.assessor.deps.readEvents = () => [{ type: 'objective.submitted', id: 'review-event',
        correlationId: 'review-correlation', data: { taskPackage: task } }];
      await s.tick();
      submitted = s.store.list().find(({ taskId }) => taskId === task.id);
    }
    assert.equal(submitted?.task.channel, channel);
    assert.equal(submitted.task.reviewOf.advisory, true);
    const { job } = await s.assessor.run(submitted.id);
    assert.equal(job.steps.jev.jevClass, 'unsure');
    assert.equal(job.steps.jev.outcome, 'escalate');
    assert.notEqual(job.steps.jev.via, 'advisory-review');
    assert.equal(job.state, 'awaiting-orchestrator');
    assert.deepEqual(job.requires, ['orchestrator-decision']);
    assert.equal(job.steps.dispatch, undefined);
  });
}

test('an MCP review with the advisory flag is held after a dispatch failure', async (t) => {
  const s = setup(t, { dispatch: async () => ({ ok: false, error: 'provider 503' }) });
  const submitted = s.assessor.submit(externalReview(s.parent()), { channel: 'mcp' });
  assert.equal(submitted.ok, true, submitted.detail);
  const { job } = await s.assessor.run(submitted.job.id);
  assert.equal(job.steps.dispatch.status, 'failed');
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.deepEqual(job.requires, ['orchestrator-decision']);
});

for (const decision of ['retry', 'reassign']) {
  test(`a stopped MCP review with the advisory flag stays held after gate acceptance and supports ${decision}`, async (t) => {
    const s = setup(t);
    const [peer] = await s.start();
    const submitted = s.assessor.submit(externalReview(s.parent()), { channel: 'mcp' });
    assert.equal(submitted.ok, true, submitted.detail);
    const { id } = submitted.job;
    const { job: dispatched } = await s.assessor.run(id);
    assert.equal(dispatched.steps.jev.outcome, 'accept');
    assert.equal(dispatched.state, 'dispatched');

    const { ok, job } = await s.assessor.failure({ assessmentId: id, stopped: true,
      summary: 'worker failed', log: '503 UNAVAILABLE', exitCode: 1, commits: 0, evidence: { state: 'failed' } });
    assert.equal(ok, true);
    assert.equal(job.state, 'awaiting-orchestrator');
    assert.deepEqual(job.requires, ['orchestrator-decision']);
    assert.equal(job.failure.advisoryUnavailable, undefined);

    s.finish(peer);
    await s.tick();
    assert.equal(s.parent().state, 'accepted');
    assert.equal(s.store.get(id).state, 'awaiting-orchestrator');

    const replacement = s.assessor.decide({ assessmentId: id, decision, by: 'claude' });
    assert.equal(replacement.ok, true, replacement.error);
    assert.equal(replacement.job.state, 'queued');
    assert.equal(replacement.job.task.channel, 'mcp');
    assert.equal(replacement.job.task.recovery.failedAttempt, id);
  });
}

for (const [jevOutcome, jevClass, assess] of [
  ['escalate', 'unsure', async () => unsure],
  ['unavailable', undefined, async () => { throw new Error('JEV offline'); }]
]) {
  test(`an advisory review dispatches after JEV ${jevOutcome}${jevClass ? ` (${jevClass})` : ''}`, async (t) => {
    const s = setup(t, { assess });
    const [, pilot] = await s.start();
    const { task } = s.store.get(pilot);
    assert.equal(task.channel, 'local');
    s.setState(pilot, 'queued', { task: { ...task, routine: true } });
    const { job } = await s.assessor.run(pilot);
    assert.equal(job.state, 'dispatched');
    assert.equal(job.steps.dispatch.status, 'acknowledged');
    assert.equal(job.steps.jev.outcome, 'accept');
    assert.equal(job.steps.jev.via, 'advisory-review');
    assert.equal(job.steps.jev.jevOutcome, jevOutcome);
    assert.equal(job.steps.jev.jevClass, jevClass);
    assert.equal(job.steps.jev.policyRef, undefined);
    assert.deepEqual(job.requires, []);
    assert.deepEqual(s.store.readPolicies().policies, {});
    const events = s.events.filter(({ data }) => data.assessmentId === pilot);
    const verified = events.find(({ type }) => type === 'assignment.verified');
    assert.ok(verified?.detail.includes(`JEV ${jevOutcome}`));
    assert.match(verified.detail, /advisory review: JEV does not hold advisory reviews/);
    assert.ok(!events.some(({ requires }) => requires?.includes('orchestrator-decision')));
  });
}

test('a JEV objection cancels the advisory review and the gate records it as unavailable', async (t) => {
  const s = setup(t, { assess: async () => ({ ...unsure, level: 'wrong', inScope: 0.3 }) });
  const [peer, pilot] = await s.start();
  const { job } = await s.assessor.run(pilot);
  assert.equal(job.state, 'cancelled');
  assert.equal(job.steps.jev.jevClass, 'objects');
  assert.equal(job.steps.dispatch, undefined);
  assert.deepEqual(job.requires, []);
  assert.equal(job.summary, 'advisory review unavailable (jev-objects): adk-pilot');
  assert.deepEqual(job.failure, {
    at: new Date(now).toISOString(), agent: 'adk-pilot', summary: job.summary,
    failureClass: 'jev-objects', advisoryUnavailable: true
  });
  assert.ok(!s.events.some(({ type, requires, data }) => data.assessmentId === pilot
    && (type === 'dispatch.requested' || requires?.includes('orchestrator-decision'))));
  s.finish(peer);
  await s.tick();
  assert.equal(s.parent().state, 'accepted');
  assert.deepEqual(s.gate().advisoryVerdicts, [
    { jobId: pilot, ok: false, verdict: null, unavailable: true, failureClass: 'jev-objects', errors: [job.summary] }
  ]);
});

test('an advisory dispatch failure stays on the advisory job', async (t) => {
  const s = setup(t, { dispatch: async () => ({ ok: false, error: 'provider 503' }) });
  const [peer, pilot] = await s.start();
  const result = await s.assessor.run(pilot);
  assert.equal(result.job.state, 'cancelled');
  assert.match(result.job.summary, /provider 503/);
  assert.deepEqual(result.job.requires, []);
  assert.equal(result.job.steps.dispatch.status, 'failed');
  assert.equal(result.job.steps.dispatch.error, 'provider 503');
  assert.equal(result.job.failure.failureClass, 'dispatch');
  assert.equal(result.job.failure.signal, 'provider 503');
  assert.equal(result.job.failure.advisoryUnavailable, true);
  assert.ok(!s.events.some(({ requires, data }) => data.assessmentId === pilot
    && requires?.includes('orchestrator-decision')));
  s.finish(peer);
  await s.tick();
  assert.equal(s.parent().state, 'accepted');
  assert.equal(s.store.get(pilot).state, 'cancelled');
  assert.deepEqual(s.gate().reasons, []);
  assert.deepEqual(s.gate().advisoryVerdicts, [
    { jobId: pilot, ok: false, verdict: null, unavailable: true, failureClass: 'dispatch', errors: [result.job.summary] }
  ]);
});

test('an advisory dispatch failure carries the dispatcher detail into the summary', async (t) => {
  const s = setup(t, { dispatch: async () => ({ ok: false, error: 'spawn_failed', detail: 'binary missing' }) });
  const [peer, pilot] = await s.start();
  const result = await s.assessor.run(pilot);
  assert.equal(result.job.state, 'cancelled');
  assert.ok(result.job.summary.includes('spawn_failed: binary missing'), result.job.summary);
  assert.equal(result.job.steps.dispatch.error, 'spawn_failed');
  assert.equal(result.job.failure.signal, 'spawn_failed: binary missing');
  s.finish(peer);
  await s.tick();
  assert.equal(s.parent().state, 'accepted');
  assert.ok(s.gate().advisoryVerdicts[0].errors[0].includes('spawn_failed: binary missing'));
});

test('a high-impact blocking review is still held when JEV is unsure', async (t) => {
  const s = setup(t, { assess: async () => unsure });
  const [peer] = await s.start();
  const { task } = s.store.get(peer);
  s.setState(peer, 'queued', { task: { ...task, impact: 'high', impactLevel: 'high' } });
  const { job } = await s.assessor.run(peer);
  assert.equal(job.steps.jev.jevClass, 'unsure');
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.deepEqual(job.requires, ['orchestrator-decision']);
  assert.equal(job.steps.dispatch, undefined);
});

test('a high-impact worker task is still held when JEV is unsure', async (t) => {
  const s = setup(t, { assess: async () => unsure });
  const { task } = s.parent();
  const submitted = s.assessor.submit({ ...task, id: 'high-impact-worker', impact: 'high',
    brief: path.join(task.projectRoot, 'worker-brief.md') });
  const { job } = await s.assessor.run(submitted.job.id);
  assert.equal(job.steps.jev.jevClass, 'unsure');
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.deepEqual(job.requires, ['orchestrator-decision']);
  assert.equal(job.steps.dispatch, undefined);
});

test('a blocking review dispatch failure still requires an Orchestrator decision', async (t) => {
  const s = setup(t, { dispatch: async () => ({ ok: false, error: 'provider 503' }) });
  const [peer] = await s.start();
  const { job } = await s.assessor.run(peer);
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.deepEqual(job.requires, ['orchestrator-decision']);
  assert.equal(job.steps.dispatch.status, 'failed');
  const failed = s.events.find(({ type, data }) => type === 'dispatch.failed' && data.assessmentId === peer);
  assert.deepEqual(failed?.requires, ['orchestrator-decision']);
});

test('a stopped advisory review with a 503 is cancelled without an Orchestrator report', async (t) => {
  const s = setup(t);
  const [, pilot] = await s.start();
  const job = await s.fail(pilot);
  assert.equal(job.state, 'cancelled');
  assert.deepEqual(job.requires, []);
  assert.match(job.summary, /^advisory review unavailable \(network\).*adk-pilot.*503/);
  assert.ok(job.summary.length <= 300);
  assert.deepEqual(job.failure, {
    at: new Date(now).toISOString(), agent: 'adk-pilot', summary: 'worker failed',
    evidence: { state: 'failed' }, failureClass: 'network', signal: '503', advisoryUnavailable: true
  });
  assert.ok(!s.events.some(({ type, requires, data }) => data.assessmentId === pilot
    && (type === 'supervision.report' || requires?.includes('orchestrator-decision'))));
});

test('the gate records an unavailable advisory once without reading its verdict files', async (t) => {
  const reads = [];
  const s = setup(t, { beforeVerdicts: (reviews) => reads.push(...reviews.map(({ id }) => id)) });
  const [peer, pilot] = await s.start();
  const { summary } = await s.fail(pilot);
  await s.tick();
  await s.tick();
  assert.deepEqual(s.gate().advisoryVerdicts, [
    { jobId: pilot, ok: false, verdict: null, unavailable: true, failureClass: 'network', errors: [summary] }
  ]);
  s.finish(peer);
  await s.tick();
  assert.deepEqual(reads, [peer]);
  const accepted = s.events.find(({ type, status }) => type === 'orchestrator.decision' && status === 'accept');
  assert.match(accepted?.detail ?? '', /adk-pilot unavailable \(network\)/);
});

test('the gate accepts the blocking verdict on the first tick after an advisory fails', async (t) => {
  const s = setup(t);
  const [peer, pilot] = await s.start();
  await s.fail(pilot);
  s.finish(peer);
  await s.tick();
  assert.equal(s.parent().state, 'accepted');
  assert.equal(s.parent().reviewRef, `review:${peer}`);
  assert.deepEqual(s.gate().reasons, []);
  assert.equal(s.gate().replaced, undefined);
});

test('a stopped blocking review still requires an Orchestrator decision', async (t) => {
  const s = setup(t);
  const [peer] = await s.start();
  const job = await s.fail(peer);
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.deepEqual(job.requires, ['orchestrator-decision']);
  assert.equal(job.failure.recommendation.failureClass, 'network');
  const report = s.events.find(({ type, data }) => type === 'supervision.report' && data.assessmentId === peer);
  assert.equal(report?.status, 'awaiting-orchestrator');
  assert.deepEqual(report.requires, ['orchestrator-decision']);
});

test('a stopped advisory review with a 402 still records exhausted credit for its agent', async (t) => {
  const s = setup(t);
  const [, pilot] = await s.start();
  const job = await s.fail(pilot, 'HTTP 402 Payment Required');
  assert.equal(job.state, 'cancelled');
  assert.equal(job.failure.failureClass, 'credits');
  assert.deepEqual(s.store.creditOutcome('adk-pilot'), {
    agent: 'adk-pilot', at: new Date(now).toISOString(), exhausted: true, signal: '402'
  });
});

for (const unreadable of [false, true]) {
  test(`an ${unreadable ? 'unreadable' : 'invalid'} advisory verdict is recorded without a gate reason`, async (t) => {
    const s = setup(t, { beforeVerdicts: (reviews) => {
      if (unreadable && reviews.some(({ task }) => task.reviewOf.advisory)) throw new Error('cannot read file');
    } });
    const [peer, pilot] = await s.start();
    s.finish(peer);
    s.finish(pilot, 'invalid');
    await s.tick();
    assert.equal(s.parent().state, 'accepted', s.parent().summary);
    assert.deepEqual(s.gate().reasons, []);
    assert.equal(s.gate().advisoryVerdicts[0].ok, false);
    assert.match(s.gate().advisoryVerdicts[0].errors[0], unreadable ? /cannot read file/ : /invalid JSON/);
    const accepted = s.events.find(({ type, status }) => type === 'orchestrator.decision' && status === 'accept');
    assert.match(accepted.detail, /advisory: adk-pilot invalid/);
  });
}

test('blocking rejection still holds the parent and cancels a queued advisory', async (t) => {
  const s = setup(t);
  const [peer, pilot] = await s.start();
  s.finish(peer, 'reject');
  await s.tick();
  assert.equal(s.parent().state, 'awaiting-orchestrator');
  assert.match(s.parent().summary, /B1 blocking: Wrong result/);
  assert.equal(s.store.get(pilot).state, 'cancelled');
});

test('parent cancellation also cancels its queued advisory', async (t) => {
  const s = setup(t);
  const [, pilot] = await s.start();
  assert.equal(s.assessor.decide({ assessmentId: s.parent().id, decision: 'cancel', by: 'claude' }).ok, true);
  assert.equal(s.store.get(pilot).state, 'cancelled');
});

test('a gate without advisory lanes only stores the empty selection and job list', async (t) => {
  const s = setup(t, { advisory: false });
  const [peer] = await s.start();
  s.finish(peer);
  await s.tick();
  assert.equal(s.parent().state, 'accepted');
  assert.deepEqual(s.gate().advisory, []);
  assert.deepEqual(s.gate().advisoryJobs, []);
  assert.equal(s.gate().advisoryVerdicts, undefined);
});

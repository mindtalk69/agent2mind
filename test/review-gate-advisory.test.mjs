import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { reviewTaskFor } from '../src/review-gate.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';

const now = Date.parse('2026-12-05T10:00:00Z');

function setup(t, { advisory = true, readStatus, assess, dispatch, beforeVerdicts } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-review-advisory-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(root, 'jobs.jsonl') });
  const events = [];
  const verdicts = new Map();
  const lanes = [
    { agent: 'peer', model: 'peer-model', provider: 'peer' },
    ...(advisory ? [{ agent: 'adk-pilot', model: 'gemini-4-hydrogen', provider: 'google', advisory: true }] : [])
  ].map((lane) => ({ ...lane, capabilities: ['review'], enabled: true, ready: true, dispatchable: true, permissions: [] }));
  fs.mkdirSync(path.join(root, 'docs/agents'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs/agents/fleet.json'), JSON.stringify({ lanes }));
  const assessor = createAssessor({
    store, now: () => now, cache: createEvidenceCache({ file: null }),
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
  return { assessor, store, parent, gate, setState, finish, start, tick, events };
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
    const cancelled = s.events.find(({ type, status }) => type === 'orchestrator.decision' && status === 'cancel');
    assert.equal(cancelled.actor, 'hermes (review gate)');
    assert.equal(cancelled.detail, 'cancel: advisory review not needed after gate decision');
  });
}

test('an advisory dispatch failure stays on the advisory job', async (t) => {
  const s = setup(t, { dispatch: async () => ({ ok: false, error: 'provider 503' }) });
  const [peer, pilot] = await s.start();
  const result = await s.assessor.run(pilot);
  assert.equal(result.job.state, 'awaiting-orchestrator');
  assert.match(result.job.summary, /provider 503/);
  s.finish(peer);
  await s.tick();
  assert.equal(s.parent().state, 'accepted');
  assert.equal(s.store.get(pilot).state, 'cancelled');
  assert.deepEqual(s.gate().reasons, []);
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

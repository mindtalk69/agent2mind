import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setImmediate as flush } from 'node:timers/promises';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const state = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-quality-lease-'));
after(() => fs.rmSync(state, { recursive: true, force: true }));
process.env.AGENT2MIND_AGENT_HOME = state;
process.env.AGENT2MIND_STATE = state;
process.env.AGENT2MIND_DATA = state;
const { createAssessor, createAssessmentStore } = await import('../src/assessment.mjs');
const { reviewedRefsFor } = await import('../src/review-gate.mjs');

const timeoutMs = 1_000;
const failedGate = { ok: false, rungs: [{ id: 'verify', ok: false, exitCode: 1, tail: 'verification failed' }] };

function fixture(t, runQualityGate) {
  const projectRoot = fs.mkdtempSync(path.join(state, 'fixture-'));
  const file = path.join(projectRoot, 'jobs.jsonl');
  const store = createAssessmentStore({ file });
  const events = [];
  const dispatches = [];
  let now = Date.parse('2026-12-08T00:00:00Z');
  const assessorFor = (assessmentStore) => createTestAssessor({
    store: assessmentStore, now: () => now, runQualityGate,
    exec: async (_bin, args) => ({ stdout: args[2] === 'rev-parse' ? 'a'.repeat(40) : 'b'.repeat(40) }),
    readFleet: () => ({ ok: true, assignmentSource: 'local', lanes: [], policy: { qualityLadder: { suite: null, timeoutMs } } }),
    readRoles: () => ({ reviewer: { reviewerPolicy: 'mandatory' } }),
    readCaps: () => ({ agents: [] }), readRegistrySnapshot: () => null, readEvents: () => [],
    record: (event) => events.push(event), inbox: () => {},
    dispatch: (input) => dispatches.push(input)
  });
  const assessor = assessorFor(store);
  const { job } = assessor.submit({ id: 'Q3', project: 'fixture', projectRoot, taskType: 'core', base: 'main',
    objective: 'Exercise the gate', deliverable: 'worker.txt', files: ['worker.txt'], acceptance: ['Pass'],
    verify: 'must-not-run', authorization: { by: 'human', dispatch: true } });
  store.put({ ...job, state: 'verifying', steps: { dispatch: { agent: 'codex', branch: 'worker' } } });
  t.after(() => fs.rmSync(projectRoot, { recursive: true, force: true }));
  return {
    assessor, store, events, dispatches, job: () => store.get(job.id), now: () => now,
    advance: (ms) => { now += ms; }, peer: () => assessorFor(createAssessmentStore({ file })),
    regate: (note) => assessor.decide({ assessmentId: job.id, decision: 'regate', by: 'human', note })
  };
}

test('two assessors sharing a store run the same verifying job gate once', async (t) => {
  let calls = 0;
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  const f = fixture(t, () => { calls++; return pending; });
  const peer = f.peer();
  try {
    await Promise.all([f.assessor.tick(), peer.tick()]);
    await peer.tick();
    await flush();
    assert.equal(calls, 1);
    const { status, lease } = f.job().steps.qualityGate;
    assert.equal(status, 'running');
    const ownerPrefix = `${os.hostname()}:${process.pid}:`;
    assert.equal(lease.owner.slice(0, ownerPrefix.length), ownerPrefix);
    assert.ok(lease.owner.slice(ownerPrefix.length));
    assert.equal(Date.parse(lease.until), f.now() + timeoutMs * 4 + 60_000);
  } finally {
    finish({ ok: true });
    await flush();
  }
  assert.equal(f.job().steps.qualityGate.status, 'passed');
});

test('a live foreign lease holds the gate until it expires', async (t) => {
  let calls = 0;
  const f = fixture(t, async () => { calls++; return { ok: true }; });
  const job = f.job();
  const qualityGate = { status: 'running', lease: { owner: 'other-host:100:other-instance',
    until: new Date(f.now() + 1).toISOString() } };
  f.store.put({ ...job, steps: { ...job.steps, qualityGate } });
  await f.assessor.tick();
  await flush();
  assert.equal(calls, 0);
  assert.deepEqual(f.job().steps.qualityGate, qualityGate);

  f.advance(1);
  await f.assessor.tick();
  await flush();
  assert.equal(calls, 1);
  assert.equal(f.job().steps.qualityGate.status, 'passed');
});

test('reviewed ref errors include the git exit code and last output line', async () => {
  const job = { task: { projectRoot: state }, steps: { dispatch: { branch: 'worker' } } };
  await assert.rejects(reviewedRefsFor(job, { exec: async () => {
    throw Object.assign(new Error('command failed'), { code: 128, stderr: 'earlier line\nfatal: bad ref\n' });
  } }), { message: 'cannot resolve reviewed implementation commit: git rev-parse exited 128: fatal: bad ref' });

  await assert.rejects(reviewedRefsFor(job, { exec: async () => ({ stdout: 'earlier line\nnot a hash\n' }) }), {
    message: 'cannot resolve reviewed implementation commit: git rev-parse exited 0: not a hash'
  });
});

test('regate reopens the failed gate in the same run and the next tick runs it without dispatch', async (t) => {
  let calls = 0;
  const f = fixture(t, async () => (++calls === 1 ? failedGate : { ok: true }));
  await f.assessor.tick();
  await flush();
  await f.assessor.tick();
  const held = f.job();
  assert.equal(held.state, 'awaiting-orchestrator');
  assert.equal(held.steps.qualityGate.status, 'failed');

  const note = 'The reviewed ref is available again';
  const result = f.regate(note);
  assert.equal(result.ok, true);
  assert.deepEqual(result.job, f.job());
  assert.equal(result.job.state, 'verifying');
  assert.equal(result.job.run, held.run);
  assert.equal(Object.hasOwn(result.job.steps, 'qualityGate'), false);
  assert.deepEqual(result.job.steps.dispatch, held.steps.dispatch);
  assert.equal(calls, 1);
  const decisions = f.events.filter(({ type }) => type === 'orchestrator.decision');
  assert.equal(decisions.length, 1);
  assert.equal(decisions[0].status, 'regate');
  assert.equal(decisions[0].detail, `regate: ${note}`);

  await f.assessor.tick();
  await flush();
  assert.equal(calls, 2);
  assert.equal(f.job().steps.qualityGate.status, 'passed');
  assert.equal(f.job().run, held.run);
  assert.deepEqual(f.dispatches, []);
});

test('regate refuses states outside a failed quality gate hold', (t) => {
  const f = fixture(t, () => assert.fail('gate must not start'));
  const job = f.job();
  for (const [state, status] of [
    ['awaiting-orchestrator'], ['awaiting-orchestrator', 'passed'], ['awaiting-orchestrator', 'running'],
    ['verifying', 'failed'], ['blocked', 'failed']
  ]) {
    f.store.put({ ...job, state, steps: { ...job.steps, ...(status && { qualityGate: { status } }) } });
    const before = f.job();
    assert.deepEqual(f.regate(), { ok: false, error: 'regate requires a failed quality gate hold' });
    assert.deepEqual(f.job(), before);
  }
  assert.equal(f.events.some(({ type }) => type === 'orchestrator.decision'), false);
});

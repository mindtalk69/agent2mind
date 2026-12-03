import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';

const now = Date.parse('2026-12-03T10:00:00Z');
const modelError = '400 model [hy3] service info not found';

function setup(t, { fallback = true, extra = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-review-replacement-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(root, 'jobs.jsonl') });
  const worktrees = new Map();
  const worktreeList = (_bin, args) => {
    assert.deepEqual(args.slice(2), ['worktree', 'list', '--porcelain', '-z']);
    return [...worktrees].map(([branch, dir]) =>
      `worktree ${dir}\0HEAD bbbbbbb\0branch refs/heads/${branch}\0\0`).join('');
  };
  const lanes = [
    ['codex', 'implementation', 'openai'],
    ['codebuddy', 'hy3', 'tencent'],
    ['opencode', 'peer', 'opencode'],
    ...(fallback ? [['dsh', 'fallback', 'deepseek']] : []),
    ...(extra ? [['muse', 'extra', 'meta']] : [])
  ].map(([agent, model, provider]) => ({ agent, model, provider, capabilities: ['review'],
    enabled: true, ready: true, dispatchable: true, permissions: [] }));
  const options = {
    store, now: () => now, cache: createEvidenceCache({ file: null }),
    readFleet: () => ({ ok: true, assignmentSource: 'local', lanes, policy: { exclude: [] } }),
    readCaps: () => ({ generatedAt: new Date(now).toISOString(), agents: lanes.map(({ agent, model }) => ({
      id: agent, enabled: true, ready: true, dispatchable: true, currentModel: model,
      models: [{ id: model, available: true }], capacity: { status: 'idle' }
    })) }),
    readRoles: () => ({ reviewer: { provider: 'tencent', model: 'hy3', reviewerPolicy: 'mandatory' } }),
    readRegistrySnapshot: () => null, readProviderCredits: () => null, readEvents: () => [],
    aa: async () => ({ ok: false }), modelgrep: async () => ({ ok: false }), ranking: async () => ({ ok: false }),
    assess: async () => ({ ok: true, outcome: 'accept' }),
    record: () => {}, inbox: () => {}, routingLog: () => {},
    exec: async (_bin, args) => {
      if (args[2] === 'rev-parse') return { stdout: 'bbbbbbb\n' };
      if (args[2] === 'merge-base') return { stdout: 'aaaaaaa\n' };
      return { stdout: worktreeList(_bin, args) };
    },
    execSync: worktreeList,
    dispatch: async ({ task, lane }) => {
      const dir = fs.mkdtempSync(path.join(root, 'worker-'));
      fs.writeFileSync(path.join(dir, '.agent-status'), 'state=running');
      const branch = `agent/${lane.agent}/${task.id}-${worktrees.size}`;
      worktrees.set(branch, dir);
      return { ok: true, branch };
    }
  };
  const assessor = createAssessor(options);
  const { job } = assessor.submit({
    id: 'RG4', project: 'fixture', projectRoot: root, taskType: 'core', impact: 'high',
    objective: 'Fix the example', deliverable: 'Working example',
    files: ['src/example.mjs'], acceptance: ['Correct result'], verify: 'npm test', base: 'main',
    authorization: { by: 'claude', dispatch: true, recovery: { maxAttempts: 1 } }
  });
  store.put({ ...job, state: 'verifying', steps: { dispatch: { agent: 'codex', branch: 'agent/codex/rg4' } } });
  const parent = () => store.get(job.id);
  const active = () => parent().steps.reviewGate.jobs.map((id) => store.get(id));
  const writeStatus = (review, status, log = '') => {
    const dir = worktrees.get(review.steps.dispatch.branch);
    fs.writeFileSync(path.join(dir, '.agent-status'), status);
    fs.writeFileSync(path.join(dir, '.agent.log'), log);
  };
  const writeVerdict = (review, outcome = 'accept') => {
    const dir = worktrees.get(review.steps.dispatch.branch);
    const [report, verdict] = review.task.files.map((file) => path.join(dir, file));
    const { agent, model, base, head } = review.task.reviewOf;
    const findings = outcome === 'reject'
      ? [{ id: 'B1', severity: 'blocking', file: 'src/example.mjs', line: 1, summary: 'Wrong result' }] : [];
    fs.mkdirSync(path.dirname(report), { recursive: true });
    fs.writeFileSync(report, outcome === 'reject' ? '## Findings\n### B1 — Wrong result (blocking)' : '## Findings\nNo findings.');
    fs.writeFileSync(verdict, JSON.stringify({ verdict: outcome, reviewer: `${agent}/${model}`, task: job.taskId,
      base, head, findings, checks: ['Inspected exact diff'], unverified: [] }));
  };
  const finish = (review, outcome) => {
    writeVerdict(review, outcome);
    writeStatus(review, 'state=done exit=0 commits=1');
  };
  return { assessor, options, store, parent, active, writeStatus, writeVerdict, finish, worktrees, lanes };
}

test('a zero-exit model failure replaces one reviewer and the gate accepts on its verdict', async (t) => {
  const s = setup(t);
  await s.assessor.tick();
  const [failed, peer] = s.active();
  assert.equal(failed.steps.dispatch.agent, 'codebuddy');
  s.writeStatus(failed, 'state=done exit=0 commits=0', modelError);
  await Promise.all([s.assessor.tick(), createAssessor({ ...s.options, owner: 'another-supervisor' }).tick()]);
  assert.equal(s.parent().state, 'verifying', s.parent().summary);
  const [replacement, stillPeer] = s.active();
  assert.equal(stillPeer.id, peer.id);
  assert.equal(s.store.get(failed.id).failure.recommendation.failureClass, 'model');
  assert.equal(replacement.state, 'dispatched', replacement.summary);
  assert.equal(replacement.steps.dispatch.agent, 'dsh');
  assert.equal(replacement.task.reviewOf.head, failed.task.reviewOf.head);
  assert.deepEqual(s.parent().steps.reviewGate.replaced, [
    { failed: failed.id, replacement: replacement.id, class: 'model', at: new Date(now).toISOString() }
  ]);
  await createAssessor(s.options).tick();
  assert.equal(s.worktrees.size, 3);
  s.finish(replacement);
  await s.assessor.tick();
  assert.equal(s.parent().state, 'verifying');
  s.finish(peer);
  await s.assessor.tick();
  assert.equal(s.parent().state, 'accepted', s.parent().summary);
  assert.equal(s.parent().reviewRef, `review:${replacement.id}`);
});

test('a second worker failure holds the implementation with both attempts named', async (t) => {
  const s = setup(t, { extra: true });
  await s.assessor.tick();
  const [failed] = s.active();
  s.writeStatus(failed, 'state=done exit=0 commits=0', modelError);
  await s.assessor.tick();
  const [replacement] = s.active();
  assert.notEqual(replacement.id, failed.id);
  s.writeStatus(replacement, 'state=failed exit=137 commits=0');
  await s.assessor.tick();
  assert.equal(s.parent().state, 'awaiting-orchestrator');
  assert.ok(s.parent().summary.includes(failed.id));
  assert.ok(s.parent().summary.includes(replacement.id));
  assert.match(s.parent().summary, /model/);
  assert.match(s.parent().summary, /killed/);
  assert.equal(s.worktrees.size, 3);
});

for (const status of ['state=done exit=0 commits=1', 'state=failed exit=137 commits=0']) {
  test(`a rejecting verdict survives reviewer termination (${status})`, async (t) => {
    const s = setup(t);
    await s.assessor.tick();
    const [review, peer] = s.active();
    s.writeVerdict(review, 'reject');
    s.writeStatus(review, status, modelError);
    s.finish(peer);
    await s.assessor.tick();
    assert.equal(s.parent().state, 'awaiting-orchestrator');
    assert.match(s.parent().summary, /B1.*Wrong result/);
    assert.equal(s.worktrees.size, 2);
    const retry = s.assessor.decide({ assessmentId: review.id, decision: 'retry', by: 'claude' });
    assert.equal(retry.ok, true);
    await s.assessor.tick();
    assert.equal(s.store.get(retry.job.id).state, 'cancelled');
    assert.equal(s.parent().state, 'awaiting-orchestrator');
  });
}

for (const decision of ['retry', 'reassign']) {
  test(`manual ${decision} reopens a hold caused solely by the failed reviewer`, async (t) => {
    const s = setup(t, { fallback: false });
    await s.assessor.tick();
    const [failed, peer] = s.active();
    s.finish(peer);
    s.writeStatus(failed, 'state=done exit=0 commits=0', modelError);
    await s.assessor.tick();
    assert.equal(s.parent().state, 'awaiting-orchestrator');
    assert.match(s.parent().summary, /no eligible.*reviewer/);
    if (decision === 'reassign') {
      s.lanes.push({ agent: 'dsh', model: 'fallback', provider: 'deepseek', capabilities: ['review'],
        enabled: true, ready: true, dispatchable: true, permissions: [] });
    }
    const result = s.assessor.decide({ assessmentId: failed.id, decision, by: 'claude' });
    assert.equal(result.ok, true, result.error);
    assert.equal(s.parent().state, 'verifying');
    assert.equal(s.active()[0].id, result.job.id);
    await s.assessor.tick();
    const replacement = s.store.get(result.job.id);
    assert.equal(replacement.state, 'dispatched', replacement.summary);
    assert.equal(replacement.steps.dispatch.agent, decision === 'retry' ? 'codebuddy' : 'dsh');
    s.finish(replacement);
    await s.assessor.tick();
    assert.equal(s.parent().reviewRef, `review:${replacement.id}`);
  });
}

for (const decision of ['retry', 'reassign']) {
  test(`manual ${decision} refuses a failed reviewer when the peer verdict also holds the gate`, async (t) => {
    const s = setup(t, { fallback: false });
    await s.assessor.tick();
    const [failed, peer] = s.active();
    s.finish(peer, 'reject');
    s.writeStatus(failed, 'state=done exit=0 commits=0', modelError);
    await s.assessor.tick();
    const held = s.parent();
    assert.equal(held.state, 'awaiting-orchestrator');
    assert.equal(held.steps.reviewGate.failureHold, null);
    assert.match(held.summary, /B1.*Wrong result/);
    const jobs = s.store.list();
    const result = s.assessor.decide({ assessmentId: failed.id, decision, by: 'claude' });
    assert.deepEqual(result, { ok: false, error: 'parent held for other reasons' });
    await s.assessor.tick();
    assert.deepEqual(s.store.list(), jobs);
  });
}

for (const missing of ['parent', 'reviewGate', 'parent steps']) {
  test(`replacement submit rejects a missing ${missing} as stale`, async (t) => {
    const s = setup(t, { fallback: false });
    await s.assessor.tick();
    const [review] = s.active();
    const parent = s.parent();
    const reviewer = parent.steps.reviewGate.reviewers[0];
    if (missing === 'parent steps') {
      delete parent.steps;
      s.store.put(parent);
    } else if (missing === 'reviewGate') {
      delete parent.steps.reviewGate;
      s.store.put(parent);
    }
    const result = s.assessor.submit({
      ...review.task,
      reviewOf: { ...review.task.reviewOf, assessmentId: missing === 'parent' ? 'missing-parent' : parent.id },
      recovery: { authorizedBy: 'claude', failedAttempt: review.id }
    }, { gateReplacement: { reviewer, resume: true, legacy: true } });
    assert.deepEqual(result, { ok: false, error: 'stale-review-gate' });
  });
}

test('manual retry returns a structured error when the fleet read throws', async (t) => {
  const s = setup(t, { fallback: false });
  await s.assessor.tick();
  const [failed, peer] = s.active();
  s.finish(peer);
  s.writeStatus(failed, 'state=done exit=0 commits=0', modelError);
  await s.assessor.tick();
  assert.equal(s.parent().steps.reviewGate.failureHold, failed.id);
  const assessor = createAssessor({ ...s.options, readFleet: () => { throw new Error('fleet read failed'); } });
  const jobs = s.store.list();
  const result = assessor.decide({ assessmentId: failed.id, decision: 'retry', by: 'claude' });
  assert.deepEqual(result, { ok: false, error: 'fleet read failed' });
  assert.deepEqual(s.store.list(), jobs);
});

for (const output of ['missing', 'invalid JSON']) {
  test(`a committed review with ${output} verdict holds without a replacement`, async (t) => {
    const s = setup(t);
    await s.assessor.tick();
    const [review, peer] = s.active();
    s.writeVerdict(review);
    const file = path.join(s.worktrees.get(review.steps.dispatch.branch), review.task.files[1]);
    if (output === 'missing') fs.unlinkSync(file);
    else fs.writeFileSync(file, '{');
    s.writeStatus(review, 'state=done exit=0 commits=1', modelError);
    s.finish(peer);
    await s.assessor.tick();
    assert.equal(s.parent().state, 'awaiting-orchestrator');
    assert.match(s.parent().summary, /cannot read review files|invalid JSON/);
    assert.equal(s.worktrees.size, 2);
  });
}

test('manual retry restores the peer review dropped while the gate was held', async (t) => {
  const s = setup(t, { fallback: false });
  await s.assessor.tick({ maxRuns: 1 });
  const [failed, peer] = s.active();
  assert.equal(peer.state, 'queued');
  s.writeStatus(failed, 'state=done exit=0 commits=0', modelError);
  await s.assessor.tick({ maxRuns: 0 });
  assert.equal(s.store.get(peer.id).state, 'cancelled');
  const result = s.assessor.decide({ assessmentId: failed.id, decision: 'retry', by: 'claude' });
  assert.equal(result.ok, true, result.error);
  await s.assessor.tick();
  const active = s.active();
  assert.deepEqual(active.map((review) => review.state), ['dispatched', 'dispatched']);
  for (const review of active) s.finish(review);
  await s.assessor.tick();
  assert.equal(s.parent().state, 'accepted');
});

for (const writtenVerdict of [false, true]) {
  test(`retry a pre-upgrade worker-failure hold with verdict present = ${writtenVerdict}`, async (t) => {
    const s = setup(t, { fallback: false });
    await s.assessor.tick();
    const [failed, peer] = s.active();
    s.writeStatus(failed, 'state=done exit=0 commits=0', modelError);
    s.finish(peer);
    await s.assessor.tick();
    const original = s.store.get(failed.id);
    delete original.failure;
    original.summary = `Review worker failed on ${failed.steps.dispatch.branch}: done, exit 0, commits 0`;
    s.store.put(original);
    const parent = s.parent();
    delete parent.steps.reviewGate.failureHold;
    delete parent.steps.reviewGate.verdicts;
    parent.summary = `Hermes held ${parent.taskId}: review ${failed.id} failed: ${original.summary}`;
    s.store.put(parent);
    if (writtenVerdict) s.writeVerdict(failed, 'reject');

    const result = s.assessor.decide({ assessmentId: failed.id, decision: 'retry', by: 'claude' });
    assert.equal(result.ok, true, result.error);
    await s.assessor.tick();
    assert.equal(s.parent().state, writtenVerdict ? 'awaiting-orchestrator' : 'verifying');
    assert.equal(s.store.get(result.job.id).state, writtenVerdict ? 'cancelled' : 'dispatched');
  });
}

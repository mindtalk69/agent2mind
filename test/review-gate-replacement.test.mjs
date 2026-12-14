import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore, JOB_STATES } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const now = Date.parse('2026-12-03T10:00:00Z');
const modelError = '400 model [hy3] service info not found';
const escalation = (level) => ({ ok: true, outcome: 'escalate', provider: 'jev', level, confidence: 0.8 });

function setup(t, { fallback = true, extra = false, holds = {} } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-review-replacement-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(root, 'jobs.jsonl') });
  const worktrees = new Map();
  const assessments = [];
  const inbox = [];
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
    assess: async ({ coordination: { agent } }) => {
      assessments.push(agent);
      return holds[agent] ? escalation(holds[agent]) : { ok: true, outcome: 'accept' };
    },
    record: (event) => ({ event }), inbox: (event) => inbox.push(event), routingLog: () => {},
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
  const assessor = createTestAssessor(options);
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
    const verdict = path.join(dir, review.task.files[0]);
    const { agent, model, base, head } = review.task.reviewOf;
    const findings = outcome === 'reject'
      ? [{ id: 'B1', severity: 'blocking', file: 'src/example.mjs', line: 1, summary: 'Wrong result' }] : [];
    fs.mkdirSync(path.dirname(verdict), { recursive: true });
    fs.writeFileSync(verdict, JSON.stringify({ verdict: outcome, reviewer: `${agent}/${model}`, task: job.taskId,
      base, head, findings, checks: ['Inspected exact diff'], unverified: [] }));
  };
  const finish = (review, outcome) => {
    writeVerdict(review, outcome);
    writeStatus(review, 'state=done exit=0 commits=1');
  };
  return { assessor, options, store, parent, active, writeStatus, writeVerdict, finish, worktrees, lanes, assessments, inbox };
}

for (const decision of ['reassign', 'retry']) {
  test(`manual ${decision} replaces a pending gate review without holding its parent`, async (t) => {
    const holds = { codebuddy: 'plausible' };
    const s = setup(t, { extra: true, holds });
    await s.assessor.tick();
    const [held, peer] = s.active();
    assert.equal(held.steps.jev.jevClass, 'unsure');
    assert.equal(held.state, 'awaiting-orchestrator');
    assert.equal(held.steps.dispatch, undefined);
    // Retry must assess the same reviewer again and can get a different JEV result.
    delete holds.codebuddy;
    const result = s.assessor.decide({ assessmentId: held.id, decision, by: 'claude', excludeAgents: ['dsh'] });
    assert.equal(result.ok, true, result.error);
    assert.equal(s.parent().state, 'verifying');
    assert.deepEqual(s.active().map(({ id }) => id), [result.job.id, peer.id]);
    assert.equal(s.store.get(held.id).state, 'superseded');
    assert.equal(s.parent().steps.reviewGate.replaced[0].class, 'pre-dispatch-hold');
    assert.equal(result.job.task.reviewOf.head, held.task.reviewOf.head);
    assert.deepEqual(result.job.task.recovery.excludeAgents.sort(),
      (decision === 'retry' ? ['codex', 'dsh', 'opencode'] : ['codebuddy', 'codex', 'dsh', 'opencode']).sort());
    const expected = decision === 'retry' ? 'codebuddy' : 'muse';
    await s.assessor.tick();
    const [replacement] = s.active();
    assert.equal(replacement.state, 'dispatched', replacement.summary);
    assert.equal(replacement.steps.dispatch.agent, expected);
    assert.equal(s.assessments.filter((agent) => agent === expected).length, decision === 'retry' ? 2 : 1);
    assert.equal(s.parent().state, 'verifying');
  });
}

test('JEV objects triggers a gate replacement and notifies the orchestrator on the next tick', async (t) => {
  const s = setup(t, { holds: { codebuddy: 'wrong' } });
  await s.assessor.tick();
  const [held, peer] = s.active();
  assert.equal(held.steps.jev.jevClass, 'objects');
  assert.equal(held.state, 'awaiting-orchestrator');
  await s.assessor.tick();
  const [replacement, stillPeer] = s.active();
  assert.equal(s.parent().state, 'verifying', s.parent().summary);
  assert.equal(stillPeer.id, peer.id);
  assert.equal(s.store.get(held.id).state, 'superseded');
  assert.equal(replacement.state, 'dispatched', replacement.summary);
  assert.equal(replacement.steps.dispatch.agent, 'dsh');
  assert.equal(s.parent().steps.reviewGate.replaced[0].class, 'pre-dispatch-objects');
  assert.equal(replacement.task.recovery.authorizedBy, 'hermes (review gate)');
  const notices = s.inbox.filter(({ status }) => status === 'auto-recovered');
  assert.equal(notices.length, 1);
  assert.equal(notices[0].data.autoRecovery.failureClass, 'pre-dispatch-objects');
  assert.equal(notices[0].data.autoRecovery.nextAssessment, replacement.id);
  s.finish(replacement);
  s.finish(peer);
  await s.assessor.tick();
  assert.equal(s.parent().state, 'accepted');
  assert.equal(s.parent().reviewRef, `review:${replacement.id}`);
});

test('JEV unsure keeps the review pending and the implementation verifying', async (t) => {
  const s = setup(t, { holds: { codebuddy: 'plausible' } });
  await s.assessor.tick();
  const [held, peer] = s.active();
  s.finish(peer);
  await s.assessor.tick();
  assert.equal(s.parent().state, 'verifying');
  assert.equal(s.active()[0].id, held.id);
  assert.equal(s.active()[0].steps.jev.jevClass, 'unsure');
  assert.equal(s.active()[0].state, 'awaiting-orchestrator');
  assert.equal(s.parent().steps.reviewGate.replaced, undefined);
});

for (const automatic of [false, true]) {
  test(`a third held review exhausts the slot's replacement budget (automatic = ${automatic})`, async (t) => {
    const s = setup(t, { extra: true, holds: { codebuddy: 'wrong', dsh: 'wrong', muse: automatic ? 'wrong' : 'plausible' } });
    s.lanes.push({ ...s.lanes.find(({ agent }) => agent === 'muse'), agent: 'grok' });
    await s.assessor.tick();
    const [first, peer] = s.active();
    await s.assessor.tick();
    assert.equal(s.parent().state, 'verifying');
    const [second] = s.active();
    await s.assessor.tick();
    assert.equal(s.parent().state, 'verifying');
    const [third] = s.active();
    assert.equal(third.steps.jev.jevClass, automatic ? 'objects' : 'unsure');
    if (automatic) await s.assessor.tick();
    else {
      const result = s.assessor.decide({ assessmentId: third.id, decision: 'reassign', by: 'claude' });
      assert.match(result.error, /replacement limit/);
    }
    const parent = s.parent();
    assert.equal(parent.state, 'awaiting-orchestrator');
    assert.deepEqual(parent.steps.reviewGate.jobs, [third.id, peer.id]);
    assert.deepEqual(parent.steps.reviewGate.replaced.map(({ failed, replacement }) => [failed, replacement]),
      [[first.id, second.id], [second.id, third.id]]);
    assert.match(parent.summary, /replacement limit/);
    assert.ok(parent.summary.includes(third.id));
    assert.ok(!s.assessments.includes('grok'));
    const jobs = s.store.list();
    for (const decision of ['reassign', 'retry']) {
      const repeated = s.assessor.decide({ assessmentId: third.id, decision, by: 'claude' });
      assert.deepEqual(s.store.list(), jobs);
      assert.deepEqual(repeated, { ok: false, error: 'review slot replacement limit reached' });
    }
  });
}

for (const heldFirst of [false, true]) {
  test(`worker failures and assignment holds share the slot limit (held first = ${heldFirst})`, async (t) => {
    const s = setup(t, { extra: true, holds: { [heldFirst ? 'codebuddy' : 'dsh']: 'wrong' } });
    await s.assessor.tick();
    if (!heldFirst) s.writeStatus(s.active()[0], 'state=done exit=0 commits=0', modelError);
    await s.assessor.tick();
    const [replacement] = s.active();
    assert.equal(replacement.task.reviewOf.agent, 'dsh');
    if (heldFirst) s.writeStatus(replacement, 'state=done exit=0 commits=0', modelError);
    await s.assessor.tick();
    const parent = s.parent();
    if (heldFirst) {
      assert.equal(parent.state, 'verifying');
      assert.equal(s.active()[0].steps.dispatch.agent, 'muse');
      assert.deepEqual(parent.steps.reviewGate.replaced.map((row) => row.class), ['pre-dispatch-objects', 'model']);
    } else {
      assert.equal(parent.state, 'awaiting-orchestrator');
      assert.match(parent.summary, /replacement limit/);
      assert.ok(parent.summary.includes(replacement.id));
      assert.deepEqual(parent.steps.reviewGate.replaced.map((row) => row.class), ['model']);
    }
  });
}

test('a peer rejection holds the gate when JEV objects to the other reviewer', async (t) => {
  const s = setup(t, { holds: { codebuddy: 'wrong' } });
  await s.assessor.tick();
  const [, peer] = s.active();
  s.finish(peer, 'reject');
  await s.assessor.tick();
  assert.equal(s.parent().state, 'awaiting-orchestrator');
  assert.match(s.parent().summary, /B1.*Wrong result/);
  assert.equal(s.parent().steps.reviewGate.replaced, undefined);
  const jobs = s.store.list();
  const [held] = s.active();
  for (const decision of ['reassign', 'retry']) {
    const result = s.assessor.decide({ assessmentId: held.id, decision, by: 'claude' });
    assert.deepEqual(s.store.list(), jobs);
    assert.deepEqual(result, { ok: false, error: 'parent held for other reasons' });
  }
});

for (const automatic of [false, true]) {
  test(`a pending gate review with no eligible replacement holds the implementation (automatic = ${automatic})`, async (t) => {
    const s = setup(t, { fallback: false, holds: { codebuddy: automatic ? 'wrong' : 'plausible' } });
    await s.assessor.tick();
    const [held] = s.active();
    if (automatic) await s.assessor.tick();
    else {
      const result = s.assessor.decide({ assessmentId: held.id, decision: 'reassign', by: 'claude' });
      assert.equal(result.error, 'no eligible replacement reviewer');
    }
    assert.equal(s.parent().state, 'awaiting-orchestrator');
    assert.match(s.parent().summary, /no eligible replacement reviewer/);
    assert.ok(s.parent().summary.includes(held.id));
    assert.equal(s.active()[0].id, held.id);
  });
}

for (const decision of ['reassign', 'retry']) {
  for (const legacy of [false, true]) {
    test(`manual ${decision} resumes a pending review slot when a reviewer is eligible (older hold = ${legacy})`, async (t) => {
      const holds = { codebuddy: decision === 'reassign' ? 'wrong' : 'plausible' };
      const s = setup(t, { fallback: false, holds });
      await s.assessor.tick();
      const [held, peer] = s.active();
      if (decision === 'reassign') await s.assessor.tick();
      else {
        const result = s.assessor.decide({ assessmentId: held.id, decision: 'reassign', by: 'claude' });
        assert.equal(result.error, 'no eligible replacement reviewer');
      }
      const parent = s.parent();
      assert.equal(parent.state, 'awaiting-orchestrator');
      if (legacy) {
        parent.steps.reviewGate.failureHold = null;
        s.store.put(parent);
      }
      if (decision === 'reassign') {
        const jobs = s.store.list();
        const unavailable = s.assessor.decide({ assessmentId: held.id, decision, by: 'claude' });
        assert.equal(unavailable.ok, false);
        assert.deepEqual(s.store.list(), jobs);
        s.lanes.push({ ...s.lanes[0], agent: 'dsh', model: 'fallback', provider: 'deepseek' });
      } else {
        delete holds.codebuddy;
      }
      const result = s.assessor.decide({ assessmentId: held.id, decision, by: 'claude' });
      assert.equal(result.ok, true, result.error);
      const gate = s.parent().steps.reviewGate;
      assert.equal(s.parent().state, 'verifying');
      assert.deepEqual(gate.jobs, [result.job.id, peer.id]);
      assert.equal(s.store.get(held.id).state, 'superseded');
      assert.equal(gate.replaced[0].class, decision === 'reassign' ? 'pre-dispatch-objects' : 'pre-dispatch-hold');
      assert.deepEqual(s.store.list().filter((job) => job.task.recovery?.failedAttempt === held.id).map(({ id }) => id), [result.job.id]);
      await s.assessor.tick();
      const [replacement] = s.active();
      assert.equal(replacement.state, 'dispatched', replacement.summary);
      assert.equal(replacement.steps.dispatch.agent, decision === 'retry' ? 'codebuddy' : 'dsh');
      s.finish(replacement);
      s.finish(peer);
      await s.assessor.tick();
      assert.equal(s.parent().state, 'accepted');
      assert.equal(s.parent().reviewRef, `review:${replacement.id}`);
    });
  }
}

for (const state of [...JOB_STATES, 'different run']) {
  test(`a registered review cannot use legacy recovery when the parent is in ${state}`, async (t) => {
    const s = setup(t);
    await s.assessor.tick();
    const [review] = s.active();
    const parent = s.parent();
    s.store.put(state === 'different run' ? { ...parent, run: parent.run + 1 } : { ...parent, state });
    const jobs = s.store.list();
    for (const decision of ['reassign', 'retry']) {
      const result = s.assessor.decide({ assessmentId: review.id, decision, by: 'claude' });
      assert.deepEqual(s.store.list(), jobs);
      assert.deepEqual(result, { ok: false, error: 'gate review must be replaced through the gate' });
    }
  });
}

test('cancelling a pending review still holds the gate', async (t) => {
  const s = setup(t, { holds: { codebuddy: 'wrong' } });
  await s.assessor.tick();
  const [held] = s.active();
  assert.equal(s.assessor.decide({ assessmentId: held.id, decision: 'cancel', by: 'claude' }).ok, true);
  await s.assessor.tick();
  assert.equal(s.parent().state, 'awaiting-orchestrator');
  assert.equal(s.active()[0].state, 'cancelled');
  assert.equal(s.parent().steps.reviewGate.replaced, undefined);
});

test('a zero-exit model failure replaces one reviewer and the gate accepts on its verdict', async (t) => {
  const s = setup(t);
  await s.assessor.tick();
  const [failed, peer] = s.active();
  assert.equal(failed.steps.dispatch.agent, 'codebuddy');
  s.writeStatus(failed, 'state=done exit=0 commits=0', modelError);
  await Promise.all([s.assessor.tick(), createTestAssessor({ ...s.options, owner: 'another-supervisor' }).tick()]);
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
  await createTestAssessor(s.options).tick();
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
    const jobs = s.store.list();
    const retry = s.assessor.decide({ assessmentId: review.id, decision: 'retry', by: 'claude' });
    assert.deepEqual(s.store.list(), jobs);
    assert.deepEqual(retry, { ok: false, error: 'gate review must be replaced through the gate' });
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
  const assessor = createTestAssessor({ ...s.options, readFleet: () => { throw new Error('fleet read failed'); } });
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
    const file = path.join(s.worktrees.get(review.steps.dispatch.branch), review.task.files[0]);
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
    if (writtenVerdict) {
      assert.deepEqual(result, { ok: false, error: 'gate review must be replaced through the gate' });
      assert.equal(s.parent().state, 'awaiting-orchestrator');
      assert.deepEqual(s.active().map(({ id }) => id), [failed.id, peer.id]);
      return;
    }
    assert.equal(result.ok, true, result.error);
    await s.assessor.tick();
    assert.equal(s.parent().state, 'verifying');
    assert.equal(s.store.get(result.job.id).state, 'dispatched');
  });
}

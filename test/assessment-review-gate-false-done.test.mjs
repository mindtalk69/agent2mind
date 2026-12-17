import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { capabilitiesHash, createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { classifyFailure } from '../src/delegation.mjs';
import { reviewTaskFor } from '../src/review-gate.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';

const creditLog = '429 Credits exhausted. Please visit the link below to purchase add-on packs and get more credits: https://www.codebuddy.ai/profile/usage (...)';
const rateLog = 'HTTP 429 Too Many Requests. Limit resets at 11:00 UTC';
const waitMs = 60_000;

function setup(t, { fallback = true, impact, beforeWorktreeList, readVerdicts } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-review-verdict-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(root, 'jobs.jsonl') });
  const worktrees = new Map();
  const inbox = [];
  const gitCalls = [];
  const dispatches = [];
  let now = Date.parse('2026-12-17T10:00:00Z');
  const lanes = [
    { agent: 'codebuddy', model: 'hy4', provider: 'tencent' },
    ...(fallback ? [{ agent: 'dsh', model: 'fallback', provider: 'deepseek' }] : [])
  ].map((lane) => ({ ...lane, capabilities: ['review'], permissions: [] }));
  const readCaps = () => ({ generatedAt: new Date(now).toISOString(), agents: lanes.map(({ agent, model }) => ({
    id: agent, enabled: true, ready: true, dispatchable: true, currentModel: model,
    models: [{ id: model, available: true }], capacity: { status: 'idle' }
  })) });
  const fleet = { ok: true, assignmentSource: 'local', lanes, policy: { exclude: [] }, hash: 'fixture-fleet' };
  const assessor = createAssessor({
    store, now: () => now, config: { reviewVerdictWaitMs: waitMs },
    briefCommitted: okBriefCommitted,
    readRoles: () => ({ reviewer: { ...lanes[0], reviewerPolicy: 'mandatory' } }),
    readFleet: () => fleet, readCaps,
    readRegistrySnapshot: () => null, readProviderCredits: () => null, readEvents: () => [],
    aa: async () => ({ ok: false }), modelgrep: async () => ({ ok: false }), ranking: async () => ({ ok: false }),
    assess: async () => ({ ok: true, outcome: 'accept' }),
    dispatch: async ({ task, lane }) => {
      dispatches.push(lane.agent);
      return { ok: true, branch: `agent/${lane.agent}/${task.id}` };
    },
    record: (event) => ({ ok: true, event }), inbox: (event) => inbox.push(event), routingLog: () => {}, readVerdicts,
    exec: async (bin, args) => {
      gitCalls.push(args.slice(2));
      assert.equal(bin, 'git');
      assert.equal(args[1], root);
      if (args[2] === 'rev-parse') return { stdout: 'bbbbbbb\n' };
      if (args[2] === 'merge-base') return { stdout: 'aaaaaaa\n' };
      assert.deepEqual(args.slice(2), ['worktree', 'list', '--porcelain', '-z']);
      beforeWorktreeList?.();
      return { stdout: [...worktrees].map(([branch, dir]) =>
        `worktree ${dir}\0HEAD bbbbbbb\0branch refs/heads/${branch}\0\0`).join('') };
    }
  });

  const { job } = assessor.submit({
    id: 'implementation', project: 'fixture', projectRoot: root,
    objective: 'Fix an example', deliverable: 'Working example', acceptance: ['Tests pass'],
    taskType: 'core', impact, files: ['src/example.mjs'], verify: 'npm test', base: 'main',
    authorization: { by: 'claude', dispatch: true }
  });
  const implementation = store.put({ ...job, state: 'verifying',
    steps: { dispatch: { agent: 'codex', branch: 'agent/codex/implementation' } } });
  const seedRun = (job, { state = 'dispatched', agent = 'codebuddy', commits = 1, log = '', verdict = false, report = false } = {}) => {
    const worktree = fs.mkdtempSync(path.join(root, 'worker-'));
    const branch = `agent/${agent}/${job.taskId}`;
    worktrees.set(branch, worktree);
    const finished = new Date(now).toISOString();
    fs.writeFileSync(path.join(worktree, '.agent-status'), `state=done exit=0 commits=${commits} finished=${finished}`);
    fs.writeFileSync(path.join(worktree, '.agent.log'), log);
    if (report) {
      const file = path.join(worktree, job.task.reviewOf.reportPath);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, '# Review\nNo findings.\n');
    }
    if (verdict) {
      const file = path.join(worktree, job.task.files[0]);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({
        verdict: 'accept', reviewer: 'codebuddy/hy4', task: implementation.taskId,
        base: 'aaaaaaa', head: 'bbbbbbb', findings: [], checks: ['Inspected diff'], unverified: [],
        ...(verdict === true ? {} : verdict)
      }));
    }
    return store.put({ ...job, state, steps: { dispatch: { branch, agent, at: finished },
      ...(state === 'verifying' && { completion: { completedAt: finished, state: 'done', exit: 0, commits } })
    } });
  };
  const gateReview = async (options) => {
    await assessor.tick({ maxRuns: 0 });
    const [id] = store.get(implementation.id).steps.reviewGate.jobs;
    return seedRun(store.get(id), options);
  };
  const standaloneReview = (options, id = 'standalone-review') => {
    // A review from a separate submission can have only taskType and its file allowlist.
    const { reviewOf, ...task } = reviewTaskFor(implementation, lanes[0]);
    const { job } = assessor.submit({ ...task, id, brief: path.join(root, 'review.md') });
    return seedRun(job, options);
  };
  const reportsFor = (job) => inbox.filter((event) =>
    event.status === 'awaiting-orchestrator' && event.data.assessmentId === job.id);
  return { assessor, store, implementation, gateReview, standaloneReview, seedRun, inbox, reportsFor, worktrees, gitCalls, dispatches,
    qualification: () => ({ fleetHash: fleet.hash, capsHash: capabilitiesHash(readCaps()), proposed: lanes[0], shortlist: [lanes[0]] }),
    tick: () => assessor.tick({ maxRuns: 0 }), advance: (ms) => { now += ms; } };
}

test('CodeBuddy credits exhaustion takes precedence over HTTP 429 at either exit code', () => {
  for (const exitCode of [0, 1]) {
    assert.equal(classifyFailure({ log: creditLog, exitCode, commits: 1 }).class, 'credits');
  }
});

test('a zero-exit review with inherited commits and no verdict marks CodeBuddy dry and queues a replacement', async (t) => {
  const s = setup(t);
  const review = await s.gateReview({ log: creditLog });
  await s.tick();
  const failed = s.store.get(review.id);
  assert.equal(failed.state, 'superseded');
  assert.equal(failed.failure.recommendation.failureClass, 'credits');
  assert.equal(failed.failure.reviewOutput, false);
  assert.deepEqual(s.assessor.dryAgents().map(({ agent }) => agent), ['codebuddy']);
  const [replacementId] = s.store.get(s.implementation.id).steps.reviewGate.jobs;
  const replacement = s.store.get(replacementId);
  assert.equal(replacement.state, 'queued');
  assert.equal(replacement.task.reviewOf.agent, 'dsh');
  assert.equal(replacement.task.recovery.failedAttempt, review.id);
  s.advance(1000);
  s.standaloneReview({ state: 'verifying' });
  await s.tick();
  assert.deepEqual(s.assessor.dryAgents().map(({ agent }) => agent), ['codebuddy']);
  assert.equal(s.inbox.filter((event) => event.status === 'provider-credit').length, 1);
});

test('a zero-exit review with a verdict enters verification', async (t) => {
  const s = setup(t);
  const review = await s.gateReview({ verdict: true });
  await s.tick();
  assert.equal(s.store.get(review.id).state, 'verifying');
  assert.equal(s.store.get(s.implementation.id).state, 'accepted');
});

test('an uncommitted standalone verdict is enough to enter verification', async (t) => {
  const s = setup(t);
  const review = s.standaloneReview({ commits: 0, verdict: true });
  await s.tick();
  assert.equal(s.store.get(review.id).state, 'verifying');
});

test('a Markdown report alone leaves the review on hold with an unknown failure', async (t) => {
  const s = setup(t);
  const review = await s.gateReview({ report: true });
  await s.tick();
  const failed = s.store.get(review.id);
  assert.equal(failed.state, 'awaiting-orchestrator');
  assert.equal(failed.failure.recommendation.failureClass, 'unknown');
  assert.equal(failed.failure.reviewOutput, false);
  assert.match(s.store.get(s.implementation.id).summary, /missing verdict/);
});

test('a zero-exit review with a short rate limit waits for the reset before replacement', async (t) => {
  const s = setup(t);
  const review = await s.gateReview({ log: 'HTTP 429 Too Many Requests. Limit resets in 2 min' });
  await s.tick();
  assert.equal(s.store.get(review.id).failure.recommendation.failureClass, 'rate_limit');
  s.advance(3 * 60_000 - 1);
  await s.tick();
  assert.deepEqual(s.store.get(s.implementation.id).steps.reviewGate.jobs, [review.id]);
  s.advance(1);
  await s.tick();
  const [replacementId] = s.store.get(s.implementation.id).steps.reviewGate.jobs;
  assert.equal(s.store.get(replacementId).task.recovery.failedAttempt, review.id);
});

test('an overdue review without a verdict reports once while a review with a verdict stays verifying', async (t) => {
  const s = setup(t);
  const missing = await s.gateReview({ state: 'verifying' });
  const present = s.standaloneReview({ state: 'verifying', verdict: true });
  const reports = (job) => s.inbox.filter((event) =>
    event.status === 'awaiting-orchestrator' && event.data.assessmentId === job.id);
  s.advance(waitMs - 1);
  await s.tick();
  assert.equal(s.store.get(missing.id).state, 'verifying');
  assert.equal(reports(missing).length, 0);
  s.advance(1000);
  await Promise.all([s.tick(), s.tick()]);
  for (let tick = 0; tick < 9; tick += 1) {
    s.advance(1000);
    await s.tick();
  }
  assert.equal(s.store.get(missing.id).state, 'awaiting-orchestrator');
  assert.equal(reports(missing).length, 1);
  assert.ok(reports(missing)[0].detail.includes(missing.steps.dispatch.branch));
  assert.match(reports(missing)[0].detail, /1 minute/);
  assert.equal(s.store.get(present.id).state, 'verifying');
  assert.equal(reports(present).length, 0);
});

test('a zero-exit implementation with commits still enters verification', async (t) => {
  const s = setup(t);
  const job = s.seedRun(s.implementation, { agent: 'codex', log: creditLog });
  await s.tick();
  assert.equal(s.store.get(job.id).state, 'verifying');
  assert.equal(s.store.get(job.id).failure, undefined);
});

test('ordinary rate limits and quoted test output do not classify as credits exhaustion', () => {
  assert.equal(classifyFailure({ log: rateLog, exitCode: 1 }).class, 'rate_limit');
  const testOutput = '# Subtest: provider fixture\n```\nCredits exhausted\n```\n# fail 1';
  assert.equal(classifyFailure({ log: testOutput, exitCode: 1 }).class, 'task');
  assert.equal(classifyFailure({ log: '+    "Credits exhausted"' }).class, 'unknown');
  assert.equal(classifyFailure({ log: 'ok 1 - handles Credits exhausted' }).class, 'unknown');
});

for (const recordedVerdict of [true, undefined]) {
  test(`a pruned review of an accepted implementation stays verifying (recorded verdict: ${recordedVerdict})`, async (t) => {
    const s = setup(t);
    const review = await s.gateReview({ state: 'verifying', verdict: true });
    if (recordedVerdict) {
      s.store.put({ ...review, steps: { ...review.steps, completion: { ...review.steps.completion, reviewVerdict: true } } });
    }
    await s.tick();
    assert.equal(s.store.get(s.implementation.id).state, 'accepted');
    const before = s.store.get(review.id);
    const branch = review.steps.dispatch.branch;
    fs.rmSync(s.worktrees.get(branch), { recursive: true });
    s.worktrees.delete(branch);
    s.inbox.length = 0;
    s.gitCalls.length = 0;
    s.advance(waitMs);
    await s.tick();
    assert.deepEqual(s.store.get(review.id), before);
    assert.deepEqual(s.inbox, []);
    assert.deepEqual(s.gitCalls, []);
  });
}

test('200 qualified jobs plus 50 overdue reviews with recorded verdicts do no Git work', async (t) => {
  const s = setup(t);
  const parent = s.store.put({ ...s.implementation, state: 'accepted' });
  const qualification = s.qualification();
  for (let index = 0; index < 200; index += 1) {
    const id = `qualified-${index}`;
    s.store.put({ ...parent, id, taskId: id, state: 'qualified', requires: ['dispatch-authorization'],
      task: { ...parent.task, id, authorization: { dispatch: false } },
      steps: { local: qualification } });
  }
  const reviews = [];
  for (let index = 0; index < 50; index += 1) {
    const id = `completed-review-${index}`;
    // No parent guard can hide a missing recorded-verdict guard here.
    const review = s.standaloneReview({ state: 'verifying', verdict: true }, id);
    reviews.push(s.store.put({ ...review,
      steps: { ...review.steps, completion: { ...review.steps.completion, reviewVerdict: true } } }));
  }
  s.inbox.length = 0;
  s.advance(waitMs);
  await s.tick();
  assert.equal(s.store.view().filter((job) => job.state === 'qualified').length, 200);
  assert.ok(reviews.every((review) => s.store.get(review.id).state === 'verifying'));
  assert.equal(s.gitCalls.length, 0);
  assert.deepEqual(s.inbox, []);
});

test('overdue legacy reviews share one project lookup per tick and report only a confirmed missing verdict', async (t) => {
  const s = setup(t);
  const missing = await s.gateReview({ state: 'verifying' });
  const legacyReview = (id, options) => s.seedRun({
    ...missing, id, taskId: id, task: { ...missing.task, id }
  }, { state: 'verifying', ...options });
  const present = legacyReview('legacy-with-verdict', { verdict: true });
  const absent = legacyReview('legacy-without-worktree', {});
  const prunable = legacyReview('legacy-with-prunable-worktree', {});
  const explicitFalse = legacyReview('legacy-with-explicit-false', { verdict: true });
  const storedFalse = s.store.put({ ...explicitFalse,
    steps: { ...explicitFalse.steps, completion: { ...explicitFalse.steps.completion, reviewVerdict: false } } });
  s.worktrees.delete(absent.steps.dispatch.branch);
  fs.rmSync(s.worktrees.get(prunable.steps.dispatch.branch), { recursive: true });
  s.gitCalls.length = 0;
  s.advance(waitMs);
  await s.tick();
  assert.deepEqual(s.gitCalls, [['worktree', 'list', '--porcelain', '-z']]);
  for (const review of [present, storedFalse]) {
    assert.deepEqual(s.store.get(review.id), review);
    assert.deepEqual(s.reportsFor(review), []);
  }
  await s.tick();
  for (const review of [missing, absent, prunable]) {
    assert.equal(s.store.get(review.id).state, 'awaiting-orchestrator');
    assert.equal(s.reportsFor(review).length, 1);
  }
});

test('an overdue gate review with no verdict can be reassigned through the parent gate', async (t) => {
  const s = setup(t);
  const review = await s.gateReview({ state: 'verifying' });
  await s.tick();
  assert.equal(s.store.get(s.implementation.id).state, 'verifying');
  s.advance(waitMs);
  await s.tick();
  const failed = s.store.get(review.id);
  assert.equal(failed.failure.recommendation.failureClass, 'unknown');
  assert.equal(failed.failure.reviewOutput, false);
  assert.equal(s.store.get(s.implementation.id).steps.reviewGate.failureHold, review.id);
  const replacement = s.assessor.decide({ assessmentId: review.id, decision: 'reassign', by: 'claude' });
  assert.equal(replacement.ok, true, replacement.error);
  assert.equal(replacement.job.task.reviewOf.agent, 'dsh');
  assert.equal(s.store.get(s.implementation.id).state, 'verifying');
});

for (const absentFromListing of [true, false]) {
  test(`a missing review worktree times out and enables reassignment (absent from listing: ${absentFromListing})`, async (t) => {
    const s = setup(t);
    const review = await s.gateReview({ state: 'verifying' });
    const { branch } = review.steps.dispatch;
    if (absentFromListing) s.worktrees.delete(branch);
    else fs.rmSync(s.worktrees.get(branch), { recursive: true });

    s.advance(waitMs - 1);
    await s.tick();
    assert.equal(s.store.get(review.id).state, 'verifying');
    assert.equal(s.store.get(s.implementation.id).state, 'verifying');
    assert.deepEqual(s.reportsFor(review), []);

    s.advance(1);
    await s.tick();
    await s.tick();
    const failed = s.store.get(review.id);
    assert.equal(failed.state, 'awaiting-orchestrator');
    assert.equal(failed.failure.evidence.reviewVerdict, false);
    assert.equal(s.reportsFor(review).length, 1);
    const held = s.store.get(s.implementation.id);
    assert.equal(held.state, 'awaiting-orchestrator');
    assert.equal(held.steps.reviewGate.failureHold, review.id);
    const replacement = s.assessor.decide({ assessmentId: review.id, decision: 'reassign', by: 'claude' });
    assert.equal(replacement.ok, true, replacement.error);
    assert.equal(replacement.job.task.reviewOf.agent, 'dsh');
    assert.equal(s.store.get(s.implementation.id).state, 'verifying');
  });
}

test('a failed worktree lookup leaves an overdue gate review pending and is retried on the next tick', async (t) => {
  let lookupFails = true;
  const s = setup(t, { beforeWorktreeList: () => {
    if (lookupFails) throw Object.assign(new Error('cannot start git'), { code: 'ENOENT' });
  } });
  const review = await s.gateReview({ state: 'verifying' });
  s.advance(waitMs);
  await s.tick();
  assert.equal(s.store.get(review.id).state, 'verifying');
  assert.equal(s.store.get(s.implementation.id).state, 'verifying');
  assert.deepEqual(s.reportsFor(review), []);
  lookupFails = false;
  await s.tick();
  assert.equal(s.store.get(review.id).state, 'awaiting-orchestrator');
  assert.equal(s.reportsFor(review).length, 1);
  assert.equal(s.gitCalls.filter(([command]) => command === 'worktree').length, 2);
});

test('a missing worktree times out so the gate can read a sibling blocking verdict', async (t) => {
  const s = setup(t, { impact: 'high' });
  const blocker = { id: 'B1', severity: 'blocking', file: 'src/example.mjs', line: 1, summary: 'Example fails' };
  const review = await s.gateReview({ state: 'verifying', verdict: { verdict: 'reject', findings: [blocker] } });
  s.store.put({ ...review, steps: { ...review.steps, completion: { ...review.steps.completion, reviewVerdict: true } } });
  const [, siblingId] = s.store.get(s.implementation.id).steps.reviewGate.jobs;
  const sibling = s.seedRun(s.store.get(siblingId), { state: 'verifying', agent: 'dsh' });
  s.worktrees.delete(sibling.steps.dispatch.branch);

  s.advance(waitMs - 1);
  await s.tick();
  assert.equal(s.store.get(s.implementation.id).state, 'verifying');
  assert.equal(s.store.get(sibling.id).state, 'verifying');
  s.advance(1);
  await s.tick();
  await s.tick();
  const held = s.store.get(s.implementation.id);
  assert.equal(held.state, 'awaiting-orchestrator');
  assert.match(held.summary, /B1 blocking: Example fails/);
  const [result] = held.steps.reviewGate.verdicts;
  assert.equal(result.jobId, review.id);
  assert.equal(result.ok, true);
  assert.equal(result.verdict.verdict, 'reject');
  assert.equal(s.reportsFor(sibling).length, 1);
});

test('an overdue standalone review with no worktree is reported once', async (t) => {
  const s = setup(t);
  const review = s.standaloneReview({ state: 'verifying' });
  s.store.put({ ...review, reportedAt: review.steps.dispatch.at, steps: { dispatch: review.steps.dispatch } });
  s.worktrees.delete(review.steps.dispatch.branch);
  s.advance(waitMs - 1);
  await s.tick();
  assert.equal(s.store.get(review.id).state, 'verifying');
  assert.deepEqual(s.reportsFor(review), []);
  s.advance(1);
  await s.tick();
  await s.tick();
  assert.equal(s.store.get(review.id).state, 'awaiting-orchestrator');
  assert.equal(s.reportsFor(review).length, 1);
});

test('a transient worktree listing error is retried by the next consumer in the same tick', async (t) => {
  let listings = 0;
  const s = setup(t, { beforeWorktreeList: () => {
    if (++listings === 1) throw new Error('worktree listing timed out');
  } });
  const review = await s.gateReview({ state: 'verifying', verdict: true });
  s.store.put({ ...review, steps: { ...review.steps, completion: { ...review.steps.completion, reviewVerdict: true } } });
  const overdue = s.standaloneReview({ state: 'verifying' });
  s.advance(waitMs);
  await s.tick();
  assert.equal(s.store.get(s.implementation.id).state, 'accepted');
  assert.equal(listings, 2);
  assert.equal(s.store.get(overdue.id).state, 'verifying');
  assert.deepEqual(s.reportsFor(overdue), []);
});

for (const overdue of [false, true]) {
  test(`an injected verdict reader receives legacy verifying reviews without a worktree lookup (overdue: ${overdue})`, async (t) => {
    const read = [];
    const s = setup(t, { readVerdicts: async (jobs) => jobs.map(({ id }) => {
      read.push(id);
      return { jobId: id, ok: true, verdict: { verdict: 'accept', findings: [] } };
    }) });
    const review = await s.gateReview({ state: 'verifying' });
    s.worktrees.delete(review.steps.dispatch.branch);
    s.gitCalls.length = 0;
    if (overdue) s.advance(waitMs);
    await s.tick();
    assert.deepEqual(read, [review.id]);
    assert.deepEqual(s.gitCalls, []);
    assert.equal(s.store.get(s.implementation.id).state, 'accepted');
  });
}

test('a five-minute reset retries the same reviewer after the reset and grace minute', async (t) => {
  const s = setup(t, { fallback: false });
  const review = await s.gateReview({ log: 'HTTP 429 Too Many Requests. Limit resets in 5 min' });
  await s.tick();
  assert.equal(s.store.get(review.id).failure.recommendation.route, 'same');
  s.advance(6 * 60_000 - 1);
  await s.assessor.tick();
  assert.deepEqual(s.store.get(s.implementation.id).steps.reviewGate.jobs, [review.id]);
  assert.deepEqual(s.dispatches, []);
  s.advance(1);
  await s.assessor.tick();
  const [replacementId] = s.store.get(s.implementation.id).steps.reviewGate.jobs;
  const replacement = s.store.get(replacementId);
  assert.deepEqual(s.dispatches, ['codebuddy']);
  assert.equal(replacement.steps.dispatch.agent, 'codebuddy');
  assert.equal(replacement.task.recovery.failedAttempt, review.id);
  assert.ok(!replacement.task.recovery.excludeAgents.includes('codebuddy'));
});

test('Markdown blockquotes do not count as provider credits errors', () => {
  assert.notEqual(classifyFailure({ log: `  > ${creditLog}`, exitCode: 0, commits: 1 }).class, 'credits');
  assert.equal(classifyFailure({ log: creditLog, exitCode: 0, commits: 1 }).class, 'credits');
});

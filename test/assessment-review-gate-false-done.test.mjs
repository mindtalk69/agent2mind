import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { classifyFailure } from '../src/delegation.mjs';
import { reviewTaskFor } from '../src/review-gate.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';

const creditLog = '429 Credits exhausted. Please visit the link below to purchase add-on packs and get more credits: https://www.codebuddy.ai/profile/usage (...)';
const rateLog = 'HTTP 429 Too Many Requests. Limit resets at 11:00 UTC';
const waitMs = 60_000;

function setup(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-review-verdict-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(root, 'jobs.jsonl') });
  const worktrees = new Map();
  const inbox = [];
  let now = Date.parse('2026-12-17T10:00:00Z');
  const lanes = [
    { agent: 'codebuddy', model: 'hy4', provider: 'tencent' },
    { agent: 'dsh', model: 'fallback', provider: 'deepseek' }
  ].map((lane) => ({ ...lane, capabilities: ['review'], permissions: [] }));
  const assessor = createAssessor({
    store, now: () => now, config: { reviewVerdictWaitMs: waitMs },
    briefCommitted: okBriefCommitted,
    readRoles: () => ({ reviewer: { ...lanes[0], reviewerPolicy: 'mandatory' } }),
    readFleet: () => ({ ok: true, assignmentSource: 'local', lanes, policy: { exclude: [] } }),
    readCaps: () => ({ generatedAt: new Date(now).toISOString(), agents: lanes.map(({ agent, model }) => ({
      id: agent, enabled: true, ready: true, dispatchable: true, currentModel: model,
      models: [{ id: model, available: true }], capacity: { status: 'idle' }
    })) }),
    readRegistrySnapshot: () => null, readProviderCredits: () => null, readEvents: () => [],
    record: (event) => ({ ok: true, event }), inbox: (event) => inbox.push(event), routingLog: () => {},
    exec: async (bin, args) => {
      assert.equal(bin, 'git');
      assert.equal(args[1], root);
      if (args[2] === 'rev-parse') return { stdout: 'bbbbbbb\n' };
      if (args[2] === 'merge-base') return { stdout: 'aaaaaaa\n' };
      assert.deepEqual(args.slice(2), ['worktree', 'list', '--porcelain', '-z']);
      return { stdout: [...worktrees].map(([branch, dir]) =>
        `worktree ${dir}\0HEAD bbbbbbb\0branch refs/heads/${branch}\0\0`).join('') };
    }
  });

  const { job } = assessor.submit({
    id: 'implementation', project: 'fixture', projectRoot: root,
    objective: 'Fix an example', deliverable: 'Working example', acceptance: ['Tests pass'],
    taskType: 'core', files: ['src/example.mjs'], verify: 'npm test', base: 'main',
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
        base: 'aaaaaaa', head: 'bbbbbbb', findings: [], checks: ['Inspected diff'], unverified: []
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
  const standaloneReview = (options) => {
    // A review from a separate submission can have only taskType and its file allowlist.
    const { reviewOf, ...task } = reviewTaskFor(implementation, lanes[0]);
    const { job } = assessor.submit({ ...task, id: 'standalone-review', brief: path.join(root, 'review.md') });
    return seedRun(job, options);
  };
  return { assessor, store, implementation, gateReview, standaloneReview, seedRun, inbox,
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

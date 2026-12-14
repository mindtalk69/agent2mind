import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { promisify } from 'node:util';
import { preferredReviewerLane, reviewedRefsFor, reviewersFor, reviewTaskFor, renderReviewReport, consistent, readVerdicts } from '../src/review-gate.mjs';
import { resolveReviewerProfile } from '../src/reviewer-profile.mjs';
import { verdictPathFor } from '../src/review-verdict.mjs';
import { createAssessor, createAssessmentStore, readProjectFleet, normalizeTaskPackage, defaultDispatch } from '../src/assessment.mjs';
import { authorizePlan, authorizeRecovery, createPlanStore, markDispatched, markVerifying, recordFailure } from '../src/plan.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { normalizeCoordinationEvent } from '../src/coordination.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const NOW = Date.parse('2026-11-28T10:00:00Z');
const lanes = [
  { agent: 'codex', model: 'implementation', provider: 'openai', capabilities: ['core', 'review'] },
  { agent: 'muse', model: 'review-one', provider: 'meta', capabilities: ['review'] },
  { agent: 'dsh', model: 'review-two', provider: 'deepseek', capabilities: ['review'] }
].map((lane) => ({ ...lane, ready: true, dispatchable: true, enabled: true, permissions: [] }));
const roles = (reviewerPolicy) => ({ roles: { reviewer: { provider: 'deepseek', model: 'review-two', reviewerPolicy } } });
const verdict = (extra = {}) => ({ verdict: 'accept', reviewer: 'dsh/review-two', task: 'T27',
  base: 'aaaaaaa', head: 'bbbbbbb', findings: [], checks: ['inspected diff'], unverified: [], ...extra });
const finding = (severity = 'blocking', id = 'B1') => ({ id, severity, file: 'src/example.mjs', line: 1, summary: 'Wrong result' });

function setup(t, { policy = 'mandatory', impact = 'routine', capabilities = ['core'] } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-review-gate-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'project');
  fs.mkdirSync(path.join(root, 'docs/agents'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs/agents/fleet.json'), JSON.stringify({ lanes, policy: { exclude: [] } }));
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const events = [], dispatches = [], worktrees = new Map();
  const implementation = { base: 'aaaaaaa', head: 'bbbbbbb' };
  const exec = async (bin, args) => {
    assert.equal(bin, 'git');
    if (args[2] === 'rev-parse') {
      assert.deepEqual(args, ['-C', root, 'rev-parse', '--verify', 'refs/heads/agent/codex/example^{commit}']);
      return { stdout: implementation.head + '\n' };
    }
    if (args[2] === 'merge-base') {
      assert.deepEqual(args, ['-C', root, 'merge-base', '--', implementation.head, 'HEAD']);
      return { stdout: implementation.base + '\n' };
    }
    assert.deepEqual(args, ['-C', root, 'worktree', 'list', '--porcelain', '-z']);
    return { stdout: [...worktrees].map(([branch, worktree]) => `worktree ${worktree}\0HEAD bbbbbbb\0branch refs/heads/${branch}\0\0`).join('') };
  };
  const options = {
    store, planStore: createPlanStore({ file: path.join(dir, 'plans.jsonl') }),
    cache: createEvidenceCache({ file: null }), now: () => NOW, exec,
    readRoles: () => roles(policy), readFleet: readProjectFleet,
    readCaps: () => ({ generatedAt: new Date(NOW).toISOString(), agents: lanes.map((lane) => ({
      id: lane.agent, enabled: true, ready: true, dispatchable: true, currentModel: lane.model,
      models: [{ id: lane.model, available: true }], capacity: { status: 'idle' }
    })) }),
    readRegistrySnapshot: () => null, readEvents: () => [],
    aa: async () => ({ ok: false, error: 'offline' }), modelgrep: async () => ({ ok: false, error: 'offline' }),
    ranking: async () => ({ ok: false, error: 'offline' }), assess: async () => ({ ok: true, outcome: 'accept' }),
    dispatch: async ({ task, lane }) => {
      dispatches.push({ task, lane });
      const branch = `agent/${lane.agent}/${task.id}`;
      const worktree = path.join(dir, `worktree ${dispatches.length}`);
      fs.mkdirSync(worktree);
      fs.writeFileSync(path.join(worktree, '.agent-status'), 'state=running');
      worktrees.set(branch, worktree);
      assert.match(fs.readFileSync(task.brief, 'utf8'), /never copy another verdict/i);
      return { ok: true, branch };
    },
    record: (input) => {
      const event = normalizeCoordinationEvent(input, { now: new Date(NOW) });
      assert.equal(event.ok, true, JSON.stringify(event));
      events.push(event.event);
      return event;
    }, inbox: () => {}, routingLog: () => {}
  };
  const assessor = createTestAssessor(options);
  const submitted = assessor.submit({ id: 'T27', project: 'project', projectRoot: root,
    objective: 'Implement example', deliverable: 'Working example', acceptance: ['Correct result'],
    files: ['src/example.mjs'], verify: 'npm test', taskType: 'core', capabilities, impact,
    authorization: { by: 'claude', dispatch: true } });
  const job = store.put({ ...submitted.job, state: 'verifying', steps: {
    dispatch: { branch: 'agent/codex/example', agent: 'codex', model: 'implementation', status: 'acknowledged' }
  } });
  const reviews = () => store.list().filter((row) => row.task.taskType === 'review');
  const finish = (review, data = verdict(), report) => {
    const worktree = worktrees.get(review.steps.dispatch.branch);
    const { reportPath } = review.task.reviewOf;
    fs.writeFileSync(path.join(worktree, '.agent-status'), 'state=done exit=0 commits=1');
    fs.mkdirSync(path.join(worktree, 'tasks/reviews'), { recursive: true });
    if (report !== undefined) fs.writeFileSync(path.join(worktree, reportPath), report);
    if (data !== null) fs.writeFileSync(path.join(worktree, verdictPathFor(reportPath)), JSON.stringify({ ...data,
      reviewer: `${review.steps.dispatch.agent}/${review.steps.dispatch.model}` }));
  };
  return { root, dir, job, store, options, assessor, events, dispatches, reviews, finish, worktrees, implementation };
}

test('preferredReviewerLane follows role order and skips ineligible matches', () => {
  const primary = { provider: 'deepseek', model: 'review-two', fallback: [
    { provider: 'other', model: 'review-one' },
    { provider: 'meta', model: 'review-one' },
    { provider: 'openai', model: 'implementation' }
  ] };
  const config = { roles: { reviewer: primary } };
  const advisory = { ...lanes[2], agent: 'advisory', advisory: true };
  const pool = [advisory, ...lanes];

  assert.equal(preferredReviewerLane(pool, config, null), lanes[2]);
  assert.equal(preferredReviewerLane(pool, config, 'dsh'), lanes[1]);
  assert.equal(preferredReviewerLane([advisory, lanes[0]], config, 'codex'), null);
});

test('role provider/model resolves to a lane; implementer excluded and high/security get two', () => {
  const job = { task: { impact: 'high' }, steps: { dispatch: { agent: 'codex' } } };
  assert.deepEqual(reviewersFor(job, { lanes, roles: roles('mandatory') }).reviewers.map((r) => r.agent), ['dsh', 'muse']);
  job.task = { capabilities: ['security'] };
  assert.equal(reviewersFor(job, { lanes, roles: roles('mandatory') }).reviewers.length, 2);
  assert.equal(reviewersFor(job, { lanes: [lanes[0]], roles: roles('mandatory') }).shortfall, 2);
});

test('reviewer role walks primary then fallbacks in order, skipping the implementer', () => {
  const job = { task: {}, steps: { dispatch: { agent: 'codex' } } };
  const reviewer = (r) => ({ roles: { reviewer: r } });
  const primary = { provider: 'deepseek', model: 'review-two', fallback: [{ provider: 'meta', model: 'review-one' }] };
  assert.equal(reviewersFor(job, { lanes, roles: reviewer(primary) }).reviewers[0].agent, 'dsh');

  const missing = { provider: 'anthropic', model: 'unmatched', fallback: [{ provider: 'meta', model: 'review-one' }] };
  assert.equal(reviewersFor(job, { lanes, roles: reviewer(missing) }).reviewers[0].agent, 'muse');
  const ordered = { ...missing, fallback: [{ provider: 'meta', model: 'review-one' }, { provider: 'deepseek', model: 'review-two' }] };
  assert.equal(reviewersFor(job, { lanes, roles: reviewer(ordered) }).reviewers[0].agent, 'muse');
  const reversed = { ...ordered, fallback: [ordered.fallback[1], ordered.fallback[0]] };
  assert.equal(reviewersFor(job, { lanes, roles: reviewer(reversed) }).reviewers[0].agent, 'dsh');

  const implementer = { task: {}, steps: { dispatch: { agent: 'dsh' } } };
  assert.equal(reviewersFor(implementer, { lanes, roles: reviewer(primary) }).reviewers[0].agent, 'muse');
  const allSelf = { task: {}, steps: { dispatch: { agent: 'dsh' } } };
  const selfOnly = { provider: 'deepseek', model: 'review-two', fallback: [{ provider: 'deepseek', model: 'review-two-alt' }] };
  const lanesAlt = [...lanes, { agent: 'dsh2', model: 'review-two-alt', provider: 'deepseek', capabilities: ['review'], ready: true, enabled: true, permissions: [] }];
  assert.notEqual(reviewersFor(allSelf, { lanes: lanesAlt, roles: reviewer(selfOnly) }).reviewers[0].agent, 'dsh');

  const providerless = { agent: 'free', model: 'review-two', capabilities: ['review'], ready: true, enabled: true, permissions: [] };
  assert.equal(reviewersFor(job, { lanes: [...lanes, providerless],
    roles: reviewer({ provider: 'other', model: 'review-two' }) }).reviewers[0].agent, 'free');

  assert.equal(reviewersFor(job, { lanes, roles: reviewer({ provider: 'x', model: 'none', fallback: [{ provider: 'y', model: 'nada' }] }) })
    .reviewers[0].agent, 'muse', 'no matching candidate keeps the first eligible lane');
});

test('implicit and named lanes profiles preserve legacy selection', () => {
  const job = { task: { impact: 'high' }, steps: { dispatch: { agent: 'codex' } } };
  const options = { lanes, roles: roles('mandatory') };
  const legacy = reviewersFor(job, options);
  assert.deepEqual(legacy, {
    reviewers: [
      { agent: 'dsh', model: 'review-two', why: 'reviewer role from roles.json' },
      { agent: 'muse', model: 'review-one', why: 'second reviewer from a different provider (meta)' }
    ], shortfall: 0, reasons: [], advisory: []
  });
  assert.deepEqual(reviewersFor(job, { ...options, profile: resolveReviewerProfile({}, options.roles) }), legacy);
  const profile = resolveReviewerProfile({ reviewer: 'standard' }, { reviewerProfiles: { standard: { mode: 'lanes' } } });
  assert.deepEqual(reviewersFor(job, { ...options, profile }), { ...legacy, profile: 'standard' });
});

test('the dedicated matching agent and model review first, with a second lane for high impact', () => {
  const profile = { name: 'dedicated', mode: 'dedicated', agent: 'muse', model: 'review-one', fallback: 'hold' };
  const otherModel = { ...lanes[1], model: 'other-model' };
  const options = { lanes: [otherModel, ...lanes], roles: roles('mandatory'), profile };
  const job = { task: {}, steps: { dispatch: { agent: 'codex' } } };
  const selection = reviewersFor(job, options);
  assert.equal(selection.profile, 'dedicated');
  assert.deepEqual(selection.reviewers.map(({ agent, model }) => [agent, model]), [['muse', 'review-one']]);
  const high = reviewersFor({ ...job, task: { impact: 'high' } }, options);
  assert.deepEqual(high.reviewers.map(({ agent, model }) => [agent, model]), [['muse', 'review-one'], ['dsh', 'review-two']]);
  assert.equal(high.shortfall, 0);
});

test('dedicated reviewer unavailability either holds or falls back to lane selection', () => {
  const profile = { name: 'dedicated', mode: 'dedicated', agent: 'muse', model: 'review-one', fallback: 'hold' };
  const job = { task: { impact: 'high' }, steps: { dispatch: { agent: 'codex' } } };
  const reason = 'dedicated reviewer muse/review-one unavailable: no matching eligible review lane';
  for (const pool of [lanes.filter((lane) => lane.agent !== 'muse'), [
    ...lanes.filter((lane) => lane.agent !== 'muse'), { ...lanes[1], advisory: true }
  ]]) {
    const options = { lanes: pool, roles: roles('mandatory') };
    const held = reviewersFor(job, { ...options, profile });
    assert.deepEqual(held.reviewers, []);
    assert.deepEqual(held.reasons, [reason]);
    assert.equal(held.shortfall, 2);
    const fallback = reviewersFor(job, { ...options, profile: { ...profile, fallback: 'lanes' } });
    const legacy = reviewersFor(job, options);
    assert.deepEqual(fallback, { ...legacy, profile: 'dedicated', reasons: [...legacy.reasons, reason], fallbackReason: reason });
  }
});

test('a dedicated reviewer cannot review their own implementation', () => {
  const job = { task: {}, steps: { dispatch: { agent: 'codex' } } };
  const profile = { name: 'dedicated', mode: 'dedicated', agent: 'codex', model: 'implementation', fallback: 'hold' };
  const options = { lanes, roles: roles('mandatory') };
  const held = reviewersFor(job, { ...options, profile });
  const reason = 'dedicated reviewer codex/implementation unavailable: agent implemented the task';
  assert.deepEqual(held.reviewers, []);
  assert.deepEqual(held.reasons, [reason]);
  const fallback = reviewersFor(job, { ...options, profile: { ...profile, fallback: 'lanes' } });
  assert.deepEqual(fallback.reviewers, reviewersFor(job, options).reviewers);
  assert.deepEqual(fallback.reasons, [reason]);
});

test('review package carries the original criteria, exact attempt, verdict, base and authority', (t) => {
  const s = setup(t);
  const task = reviewTaskFor(s.job, { agent: 'muse', model: 'review-one' });
  assert.equal(task.taskType, 'review');
  assert.deepEqual(task.capabilities, ['review']);
  assert.deepEqual(task.dependsOn, [s.job.taskId]);
  assert.equal(task.base, s.job.steps.dispatch.branch);
  assert.match(task.reviewOf.reportPath, /^tasks\/reviews\/T27-muse-review-2026-11-28-[a-f0-9]+\.md$/);
  const verdictPath = verdictPathFor(task.reviewOf.reportPath);
  assert.deepEqual(task.files, [verdictPath]);
  assert.equal(task.deliverable, verdictPath);
  assert.deepEqual(task.authorization, { by: 'hermes (review gate)', dispatch: true });
  assert.equal(task.channel, 'local');
  assert.deepEqual(task.acceptance, s.job.task.acceptance);
  assert.match(task.objective, /Implement example/);
  assert.equal(normalizeTaskPackage(task).task.reviewOf.assessmentId, s.job.id);
});

test('review of a continued run covers both attempts from the original merge-base', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-review-continuation-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'project');
  const firstWorktree = path.join(dir, 'first');
  const secondWorktree = path.join(dir, 'second');
  const git = (cwd, ...args) => childProcess.execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim();
  const commit = (cwd, file) => {
    fs.writeFileSync(path.join(cwd, file), `${file}\n`);
    git(cwd, 'add', file);
    git(cwd, 'commit', '-qm', file);
    return git(cwd, 'rev-parse', 'HEAD');
  };
  fs.mkdirSync(root);
  git(root, 'init', '-q', '-b', 'main');
  git(root, 'config', 'user.name', 'Test Worker');
  git(root, 'config', 'user.email', 'worker@example.test');
  const originalBase = commit(root, 'base.txt');
  const failedBranch = 'agent/codex/example';
  git(root, 'worktree', 'add', '-q', '-b', failedBranch, firstWorktree, 'main');
  commit(firstWorktree, 'first.txt');
  commit(root, 'unrelated.txt');

  const { task } = normalizeTaskPackage({ id: 'example', projectRoot: root, base: 'main', continueFrom: failedBranch });
  const dispatch = await defaultDispatch({ task, lane: { agent: 'codex' }, job: { id: 'retry', run: 2 },
    scope: null,
    exec: async (_command, args) => {
      const branch = args[args.indexOf('--branch') + 1];
      const base = args[args.indexOf('--base') + 1];
      git(root, 'worktree', 'add', '-q', '-b', branch, secondWorktree, base);
      return {};
    } });
  assert.equal(dispatch.ok, true, dispatch.detail);
  const head = commit(secondWorktree, 'second.txt');

  const review = await reviewedRefsFor({ task, steps: { dispatch } });
  assert.deepEqual(review, { base: originalBase, head });
  assert.deepEqual(git(root, 'diff', '--name-only', review.base, review.head).split('\n'), ['first.txt', 'second.txt']);
});

test('review instructions ask for a verdict with optional prose', (t) => {
  const s = setup(t);
  const task = reviewTaskFor(s.job, { agent: 'muse', model: 'review-one' });
  assert.ok(task.briefText.includes(task.deliverable));
  assert.match(task.briefText, /docs\/review-verdict\.md/);
  assert.match(task.briefText, /details.*notes/);
  assert.doesNotMatch(task.briefText, /Markdown|heading|^### /im);
  assert.ok(!task.briefText.includes(task.reviewOf.reportPath));
});

test('renderReviewReport renders the review snapshot and each section', () => {
  const data = verdict({
    verdict: 'reject',
    findings: [
      { ...finding(), details: 'First detail.\nSecond detail.' },
      { ...finding('note', 'N1'), line: null, summary: 'Follow-up' }
    ],
    checks: ['inspected diff', 'npm test passed'],
    unverified: ['live dispatch'],
    notes: 'Follow up with the operator.'
  });
  assert.equal(renderReviewReport(data), `# Review of T27

- Reviewer: dsh/review-two
- Base: aaaaaaa
- Head: bbbbbbb

Verdict: reject

## Findings

### B1 — Wrong result (blocking)

src/example.mjs:1

First detail.
Second detail.

### N1 — Follow-up (note)

src/example.mjs

## Checks

- inspected diff
- npm test passed

## Unverified

- live dispatch

## Notes

Follow up with the operator.
`);
});

test('renderReviewReport handles a verdict without findings or optional prose', () => {
  assert.match(renderReviewReport(verdict()), /## Findings\n\nNo findings\.\n\n## Checks[\s\S]+## Unverified[\s\S]+## Notes/);
});

for (const [policy, impact, capabilities, expected, finalState] of [
  ['disabled', 'routine', ['core'], 0, 'verifying'],
  ['disabled', 'high', ['core'], 2, 'accepted'],
  ['advisory', 'routine', ['core'], 1, 'verifying'],
  ['advisory', 'high', ['core'], 2, 'accepted'],
  ['automatic', 'routine', ['core'], 0, 'verifying'],
  ['automatic', 'high', ['core'], 2, 'accepted'],
  ['automatic', 'routine', ['security'], 2, 'accepted'],
  ['mandatory', 'routine', ['core'], 1, 'accepted']
]) test(`${policy}, ${impact}, ${capabilities}: dispatch ${expected} reviewer(s) once`, async (t) => {
  const s = setup(t, { policy, impact, capabilities });
  await s.assessor.tick();
  await s.assessor.tick();
  await createTestAssessor(s.options).tick();
  assert.equal(s.dispatches.length, expected);
  assert.equal(s.reviews().length, expected);
  assert.equal(s.store.get(s.job.id).state, 'verifying');
  assert.ok(s.dispatches.every((d) => d.lane.agent !== 'codex'));
  for (const review of s.reviews()) s.finish(review);
  await s.assessor.tick();
  assert.equal(s.store.get(s.job.id).state, finalState);
});

test('high-impact advisory review waits for both reviewers and accepts on clean verdicts', async (t) => {
  const s = setup(t, { policy: 'advisory', impact: 'high' });
  await s.assessor.tick();
  assert.equal(s.reviews().length, 2);
  s.finish(s.reviews()[0]);
  await s.assessor.tick();
  assert.equal(s.store.get(s.job.id).state, 'verifying');
  s.finish(s.reviews()[1]);
  await s.assessor.tick();
  const accepted = s.store.get(s.job.id);
  assert.equal(accepted.state, 'accepted');
  assert.equal(accepted.acceptedBy, 'hermes (review gate)');
  assert.equal(accepted.reviewRef, `review:${s.reviews()[0].id}`);
  await s.assessor.tick();
  assert.equal(s.dispatches.length, 2, 'review jobs never recursively spawn reviews');
});

for (const [name, data, report, reason] of [
  ['reject', verdict({ verdict: 'reject', findings: [finding()] }), '## Blocking\n### B1 — Wrong result', /B1.*Wrong result/],
  ['copied clean JSON contradicts report', verdict(), '## Should-fix\n### S1 — Wrong result', /S1|inconsisten/i],
  ['missing verdict', null, '# Review\nNo findings.', /missing|ENOENT|read/i],
  ['missing report finding', verdict({ findings: [finding('note', 'N1')] }), '# Review\nNo findings.', /N1|inconsisten/i],
  ['invalid schema', { verdict: 'accept' }, '# Review\nNo findings.', /invalid|base|findings/i]
]) test(`${name} returns to the orchestrator`, async (t) => {
  const s = setup(t);
  await s.assessor.tick();
  s.finish(s.reviews()[0], data, report);
  await s.assessor.tick();
  const job = s.store.get(s.job.id);
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.match(job.summary, reason);
  assert.equal(job.reviewRef, undefined);
});

test('routine advisory review records rejection without blocking the implementation', async (t) => {
  const s = setup(t, { policy: 'advisory' });
  await s.assessor.tick();
  assert.equal(s.reviews().length, 1);
  s.finish(s.reviews()[0], verdict({ verdict: 'reject', findings: [finding()] }), '## Blocking\n### B1 — Wrong result');
  await s.assessor.tick();
  const job = s.store.get(s.job.id);
  assert.equal(job.state, 'verifying');
  assert.equal(job.steps.reviewGate.verdicts[0].verdict.verdict, 'reject');
});

test('a failed intake reports the error and the tick still creates review jobs', async (t) => {
  const s = setup(t);
  const assessor = createTestAssessor({ ...s.options, planIntake: true,
    planStore: { list() { throw new Error('plan store unavailable'); } }
  });
  const result = await assessor.tick({ maxRuns: 0 });
  assert.equal(result.planIntake.error, 'plan store unavailable');
  assert.equal(s.reviews().length, 1);
  assert.deepEqual(result.triggered, [{ id: s.reviews()[0].id, reason: 'review gate' }]);
});

test('redispatching an implementation clears the plan review recovery flags', () => {
  const taskId = 'T27';
  const reviewId = 'review:T27';
  const authorized = authorizePlan({ state: 'ready', tasks: [{ id: taskId }] }, { at: NOW });
  const implementation = markDispatched(authorized.plan, { taskId, reviewerPolicy: 'mandatory', at: NOW });
  const review = markDispatched(implementation.plan, { taskId: reviewId, at: NOW });
  const failed = recordFailure(review.plan, { taskId: reviewId, stopped: true, summary: 'review failed', at: NOW });
  const recovery = authorizeRecovery(failed.plan, { taskId: reviewId, decision: 'retry', at: NOW });
  assert.ok(recovery.task.failure);
  assert.equal(recovery.task.revalidationRequired, true);
  assert.equal(recovery.task.previousState, 'awaiting-orchestrator');

  const implementationFailed = recordFailure(recovery.plan, { taskId, stopped: true, at: NOW });
  const retry = authorizeRecovery(implementationFailed.plan, { taskId, decision: 'retry', at: NOW });
  const redispatched = markDispatched(retry.plan, { taskId, reviewerPolicy: 'mandatory', at: NOW });
  const reset = redispatched.plan.tasks.find(({ id }) => id === reviewId);
  assert.equal(reset.state, 'queued');
  assert.equal(reset.failure, null);
  assert.equal(reset.revalidationRequired, false);
  assert.equal(reset.previousState, null);
});

test('a stale successful reviewer-gate attempt is superseded and the tick queues a fresh review', async (t) => {
  const s = setup(t);
  const { planStore } = s.options;
  const taskId = s.job.taskId;
  const reviewId = `review:${taskId}`;
  const authorized = authorizePlan({ id: 'review-plan', project: 'project', projectRoot: s.root,
    state: 'ready', tasks: [s.job.task]
  }, { at: NOW });
  let plan = markDispatched(authorized.plan, { taskId, attemptId: s.job.id, reviewerPolicy: 'mandatory', at: NOW }).plan;
  plan = markVerifying(plan, { taskId, at: NOW }).plan;
  const reviewTask = plan.tasks.find(({ id }) => id === reviewId);
  const { job: oldReview } = s.assessor.submit({ ...reviewTask, project: plan.project, projectRoot: s.root,
    planId: plan.id, planRevision: plan.revision, planTaskId: reviewId, authorization: s.job.task.authorization
  });
  const branch = 'agent/dsh/old-review';
  s.store.put({ ...oldReview, state: 'dispatched', steps: { dispatch: { branch, agent: 'dsh' } } });
  plan = markDispatched(plan, { taskId: reviewId, attemptId: oldReview.id, at: NOW }).plan;

  plan = recordFailure(plan, { taskId, stopped: true, at: NOW }).plan;
  plan = authorizeRecovery(plan, { taskId, decision: 'retry', at: NOW }).plan;
  s.store.put({ ...s.job, state: 'superseded' });
  const replacement = s.store.put({ ...s.job, id: `${s.job.id}-retry`, run: s.job.run + 1,
    task: { ...s.job.task, planId: plan.id, planRevision: plan.revision, planTaskId: taskId }
  });
  plan = markDispatched(plan, { taskId, attemptId: replacement.id, reviewerPolicy: 'mandatory', at: NOW }).plan;
  planStore.put(markVerifying(plan, { taskId, at: NOW }).plan);
  s.implementation.head = 'ccccccc';

  const assessor = createTestAssessor({ ...s.options, planIntake: true,
    readRunStatus: async (_, candidate) => candidate === branch ? { state: 'done', exit: 0, commits: 1 } : null
  });
  const result = await assessor.tick({ maxRuns: 0 });

  assert.equal(s.store.get(oldReview.id).state, 'superseded');
  assert.deepEqual(s.events.filter(({ type, data }) => type === 'supervision.report' && data.assessmentId === oldReview.id)
    .map(({ status, severity }) => ({ status, severity })), [{ status: 'superseded', severity: 'info' }]);
  assert.equal(planStore.get(plan.id).tasks.find(({ id }) => id === reviewId).state, 'queued');
  const freshReview = s.reviews().find(({ task }) => task.reviewOf?.assessmentId === replacement.id);
  assert.equal(freshReview?.state, 'queued');
  assert.equal(freshReview.task.reviewOf.head, 'ccccccc');
  assert.deepEqual(result.triggered, [{ id: freshReview.id, reason: 'review gate' }]);
});

test('review worker failure returns implementation to the orchestrator without automatic recovery', async (t) => {
  const s = setup(t);
  await s.assessor.tick();
  const review = s.reviews()[0];
  fs.writeFileSync(path.join(s.worktrees.get(review.steps.dispatch.branch), '.agent-status'), 'state=failed exit=1 commits=0');
  await s.assessor.tick();
  assert.equal(s.store.get(s.job.id).state, 'awaiting-orchestrator');
  assert.match(s.store.get(s.job.id).summary, /review.*fail/i);
  assert.equal(s.dispatches.length, 1);
});

test('consistency compares report ids and severities in both directions', () => {
  const data = verdict({ findings: [finding('should-fix', 'S1')] });
  assert.equal(consistent('## Should-fix findings\n### S1 — Wrong result', data), true);
  assert.equal(consistent('### S1 — Wrong result (blocking)', data), false);
  assert.equal(consistent('## Notes\n- **N1 — A note**', verdict({ findings: [finding('note', 'N1')] })), true);
  assert.equal(consistent('### S1 — Wrong result (should-fix)', verdict()), false);
  assert.equal(consistent('No findings', data), false);
  assert.equal(consistent('## Findings\n### Wrong result (blocking)', verdict()), false);
  assert.equal(consistent('## Findings\n### Wrong result', verdict()), false);
  assert.equal(consistent('### Wrong result (blocking)', verdict()), false);
  assert.equal(consistent('# Findings\nS1 — Wrong result (should-fix)', verdict()), false);
  assert.equal(consistent('# T27 review\nNo findings.', verdict()), true);
  assert.equal(consistent('### F1 — A blocking issue was fixed (note)', verdict({ findings: [finding('note', 'F1')] })), true);
  assert.equal(consistent('### f1 — Wrong result (blocking)', verdict()), false);
});

test('the GW4 opencode report agrees with its verdict', () => {
  const markdown = `# Independent review — a2a-gateway-service (GW4)

Reviewer: opencode/opencode-go/glm-5.3-flash · 2026-12-03
Diff: \`e9e724abd85c1b543360762831e70f098741c157..b7bfeea4ee980f512330dc4936edae01e9c7e431\`

## Summary

GW4 runs the merged gateway as its own process (\`bin/a2a-gateway.mjs serve\`), behind the GW2
switch \`A2M_A2A_GATEWAY\`, with a caller CLI (\`callers add/remove/list\`), one audit line per
request, a per-caller open-proposal cap (20, HTTP 429, nothing written), and an
\`install-service --a2a\` systemd user unit (\`agent2mind-a2a.service\`, \`Restart=on-failure\`).
The diff touches exactly the allowed files; \`src/a2a-auth.mjs\` is untouched.

The implementation matches the brief and the contract (\`docs/a2a-gateway.md\` §1, §2, §7, §9).
All eight acceptance criteria are covered by tests. \`npm test\` is green (1864 pass, 0 fail).

## Findings

There are no blocking findings.

### S1 — The open-proposal cap counts proposals closed as failed, and they present as SUBMITTED (should-fix)

\`src/a2a-gateway.mjs:435\` counts \`proposal.state === 'proposed'\` toward the cap. The GW3 command
\`hermes proposal <id> --close-failed\` (\`src/a2a-approval.mjs:181\`) sets only
\`{ reason, closed: 'failed' }\` and leaves \`state: 'proposed'\`, so dead proposals keep occupying
cap slots forever. A probe against \`createGateway\` confirmed: 20 proposals closed as failed →
the 21st new SendMessage returns HTTP 429.

Recovery exists but is blind: pre-existing \`statusFor\` ordering (\`case 'proposed'\` returns
SUBMITTED before the \`closed === 'failed'\` FAILED branch) makes closed-failed tasks read as
\`TASK_STATE_SUBMITTED\`, and \`CancelTask\` still accepts them (they are not terminal in the view),
so a capped caller must cancel SUBMITTED-looking dead tasks one by one to free slots. The
behavior is recoverable, not a lockout, and the SUBMITTED display mismatch plus approve's
willingness to accept a closed-failed proposal are pre-existing GW3 behavior outside this diff.
Suggested fix within GW4 scope: the cap predicate also requires \`!proposal.closed\` (or
close-failed moves the proposal out of \`proposed\`). Follow the repo rule of one regression test.

### N1 — serve's server error handler never stops the server (note)

\`bin/a2a-gateway.mjs:46\` sets \`process.exitCode = 1\` on a server \`error\` event but does not
close the server. Verified the only realistic case end to end: EADDRINUSE leaves no open
listener, the loop drains, and the process exits 1 with a clear message, so systemd
\`Restart=on-failure\` recovers. A later SIGTERM would \`process.exit(0)\` and mask the exitCode;
harmless in practice. No change required.

## Checks performed

- \`node --check bin/a2a-gateway.mjs src/a2a-gateway.mjs src/install-service.mjs\` → all pass.
- \`node --test test/a2a-gateway-service.test.mjs test/a2a-gateway.test.mjs test/install-service.test.mjs\`
  → 53 pass, 0 fail.
- \`npm test\` → 1864 pass, 0 fail (includes the full suite after the \`parseServiceArgs\`
  port-default refactor).
- \`parseServiceArgs\` regression probe: dashboard default stays 7317/\`agent2mind\`, custom port
  name unchanged, \`--a2a\` defaults 7318/\`agent2mind-a2a\`, \`--a2a --name\` and bad port rejected.
- Live probe of the bin: EADDRINUSE → exit 1; switch-off → exit 0 (test), non-loopback with no
  callers → exit 2, no listener (test); SIGTERM → exit 0 and no listener (test).
- Diff review of the audit path: one \`audit(entry)\` call in a \`finally\`, outcome from HTTP
  status for empty responses, \`ok\`/JSON-RPC code otherwise; createAuditLog whitelists exactly
  \`{ at, caller, method, tenant, taskId, outcome }\`, sanitizes to 120 printable chars — no
  request text or headers reach the audit file.
- Diff review of the cap: dedupe receipts and \`message.taskId\` note paths return before the
  cap check; the cap check, taskId generation and save all run inside one
  \`withProposalJournalLock\` acquisition (cross-process file lock), so the count and write are
  atomic; refusal happens before \`store.receive\`, so no receipt or proposal line — the test
  asserts journals byte-identical and no extra proposal event.
- Verified the cap is per caller across tenants (test sends 19 to beta + 1 to alpha, refusal
  for alpha; second caller unaffected; cancel frees a slot).
- Verified the audit entry for a denied request records caller \`-\` and the requested tenant/
  task id; a throwing audit leaves every response unchanged (unit test asserts statuses and
  bodies while collecting entries).
- Verified README §7 approval commands match \`docs/a2a-gateway.md\` §7 verbatim, the README
  loopback/remote/same-user notes match the code, and the PORT example moved to 7319 to avoid
  the gateway's 7318 default.
- Verified \`install-service --a2a\`: fixed name, \`A2M_A2A_*\` env, no \`EnvironmentFile\`/token for
  the gateway (caller tokens replace the dashboard token; the bin still refuses a non-loopback
  bind with zero enabled callers — defense in depth), \`Restart=on-failure\`, non-Linux →
  unsupported, \`uninstall-service --a2a\` disables and removes the unit, dry run writes nothing
  (\`readdirSync(home)\` empty).
- Scope: changed files are exactly the brief's Files list; no edits to \`src/a2a-auth.mjs\`.

## Unverified areas

- Real systemd install/start on this machine (the brief forbids it); unit behavior beyond the
  plan text and dry run is unverified.
- \`createAuditLog\` behavior under concurrent writers from two gateway processes (append-only
  JSONL; not exercised here).
- macOS LaunchAgent path for \`--a2a\` (covered only as an unsupported-kind plan).
- Long-running behavior of the limiter and audit file growth (design-level, pre-existing GW2).
`;
  const data = {
    "verdict": "accept",
    "reviewer": "opencode/opencode-go/glm-5.3-flash",
    "task": "a2a-gateway-service",
    "base": "e9e724abd85c1b543360762831e70f098741c157",
    "head": "b7bfeea4ee980f512330dc4936edae01e9c7e431",
    "findings": [
      {
        "id": "S1",
        "severity": "should-fix",
        "file": "src/a2a-gateway.mjs",
        "line": 435,
        "summary": "The open-proposal cap counts proposals closed as failed (state stays 'proposed'), so dead proposals occupy cap slots and present as TASK_STATE_SUBMITTED; recoverable only by blindly canceling them."
      },
      {
        "id": "N1",
        "severity": "note",
        "file": "bin/a2a-gateway.mjs",
        "line": 46,
        "summary": "The serve error handler sets exitCode 1 but never closes the server; verified EADDRINUSE still drains and exits 1 so Restart=on-failure recovers, and a later SIGTERM would exit 0."
      }
    ],
    "checks": [
      "node --check bin/a2a-gateway.mjs && node --check src/a2a-gateway.mjs && node --check src/install-service.mjs -> passed",
      "node --test test/a2a-gateway-service.test.mjs test/a2a-gateway.test.mjs test/install-service.test.mjs -> 53 pass, 0 fail",
      "npm test -> 1864 pass, 0 fail",
      "parseServiceArgs regression probe: dashboard default 7317/agent2mind unchanged; --a2a defaults 7318/agent2mind-a2a; --a2a --name and invalid port rejected",
      "live bin probe: EADDRINUSE -> exit 1 with message; switch-off -> exit 0 and no listener (test); non-loopback with no callers -> exit 2 and no listener (test); SIGTERM -> exit 0 (test)",
      "diff review: audit called once per request in finally with exactly {at, caller, method, tenant, taskId, outcome}, no request text or headers; throwing audit leaves responses unchanged (test)",
      "diff review: cap check, taskId generation and save inside one cross-process journal lock; refusal before store.receive, journals byte-identical and no extra event (test); cap per caller across tenants; cancel frees a slot (test)",
      "README approval commands match docs/a2a-gateway.md section 7 verbatim; loopback/remote/same-user notes match the code",
      "install-service --a2a: fixed name agent2mind-a2a, A2M_A2A_* env, no token file, Restart=on-failure, non-Linux unsupported, uninstall disables and removes, dry run writes nothing (tests)"
    ],
    "unverified": [
      "Real systemd install/start of the unit on this machine (forbidden by the brief); unit runtime behavior beyond plan text and dry run",
      "createAuditLog under concurrent writers from two gateway processes",
      "macOS LaunchAgent path for --a2a beyond the unsupported-kind plan",
      "Long-running audit file growth and limiter behavior (pre-existing GW2 design)"
    ]
  };
  assert.equal(consistent(markdown, data), true);
});

test('the notices-overlap report can summarize a clean review in its findings section', () => {
  const report = '../tasks/reviews/notices-overlap-codebuddy-review-2026-11-30-9b7dff60f6c9923f';
  const markdown = fs.readFileSync(new URL(report + '.md', import.meta.url), 'utf8');
  const data = JSON.parse(fs.readFileSync(new URL(report + '.verdict.json', import.meta.url), 'utf8'));
  assert.equal(consistent(markdown, data), true);
  assert.equal(consistent(markdown, { ...data, findings: [finding('note', 'N1')] }), false);
});

test('the dry-agent-until-cleared Muse review can summarize its empty findings', () => {
  const markdown = `## Findings

There are no findings. No blocking, should-fix, or note items: the diff implements exactly the deliverable against every acceptance criterion, the tests prove it, and the full suite is green.
`;
  assert.equal(consistent(markdown, verdict()), true);
});

test('prefixed no-findings declarations use the same trailing-prose rules', () => {
  for (const prefix of ['There are', 'There were']) {
    assert.equal(consistent(`## Findings\n${prefix} no findings. The suite is green.`, verdict()), true);
    for (const prose of [
      '. S1 is minor.',
      ', but one blocking issue.',
      '. Missing validation is blocking.',
      '. See input2.'
    ]) {
      const report = `## Findings\n${prefix} no findings${prose}`;
      assert.equal(consistent(report, verdict()), false, report);
    }
  }
});

test('qualified no-findings statements reject only findings of the named severity', () => {
  for (const [prefix, absent, present, id, otherId] of [
    ['There are', 'blocking', 'should-fix', 'B1', 'S1'],
    ['There were', 'should-fix', 'note', 'S1', 'N1'],
    ['There are', 'note', 'blocking', 'N1', 'B1']
  ]) {
    const statement = `## Findings\n${prefix} no ${absent} findings.`;
    assert.equal(consistent(`${statement}\n### ${otherId} — Wrong result (${present})`,
      verdict({ findings: [finding(present, otherId)] })), true, statement);
    assert.equal(consistent(`${statement}\n### ${id} — Wrong result (${absent})`,
      verdict({ findings: [finding(absent, id)] })), false, statement);
  }
});

test('accepts the Findings section from a2a-brief-text-fix-opencode-review-2026-12-04-18cb9183e3319cb6', () => {
  const markdown = `## Findings

No blocking or should-fix findings.

### N1 — Acceptance id range "tests 38-43" not resolvable to file-local ids (note)

test/a2a-gateway-e2e.test.mjs — the file has 8 top-level tests (5 modified by this diff); the stated 38-43 range appears to be the parent plan's suite numbering. Verified the substantive criterion instead (all tests pass, no assertions or tests deleted).

`;
  assert.equal(consistent(markdown, verdict({ findings: [finding('note', 'N1')] })), true);
});

test('accepts the Findings section from provider-env-skipped-bindings-fix2-codebuddy-review-2026-12-02-0cb21821aa12077f', () => {
  const markdown = `## Findings

No blocking or should-fix findings. One note:

### N1 — Plan-level assertions exercise unknown-kind, not probe-failed (note)

\`test/provider-apply.test.mjs:573-582\` builds the plan by spelling the secret as the provider *kind*,
so the plan-level guard exercises the \`unknown-kind\` category with the real probe. The enclosing
test is titled "a probe credential failure reports probe-failed …" and its injected \`probeEnv\`
portion (\`:555-563\`) does exercise \`probe-failed\`, but it never asserts a plan-level warning for that
category. No test asserts a \`buildPlan\` warning for a genuine \`probe-failed\` skip; that category's
warning is only covered as a synthetic string in \`test/provider-apply.test.mjs:617-623\`. This does
not weaken the requested secret-leak guard — the pre-fix regression was specifically the
\`unknown-kind\` message leak, and it is caught — but the title overstates the plan-level coverage.

`;
  assert.equal(consistent(markdown, verdict({ findings: [finding('note', 'N1')] })), true);
});

test('accepts the Findings section from a2a-brief-text-review-a-2026-12-04', () => {
  const markdown = `## Findings

No \`blocking\` or \`should-fix\` findings. Minor observations:

### N1 — \`cleanText\` runs \`redactSecrets\` before \`redactToken\` (note)

In \`src/runtimes/a2a.mjs\` (line 108, pre-existing from R2 and now called by \`reviewArtifacts\` at line 211), \`cleanText\` executes \`redactToken(redactSecrets(String(value ?? '')), token)\`. If the bearer \`token\` itself matches a \`redactSecrets\` pattern (such as \`sk-...\` or \`TOKEN=...\`), \`redactSecrets\` rewrites it first (preserving its last 4 characters), so \`redactToken\` no longer matches the full token string. Running \`redactToken\` before \`redactSecrets\` would replace the entire bearer token with \`…redacted…\`.

### N2 — \`briefLimit\` checks \`brief.text\` prior to prepending the \`# Task\` heading (note)

In \`src/runtimes/a2a.mjs\` (lines 168 and 352), \`loadBrief\` checks \`Buffer.byteLength(text) > 256 * 1024\` before \`dispatch\` prepends \`# Task \${task.id ?? ''}: \${task.objective ?? ''}\\n\\n\`. A brief right at 256 KiB will send slightly over 256 KiB on the wire once the heading is added, and omitting \`task.objective\` produces a trailing \`: \` on the heading line (as seen in \`test/a2a-gateway-e2e.test.mjs:130\`).

### N3 — Missing \`task.projectRoot\` on review tasks falls through to \`a2a_diff_failed\` (note)

In \`src/runtimes/a2a.mjs\` (lines 347 and 180-185), the upfront \`a2a_review_incomplete\` guard validates \`reviewOf.base\`, \`reviewOf.head\`, and \`reviewOf.reportPath\` (matching the R2b brief), while \`task.projectRoot\` is not checked until \`reviewMessage\` invokes \`exec('git', ['-C', task.projectRoot, ...])\`, which catches the resulting error and returns \`a2a_diff_failed\` (still before any network request). Additionally, \`loadBrief\` (\`!text\` at line 167) treats \`""\` as empty while allowing whitespace-only strings.

`;
  assert.equal(consistent(markdown, verdict({ findings: [finding('note', 'N1'), finding('note', 'N2'), finding('note', 'N3')] })), true);
});

test('accepts the Findings section from t25b-run-templates-fix-kimi-review-2026-11-29', () => {
  const markdown = `## Findings

No blocking, should-fix, or note findings. The changes stay within the two briefs' file scopes, are surgical, and include focused regression coverage consistent with AGENTS.md rule 10.

`;
  assert.equal(consistent(markdown, verdict()), true);
});

test('a severity list contradicts a structured finding of a listed severity', () => {
  const markdown = '## Findings\nNo blocking or should-fix findings.\n### S1 — x (should-fix)';
  assert.equal(consistent(markdown, verdict({ findings: [finding('should-fix', 'S1')] })), false);
});

test('a severity list contradicts a JSON finding even with no report entry', () => {
  const markdown = '## Findings\nNo blocking or should-fix findings.';
  assert.equal(consistent(markdown, verdict({ findings: [finding()] })), false);
});

test('a severity list naming all three severities contradicts a note entry', () => {
  const markdown = '## Findings\nNo blocking, should-fix, or note findings.\n### N1 — x (note)';
  assert.equal(consistent(markdown, verdict({ findings: [finding('note', 'N1')] })), false);
});

test('joined absence declarations allow a finding of an unlisted severity', () => {
  const markdown = '## Findings\nNo blocking findings and no should-fix findings.\n### N1 — x (note)';
  assert.equal(consistent(markdown, verdict({ findings: [finding('note', 'N1')] })), true);
});

test('a bold severity list allows an unlisted should-fix finding', () => {
  const markdown = '## Findings\nNo **blocking** and **note** findings.\n### S1 — x (should-fix)';
  assert.equal(consistent(markdown, verdict({ findings: [finding('should-fix', 'S1')] })), true);
});

test('trailing prose after a severity list still rejects a listed note or a finding ID', () => {
  assert.equal(consistent('## Findings\nNo blocking or note findings. One note:', verdict()), false);
  assert.equal(consistent('## Findings\nNo blocking or should-fix findings. See N1.', verdict()), false);
  assert.equal(consistent('## Findings\nNo blocking or should-fix findings. Blocking issue:', verdict()), false);
});

test('accepts the RD2 findings count summary before its note', () => {
  const markdown = '## Findings\n\nOne note, no blocking or should-fix findings:\n\n'
    + '### N1 — tail class also consumes hyphen/dot-joined non-secret text … (note)\n';
  assert.equal(consistent(markdown, verdict({ findings: [finding('note', 'N1')] })), true);
});

test('accepts a spelled-out count of two notes', () => {
  const markdown = '## Findings\nTwo notes, no blocking or should-fix findings.\n### N1 — x (note)\n### N2 — y (note)';
  assert.equal(consistent(markdown, verdict({ findings: [finding('note', 'N1'), finding('note', 'N2')] })), true);
});

test('rejects a count summary that disagrees with the verdict count', () => {
  const markdown = '## Findings\nTwo notes, no blocking or should-fix findings.\n### N1 — x (note)';
  assert.equal(consistent(markdown, verdict({ findings: [finding('note', 'N1')] })), false);
});

test('a count summary rejects findings of the severities it declares absent', () => {
  const markdown = '## Findings\nOne note, no blocking or should-fix findings:\n### S1 — x (should-fix)\n### N1 — y (note)';
  assert.equal(consistent(markdown, verdict({ findings: [finding('should-fix', 'S1'), finding('note', 'N1')] })), false);
});

test('rejects a count summary that also declares the counted severity absent', () => {
  const markdown = '## Findings\nOne note, no note or blocking findings.\n### N1 — x (note)';
  assert.equal(consistent(markdown, verdict({ findings: [finding('note', 'N1')] })), false);
  assert.equal(consistent('## Findings\n0 notes, no note or blocking findings.', verdict()), false);
});

test('rejects a finding ID hidden after the count summary terminator', () => {
  const markdown = '## Findings\nOne note, no blocking or should-fix findings: B1 is fine\n### N1 — x (note)';
  assert.equal(consistent(markdown, verdict({ findings: [finding('note', 'N1')] })), false);
});

test('accepts a digit count of should-fix findings', () => {
  const entries = '\n### S1 — x (should-fix)\n### S2 — y (should-fix)\n### S3 — z (should-fix)';
  const data = verdict({ findings: [finding('should-fix', 'S1'), finding('should-fix', 'S2'), finding('should-fix', 'S3')] });
  assert.equal(consistent(`## Findings\n3 should-fix, no blocking findings.${entries}`, data), true);
  assert.equal(consistent(`## Findings\nTHREE SHOULD FIX, no blocking findings${entries}`, data), true);
});

for (const statement of ['No note findings.', 'No findings.', 'None.', 'There are no findings.']) {
  test(`a count summary rejects ${statement} after declaring one note`, () => {
    const markdown = `## Findings\nOne note, no blocking findings. ${statement}\n### N1 — x (note)`;
    assert.equal(consistent(markdown, verdict({ findings: [finding('note', 'N1')] })), false);
  });
}

test('a trailing absence sentence contradicts an uncounted finding in the verdict', () => {
  const markdown = '## Findings\nOne note, no blocking findings. No should-fix findings.\n### S1 — x (should-fix)\n### N1 — y (note)';
  assert.equal(consistent(markdown, verdict({ findings: [finding('should-fix', 'S1'), finding('note', 'N1')] })), false);
});

test('a trailing absence sentence allows a finding of the counted severity', () => {
  const markdown = '## Findings\nOne note, no blocking findings. No should-fix findings.\n### N1 — x (note)';
  assert.equal(consistent(markdown, verdict({ findings: [finding('note', 'N1')] })), true);
});

test('an unqualified trailing absence contradicts even a count of zero', () => {
  assert.equal(consistent('## Findings\n0 notes, no blocking findings. None.', verdict()), false);
});

test('a count summary still rejects a finding ID after a trailing absence sentence', () => {
  const markdown = '## Findings\nOne note, no blocking findings. No should-fix findings. See S1.\n### N1 — x (note)';
  assert.equal(consistent(markdown, verdict({ findings: [finding('note', 'N1')] })), false);
});

test('accepts the Findings section from review-consistency-severity-list-r2-opencode-review-2026-12-04-8b45f65e9d02a0cd', () => {
  const markdown = `## Findings

### N1 — Split-line "One note:" after a qualified declaration is rejected while the same sentence on the declaration line is accepted (note)

\`No blocking or should-fix findings. One note:\` on one line passes, but the identical content split across two
lines ("No blocking or should-fix findings." / "One note:") returns false, because \`allowNote\` in the
section-body check (src/review-gate.mjs:130) is gated on the *current line's* \`absenceDeclared\`, which is false
for a following prose line. This is a fail-closed asymmetry, not a false accept — verified
\`consistent('## Findings\\nNo blocking or should-fix findings.\\nOne note:\\n### N1 — x (note)')\` is false while the
single-line form is true. Conservative in the safe direction; worth unifying if a future corpus report uses the
split form.

### N2 — Severity-list grammar stays narrow: chained and alternate-noun declarations fail closed (note)

\`No blocking or should-fix issues.\`, \`No blocking, should-fix findings.\` (no final or/and),
\`No blocking findings, no should-fix findings, and no note findings.\`, and
\`No blocking or should-fix findings and no note findings.\` all return false (probed). All of these also failed
under the base grammar, so this is unchanged strictness rather than a regression, and every miss rejects rather
than accepts. The corpus shows no report currently uses these forms.

`;
  assert.equal(consistent(markdown, verdict({ findings: [finding('note', 'N1'), finding('note', 'N2')] })), true);
});

test('an absence phrase inside a finding body does not declare absence or constrain later detail', () => {
  const quoted = '## Findings\n### N1 — x (note)\n`No blocking or should-fix findings. One note:`\nAnother note about S1.';
  assert.equal(consistent(quoted, verdict({ findings: [finding('note', 'N1')] })), true);
  assert.equal(consistent('## Findings\n### B1 — x (blocking)\nNo blocking findings.',
    verdict({ findings: [finding('blocking', 'B1')] })), true);
  assert.equal(consistent('## Findings\n### N1 — x (note)\nNo findings.\n### N2 — y (note)',
    verdict({ findings: [finding('note', 'N1'), finding('note', 'N2')] })), true);
});

test('two-sentence absence lines on one line record every severity', () => {
  assert.equal(consistent('## Findings\nNo blocking findings. No should-fix findings.\n### S1 — x (should-fix)',
    verdict({ findings: [finding('should-fix', 'S1')] })), false);
  assert.equal(consistent('## Findings\nNo blocking findings. No should-fix findings.',
    verdict({ findings: [finding('should-fix', 'S1')] })), false);
  assert.equal(consistent('## Findings\nNo blocking findings. No should-fix findings.\n### N1 — x (note)',
    verdict({ findings: [finding('note', 'N1')] })), true);
  assert.equal(consistent('## Findings\nNo blocking findings. No should-fix findings. One note:\n### N1 — x (note)',
    verdict({ findings: [finding('note', 'N1')] })), true);
  assert.equal(consistent('## Findings\nNo blocking findings. No should-fix findings. No note findings.\n### N1 — x (note)',
    verdict({ findings: [finding('note', 'N1')] })), false);
  assert.equal(consistent('## Findings\nNo blocking findings. No findings.\n### N1 — x (note)',
    verdict({ findings: [finding('note', 'N1')] })), false);
});

test('a semicolon ends a qualified absence sentence', () => {
  const markdown = '## Findings\n\nNo blocking findings. No should-fix findings;\n\n### S1 — Wrong result (should-fix)';
  assert.equal(consistent(markdown, verdict({ findings: [finding('should-fix', 'S1')] })), false);
});

test('a semicolon-separated absence pair permits a note finding', () => {
  const markdown = '## Findings\n\nNo blocking findings; no should-fix findings.\n\n### N1 — A note (note)';
  assert.equal(consistent(markdown, verdict({ findings: [finding('note', 'N1')] })), true);
});

test('a semicolon-terminated no-findings declaration matches an empty verdict', () => {
  assert.equal(consistent('No findings;', verdict()), true);
  assert.equal(consistent('## Findings\n\nNo findings;', verdict()), true);
});

test('unqualified no-findings declarations still contradict a finding heading', () => {
  const data = verdict({ findings: [finding('note', 'N1')] });
  for (const statement of ['No findings.', 'There are no findings.', 'None.']) {
    assert.equal(consistent(`## Findings\n${statement}\n### N1 — Wrong result (note)`, data), false, statement);
  }
});

test('a qualified no-findings statement permits clean prose before the next heading', () => {
  const statement = '## Findings\nThere are no blocking findings.';
  assert.equal(consistent(`${statement}\nAll checks passed.`, verdict()), true);
  for (const line of [
    'One should-fix in auth.',
    'See S1 for details.',
    '> All checks passed.',
    '### S1 — Wrong result (should-fix)'
  ]) {
    assert.equal(consistent(`${statement}\n${line}`, verdict()), false, line);
  }
});

test('a no-findings declaration permits only prose until the section ends', () => {
  const clean = '## Findings\nNo findings.\nThe implementation meets the criteria.';
  assert.equal(consistent(clean + '\n## Checks\n- B1 regression covered', verdict()), true);
  assert.equal(consistent('## Findings\nThe implementation meets the criteria.', verdict()), false);
  for (const content of [
    'B1 — Wrong result',
    '- A bullet without an ID',
    '1. An ordered list item',
    '| ID | Severity | Summary |',
    '> A quoted block',
    '---',
    '### A nested heading',
    '```text\nB1 — Wrong result\n```'
  ]) {
    assert.equal(consistent(clean + '\n' + content, verdict()), false, content);
  }
  const note = verdict({ findings: [finding('note', 'N1')] });
  assert.equal(consistent(clean + '\n- N1 — A note', note), false);
  assert.equal(consistent(clean + '\n### N1 — A note', note), false);
});

test('a no-findings first sentence may continue with prose that has no finding id', () => {
  const accepted = '## Findings\n**No findings.** There are no blocking, should-fix, or note findings for this diff. The suite is green.';
  assert.equal(consistent(accepted, verdict()), true);
  assert.equal(consistent('## Findings\nNo findings. S1 was considered and rejected.', verdict()), false);
  assert.equal(consistent(accepted + '\n- item', verdict()), false);
  assert.equal(consistent(accepted, verdict({ findings: [finding()] })), false);
});

test('prose after a no-findings declaration cannot hide a finding', () => {
  const accepted = '## Findings\n**No findings.** There are no blocking, should-fix, or note findings for this diff. The suite is green.';
  assert.equal(consistent('## Findings\nNo findings. Clean prose.\nNone. See B1.', verdict()), false);
  assert.equal(consistent('## Findings\nNo findings.\nSee B1 for details.', verdict()), false);
  assert.equal(consistent('## Findings\nNo findings. Blocking: missing input validation.', verdict()), false);
  assert.equal(consistent('## Findings\nNo findings. (should-fix) x', verdict()), false);
  assert.equal(consistent(accepted, verdict()), true);
  assert.equal(consistent(accepted + '\nThe suite is green.', verdict()), true);
});

test('no-findings prose is judged by severity words and letter-digit tokens', () => {
  for (const report of [
    '## Findings\nNo findings. See B1, which is blocking.',
    '## Findings\nNo findings.\nSee B1; it matters.',
    '## Findings\nNo findings. Missing validation is blocking.',
    '## Findings\nNo findings. Blocking finding: missing validation.'
  ]) assert.equal(consistent(report, verdict()), false, report);
  const line = '## Findings\n**No findings.** There are no blocking, should-fix, or note findings for this diff. The suite is green.';
  assert.equal(consistent(line, verdict()), true);
  assert.equal(consistent(line + '\nAll checks passed.', verdict()), true);
});

test('hyphenated ids and same-level id headings contradict a no-findings declaration', () => {
  assert.equal(consistent('## Findings\nNone. See S-1.', verdict()), false);
  assert.equal(consistent('## Findings\nNo findings.\nSee B-1 and N-12.', verdict()), false);
  assert.equal(consistent('## Findings\nNo findings.\n## B1, missing check', verdict()), false);
});

test('readVerdicts reads exact worktree branch, handles missing files and never reads project-root artifacts', async (t) => {
  const s = setup(t);
  await s.assessor.tick();
  const [review] = s.reviews();
  s.finish(review, verdict({
    findings: [{ ...finding('note', 'N1'), details: 'B2 — example text in the finding details.' }],
    notes: 'Verdict-only review.'
  }));
  const [row] = await readVerdicts([review], { exec: s.options.exec });
  assert.equal(row.ok, true);
  assert.equal(row.reportMd, renderReviewReport(row.verdict));
  const [verdictPath] = review.task.files;
  const worktreeVerdict = path.join(s.worktrees.get(review.steps.dispatch.branch), verdictPath);
  const projectVerdict = path.join(s.root, verdictPath);
  fs.mkdirSync(path.dirname(projectVerdict), { recursive: true });
  fs.renameSync(worktreeVerdict, projectVerdict);
  assert.equal((await readVerdicts(s.reviews(), { exec: s.options.exec }))[0].ok, false);
});

test('readVerdicts rejects an inconsistent legacy report and verdict', async (t) => {
  const s = setup(t);
  await s.assessor.tick();
  const [review] = s.reviews();
  const report = '## Findings\n### S1 — Wrong result (should-fix)';
  s.finish(review, verdict(), report);
  const [row] = await readVerdicts([review], { exec: s.options.exec });
  assert.equal(row.ok, false);
  assert.equal(row.reportMd, report);
  assert.deepEqual(row.errors, ['report/verdict findings inconsistent']);
});

test('readVerdicts still rejects a verdict-only accept with a blocking finding', async (t) => {
  const s = setup(t);
  await s.assessor.tick();
  s.finish(s.reviews()[0], verdict({ findings: [finding()] }));
  const [row] = await readVerdicts(s.reviews(), { exec: s.options.exec });
  assert.equal(row.ok, false);
  assert.deepEqual(row.errors, ['accept verdict cannot have a blocking finding']);
});

test('a cancelled review is not resubmitted or silently replaced', async (t) => {
  const s = setup(t);
  await s.assessor.tick();
  s.assessor.decide({ assessmentId: s.reviews()[0].id, decision: 'cancel', by: 'claude' });
  await s.assessor.tick();
  assert.equal(s.reviews()[0].state, 'cancelled');
  assert.equal(s.store.get(s.job.id).state, 'awaiting-orchestrator');
  assert.equal(s.dispatches.length, 1);
});

test('verifying ingestion starts reviews in the same tick', async (t) => {
  const s = setup(t);
  const branch = s.job.steps.dispatch.branch;
  const worktree = path.join(s.dir, 'implementation');
  fs.mkdirSync(worktree);
  s.worktrees.set(branch, worktree);
  fs.writeFileSync(path.join(worktree, '.agent-status'), 'state=done exit=0 commits=1');
  s.store.put({ ...s.job, state: 'dispatched' });
  await s.assessor.tick();
  assert.equal(s.store.get(s.job.id).state, 'verifying');
  assert.equal(s.dispatches.length, 1);
  assert.ok(s.events.some((event) => event.type === 'worker.done'));
});

test('notes alone allow acceptance; changed severity does not', async (t) => {
  const s = setup(t);
  await s.assessor.tick();
  s.finish(s.reviews()[0], verdict({ findings: [finding('note', 'N1')] }), '## Notes\n### N1 — Wrong result (note)');
  await s.assessor.tick();
  assert.equal(s.store.get(s.job.id).state, 'accepted');
  assert.equal(consistent('## Blocking\n### S1 — Wrong result', verdict({ findings: [finding('should-fix', 'S1')] })), false);
  assert.equal(consistent('## Blocking findings\n### Missing state guard', verdict()), false);
});

test('missing reviewers return gated tasks to the orchestrator', async (t) => {
  const s = setup(t, { impact: 'high' });
  const noReviewers = createTestAssessor({ ...s.options, readFleet: () => ({ ...readProjectFleet(s.root), lanes: [lanes[0]] }) });
  await noReviewers.tick();
  assert.equal(s.store.get(s.job.id).state, 'awaiting-orchestrator');
  assert.match(s.store.get(s.job.id).summary, /shortfall/);
  assert.equal(s.dispatches.length, 0);
});

function setProjectReviewer(s, name) {
  const file = path.join(s.root, 'docs/agents/fleet.json');
  const fleet = JSON.parse(fs.readFileSync(file, 'utf8'));
  fs.writeFileSync(file, JSON.stringify({ ...fleet, policy: { ...fleet.policy, reviewer: name } }));
}

test('an unknown project reviewer profile holds the gate before dispatch', async (t) => {
  const s = setup(t, { impact: 'high' });
  setProjectReviewer(s, 'missing');
  await s.assessor.tick();
  const job = s.store.get(s.job.id);
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.deepEqual(job.requires, ['orchestrator-decision']);
  assert.match(job.summary, /unknown reviewer profile "missing"/);
  assert.deepEqual(s.reviews(), []);
  assert.deepEqual(s.dispatches, []);
});

for (const fallback of ['hold', 'lanes']) test(`the gate honors the dedicated reviewer ${fallback} fallback`, async (t) => {
  const s = setup(t);
  setProjectReviewer(s, 'dedicated');
  const assessor = createTestAssessor({ ...s.options, readRoles: () => ({ ...s.options.readRoles(), reviewerProfiles: {
    dedicated: { mode: 'dedicated', agent: 'muse', model: 'unavailable', fallback }
  } }) });
  await assessor.tick();
  const job = s.store.get(s.job.id);
  const gate = job.steps.reviewGate;
  const reason = 'dedicated reviewer muse/unavailable unavailable: no matching eligible review lane';
  assert.equal(gate.profile, 'dedicated');
  if (fallback === 'hold') {
    assert.equal(job.state, 'awaiting-orchestrator');
    assert.deepEqual(job.requires, ['orchestrator-decision']);
    assert.ok(job.summary.includes(reason));
    assert.deepEqual(s.reviews(), []);
    return;
  }
  assert.equal(gate.fallbackReason, reason);
  assert.deepEqual(gate.reasons, []);
  assert.deepEqual(s.dispatches.map(({ lane }) => lane.agent), ['dsh']);
  s.finish(s.reviews()[0]);
  await assessor.tick();
  assert.equal(s.store.get(s.job.id).state, 'accepted');
});

test('replacement resolves the project profile and can retry the second reviewer', async (t) => {
  const s = setup(t, { impact: 'high' });
  setProjectReviewer(s, 'dedicated');
  const assessor = createTestAssessor({ ...s.options, readRoles: () => ({ ...s.options.readRoles(), reviewerProfiles: {
    dedicated: { mode: 'dedicated', agent: 'muse', model: 'review-one' }
  } }), assess: async () => ({ ok: true, outcome: 'escalate' }) });
  await assessor.tick();
  const gate = s.store.get(s.job.id).steps.reviewGate;
  assert.deepEqual(gate.reviewers.map(({ agent }) => agent), ['muse', 'dsh']);
  const [first, second] = gate.jobs;
  const retry = assessor.decide({ assessmentId: second, decision: 'retry', by: 'claude' });
  assert.equal(retry.ok, true, retry.error);
  assert.equal(retry.job.task.reviewOf.agent, 'dsh');
  setProjectReviewer(s, 'missing');
  const rejected = assessor.decide({ assessmentId: first, decision: 'reassign', by: 'claude' });
  assert.equal(rejected.error, 'unknown reviewer profile "missing"');
  const held = s.store.get(s.job.id);
  assert.equal(held.state, 'awaiting-orchestrator');
  assert.deepEqual(held.requires, ['orchestrator-decision']);
  assert.match(held.summary, /unknown reviewer profile "missing"/);
});

test('reviewer routing still requires JEV acceptance', async (t) => {
  const s = setup(t);
  const assessor = createTestAssessor({ ...s.options, assess: async () => ({ ok: true, outcome: 'escalate' }) });
  await assessor.tick();
  await assessor.tick();
  assert.equal(s.dispatches.length, 0);
  // JEV held the review before dispatch. That review stays reported; the parent stays verifying
  // so the Orchestrator can still authorize it. A dispatched or failed review still returns the parent.
  assert.equal(s.store.get(s.job.id).state, 'verifying');
  assert.equal(s.reviews()[0].state, 'awaiting-orchestrator');
  assert.match(s.reviews()[0].summary, /JEV/);
});

test('the tick drops a qualified gate review when its parent is accepted', async (t) => {
  const s = setup(t);
  const caps = s.options.readCaps();
  const reviewer = caps.agents.find(({ id }) => id === 'dsh');
  reviewer.capacity.status = 'busy';
  const options = { ...s.options, readCaps: () => caps };
  const assessor = createTestAssessor(options);
  await assessor.tick();
  const [review] = s.reviews();
  assert.equal(review.state, 'qualified');
  assert.deepEqual(review.requires, ['capacity']);

  assert.equal(assessor.decide({ assessmentId: s.job.id, decision: 'accept', by: 'claude' }).ok, true);
  reviewer.capacity.status = 'idle';
  const eventStart = s.events.length;
  await Promise.all([assessor.tick(), createTestAssessor({ ...options, owner: 'other-supervisor' }).tick()]);

  const dropped = s.store.get(review.id);
  assert.equal(dropped.state, 'cancelled');
  assert.equal(dropped.run, review.run);
  assert.equal(dropped.summary, `gate review dropped: implementation attempt ${s.job.id} run 1 is no longer verifying (accepted)`);
  assert.deepEqual(dropped.requires, []);
  assert.equal(dropped.steps.dispatch, undefined);
  assert.equal(s.dispatches.length, 0);
  assert.deepEqual(s.events.slice(eventStart).filter(({ data }) => data.assessmentId === review.id)
    .map(({ type, status, to, severity, requires }) => ({ type, status, to, severity, requires })),
  [{ type: 'supervision.report', status: 'cancelled', to: 'claude', severity: 'info', requires: [] }]);
});

for (const state of ['queued', 'awaiting-orchestrator']) test(`the tick drops a gate review in ${state} for an old run`, async (t) => {
  const s = setup(t);
  const assessor = createTestAssessor({ ...s.options, assess: async () => ({ ok: true, outcome: 'escalate' }) });
  await assessor.tick({ maxRuns: state === 'queued' ? 0 : 1 });
  const [review] = s.reviews();
  assert.equal(review.state, state);

  // Keep the assessment ID but replace its attempt, as on reassessment.
  s.store.put({ ...s.store.get(s.job.id), run: 2 });
  await assessor.tick({ maxRuns: 0 });

  const dropped = s.store.get(review.id);
  assert.equal(dropped.state, 'cancelled');
  assert.equal(dropped.summary, `gate review dropped: implementation attempt ${s.job.id} run 1 is no longer verifying (verifying)`);
  assert.equal(s.store.get(s.job.id).state, 'verifying');
});

for (const state of ['blocked', 'needs-clarification']) test(`the tick drops a ${state} gate review only after its parent moves on`, async (t) => {
  const s = setup(t);
  await s.assessor.tick({ maxRuns: 0 });
  const [review] = s.reviews();
  if (state === 'blocked') {
    fs.writeFileSync(path.join(s.root, 'docs/agents/fleet.json'), JSON.stringify({ lanes: [] }));
  } else {
    s.store.put({ ...review, task: { ...review.task, verify: '' } });
  }
  const held = await s.assessor.run(review.id);
  assert.equal(held.job.state, state);
  assert.equal(held.job.steps.dispatch, undefined);

  // Keep the parent's review gate from independently escalating the held review.
  const supervisor = createTestAssessor({ ...s.options, readRoles: () => roles('disabled') });
  await supervisor.tick({ maxRuns: 0 });
  assert.equal(s.store.get(s.job.id).state, 'verifying');
  assert.equal(s.store.get(review.id).state, state);

  s.store.put({ ...s.store.get(s.job.id), run: 2 });
  await supervisor.tick({ maxRuns: 0 });
  const dropped = s.store.get(review.id);
  assert.equal(dropped.state, 'cancelled');
  assert.equal(dropped.summary, `gate review dropped: implementation attempt ${s.job.id} run 1 is no longer verifying (verifying)`);
  assert.deepEqual(dropped.requires, []);
});

test('runJob drops a gate review with a superseded parent even without an eligible reviewer', async (t) => {
  const s = setup(t);
  await s.assessor.tick({ maxRuns: 0 });
  const [review] = s.reviews();
  s.store.put({ ...s.job, state: 'superseded' });
  fs.writeFileSync(path.join(s.root, 'docs/agents/fleet.json'), JSON.stringify({ lanes: [] }));

  const result = await s.assessor.run(review.id);

  assert.equal(result.ok, true);
  const dropped = s.store.get(review.id);
  assert.equal(dropped.state, 'cancelled');
  assert.equal(dropped.summary, `gate review dropped: implementation attempt ${s.job.id} run 1 is no longer verifying (superseded)`);
  assert.deepEqual(dropped.requires, []);
  assert.equal(s.dispatches.length, 0);
  assert.deepEqual(s.events.filter(({ type, data }) => type === 'supervision.report' && data.assessmentId === review.id)
    .map(({ status, to, severity, requires }) => ({ status, to, severity, requires })),
  [{ status: 'cancelled', to: 'claude', severity: 'info', requires: [] }]);
});

test('the tick preserves dispatched and completed gate reviews after their parent is accepted', async (t) => {
  const s = setup(t, { impact: 'high' });
  await s.assessor.tick();
  const [running, finished] = s.reviews();
  s.finish(finished);
  await s.assessor.tick();
  assert.equal(s.store.get(running.id).state, 'dispatched');
  assert.equal(s.store.get(finished.id).state, 'verifying');
  assert.equal(s.assessor.decide({ assessmentId: s.job.id, decision: 'accept', by: 'claude' }).ok, true);

  await s.assessor.tick();

  assert.equal(s.store.get(running.id).state, 'dispatched');
  assert.equal(s.store.get(finished.id).state, 'verifying');

  const runningTree = s.worktrees.get(running.steps.dispatch.branch);
  fs.writeFileSync(path.join(runningTree, '.agent-status'), 'state=failed exit=1 commits=0');
  await s.assessor.tick();
  assert.equal(s.store.get(running.id).state, 'awaiting-orchestrator');
});

test('concurrent supervisors with distinct lease owners dispatch reviews only once', async (t) => {
  const s = setup(t, { impact: 'high' });
  await Promise.all([s.assessor.tick(), createTestAssessor({ ...s.options, owner: 'other-supervisor' }).tick()]);
  assert.equal(s.dispatches.length, 2);
});

test('the supervisor default dispatch and verdict reading use no synchronous child processes', async (t) => {
  const s = setup(t);
  for (const method of ['spawnSync', 'execFileSync', 'execSync']) {
    t.mock.method(childProcess, method, () => { throw new Error(`synchronous child process: ${method}`); });
  }
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  let calls = 0;
  const assessor = createTestAssessor({ ...s.options, dispatch: undefined,
    execDispatch: async (bin, args) => {
      if (bin === 'systemd-run' && args.at(-1) === 'true') return { stdout: '' };
      assert.ok(bin === process.execPath || (bin === 'systemd-run' && args.includes(process.execPath)));
      assert.ok(args.includes('--base'));
      assert.ok(args.includes(s.job.steps.dispatch.branch));
      calls += 1;
      await Promise.resolve();
      return { stdout: 'accepted' };
    }
  });
  await assessor.tick();
  assert.equal(calls, 1);
  assert.equal(s.reviews()[0].state, 'dispatched');
  s.store.put({ ...s.reviews()[0], state: 'verifying' });
  await assessor.tick(); // missing worktree still uses only asynchronous exec
  assert.equal(s.store.get(s.job.id).state, 'awaiting-orchestrator');
});

test('missing fleet and mismatched reviewer/task identities fail closed', async (t) => {
  const s = setup(t);
  const missing = createTestAssessor({ ...s.options, readFleet: () => ({ ok: false }) });
  await missing.tick();
  assert.equal(s.store.get(s.job.id).state, 'awaiting-orchestrator');
  s.store.put(s.job);
  await s.assessor.tick();
  const review = s.reviews()[0];
  s.finish(review, verdict({ task: 'other-task' }));
  const rows = await readVerdicts([review], { exec: s.options.exec });
  assert.equal(rows[0].ok, false);
  assert.match(rows[0].errors.join(';'), /task/);
  const tree = s.worktrees.get(review.steps.dispatch.branch);
  fs.writeFileSync(path.join(tree, review.task.files[0]), JSON.stringify(verdict({ reviewer: 'codex/implementation' })));
  assert.match((await readVerdicts([review], { exec: s.options.exec }))[0].errors.join(';'), /reviewer/);
  await s.assessor.tick();
  assert.equal(s.store.get(s.job.id).state, 'awaiting-orchestrator');
});

test('verdict IO cannot resurrect a concurrently cancelled implementation', async (t) => {
  const s = setup(t);
  await s.assessor.tick();
  s.finish(s.reviews()[0]);
  const assessor = createTestAssessor({ ...s.options, readVerdicts: async (jobs) => {
    s.assessor.decide({ assessmentId: s.job.id, decision: 'cancel', by: 'claude' });
    return readVerdicts(jobs, { exec: s.options.exec });
  } });
  await assessor.tick();
  assert.equal(s.store.get(s.job.id).state, 'cancelled');
});


test('a consistent nonblocking accept records should-fix findings with the T29 handling rule', async (t) => {
  const s = setup(t);
  await s.assessor.tick();
  s.finish(s.reviews()[0], verdict({ findings: [finding('should-fix', 'S1')] }), '## Should-fix\n### S1 — Wrong result');
  await s.assessor.tick();
  const job = s.store.get(s.job.id);
  assert.equal(job.state, 'accepted');
  assert.match(job.steps.reviewGate.notes.join('; '), /S1.*T29/);
});

test('same-day recovery cannot reuse a clean verdict from the previous implementation head', async (t) => {
  const s = setup(t);
  await s.assessor.tick();
  const first = s.reviews()[0];
  s.finish(first);
  await s.assessor.tick();
  assert.equal(s.store.get(s.job.id).state, 'accepted');
  const recovery = { ...s.job, id: `${s.job.id}-recovery`, run: s.job.run + 1 };
  s.store.put(recovery);
  s.implementation.head = 'ccccccc';
  await s.assessor.tick();
  const second = s.reviews().find((review) => review.task.reviewOf.assessmentId === recovery.id);
  assert.notEqual(second.task.files[0], first.task.files[0]);
  assert.equal(second.task.reviewOf.base, s.implementation.base);
  assert.equal(second.task.reviewOf.head, s.implementation.head);
  assert.match(fs.readFileSync(s.dispatches.at(-1).task.brief, 'utf8'), /aaaaaaa[\s\S]*ccccccc/);
  // Copy the old verdict to the new attempt's path.
  s.finish(second, verdict());
  await s.assessor.tick();
  assert.equal(s.store.get(recovery.id).state, 'awaiting-orchestrator');
  assert.match(s.store.get(recovery.id).summary, /head/);
});

for (const field of ['base', 'head']) test(`verdict ${field} must match the recorded review snapshot`, async (t) => {
  const s = setup(t);
  await s.assessor.tick();
  const review = s.reviews()[0];
  s.finish(review, verdict({ [field]: 'ccccccc' }));
  const rows = await readVerdicts([review], { exec: s.options.exec });
  assert.equal(rows[0].ok, false);
  assert.match(rows[0].errors.join(';'), new RegExp(field));
  s.finish(review);
  s.implementation.head = 'ddddddd';
  assert.equal((await readVerdicts([review], { exec: s.options.exec }))[0].ok, true,
    'validation uses the recorded snapshot, not the current branch head');
  const legacy = { ...review, task: { ...review.task, reviewOf: { ...review.task.reviewOf, [field]: undefined } } };
  assert.equal((await readVerdicts([legacy], { exec: s.options.exec }))[0].ok, false,
    'a legacy review without a snapshot fails closed');
});

const fullRefs = {
  base: '1a2b3c4d5e6f78901a2b3c4d5e6f78901a2b3c4d',
  head: 'f9e8d7c6b5a43210f9e8d7c6b5a43210f9e8d7c6'
};
for (const [name, refs, mismatch] of [
  ['7-character prefixes', { base: '1a2b3c4', head: 'f9e8d7c' }],
  ['uppercase prefixes', { base: '1A2B3C4', head: 'F9E8D7C' }],
  ['6-character base prefix', { base: '1a2b3c' }, 'base'],
  ['hex base substring after the first character', { base: 'a2b3c4d' }, 'base'],
  ['non-hex base', { base: '1a2b3cg' }, 'base'],
  ['41-character base', { base: `${fullRefs.base}a` }, 'base'],
  ['wrong head prefix', { head: '1a2b3c4' }, 'head'],
  ['full SHAs', fullRefs]
]) test(`readVerdicts checks ${name} against the recorded commit SHAs`, async (t) => {
  const s = setup(t);
  Object.assign(s.implementation, fullRefs);
  await s.assessor.tick();
  const review = s.reviews()[0];
  s.finish(review, verdict({ ...fullRefs, ...refs }));
  const [row] = await readVerdicts([review], { exec: s.options.exec });
  assert.deepEqual(row.errors, mismatch ? [`verdict ${mismatch} does not match reviewed implementation`] : []);
  assert.equal(row.ok, !mismatch);
});

test('review selection applies dispatch eligibility before preferring a reviewer role', async (t) => {
  const s = setup(t, { impact: 'high' });
  const agy = { ...lanes[1], agent: 'agy', model: 'agy-review', provider: 'google', lane: 'UI & frontend' };
  const fleetLanes = [lanes[0], agy, ...lanes.slice(1)];
  const assessor = createTestAssessor({ ...s.options,
    readRoles: () => ({ roles: { reviewer: { provider: 'google', model: 'agy-review', reviewerPolicy: 'mandatory' } } }),
    readFleet: () => ({ ...readProjectFleet(s.root), lanes: fleetLanes }),
    readCaps: () => ({ ...s.options.readCaps(), policy: { rules: { review: ['muse', 'dsh'] } },
      agents: [...s.options.readCaps().agents, { ...s.options.readCaps().agents[1], id: 'agy',
        currentModel: agy.model, models: [{ id: agy.model, available: true }] }] })
  });
  await assessor.tick();
  assert.deepEqual(s.dispatches.map(({ lane }) => lane.agent).sort(), ['dsh', 'muse']);
  s.reviews().forEach((review) => s.finish(review));
  await assessor.tick();
  assert.equal(s.store.get(s.job.id).state, 'accepted');
});

test('notes heading severity comes from its label, including non-blocking annotations', () => {
  for (const heading of ['Notes (non-blocking)', 'Notes (nonblocking)', 'Note', 'Notes findings']) {
    assert.equal(consistent(`## ${heading}\n- N1 — A note`, verdict({ findings: [finding('note', 'N1')] })), true, heading);
  }
  assert.equal(consistent('## Checks for blocking regressions\n- T27 tests pass', verdict()), true);
});

for (const content of [
  '| ID | Severity | Summary |\n| --- | --- | --- |\n| S1 | should-fix | Wrong result |',
  'S1 — Wrong result (should-fix)',
  'The implementation has a blocking issue.',
  '- Wrong result (blocking)',
  '```text\nB1 — Wrong result\n```'
]) test(`unparsed findings fail closed: ${content.split('\n')[0]}`, async (t) => {
  const s = setup(t);
  await s.assessor.tick();
  s.finish(s.reviews()[0], verdict(), `## Findings\n${content}`);
  await s.assessor.tick();
  assert.equal(s.store.get(s.job.id).state, 'awaiting-orchestrator');
  assert.match(s.store.get(s.job.id).summary, /inconsistent/);
});

test('checks bullets are not findings, while findings sections permit details and explicit no-findings', () => {
  assert.equal(consistent('# Review\n## Findings\nNo findings.\n## Checks\n- T27 tests pass\n- B1 regression covered', verdict()), true);
  assert.equal(consistent('## Findings\n### B1 — Wrong result (blocking)\nExplanation of the issue.\n- Reproduction details\n## Checks\n- T27 tests pass',
    verdict({ verdict: 'reject', findings: [finding()] })), true);
  assert.equal(consistent('## Findings\n- N1 — A note (note)\n## Checks\n- T27 tests pass',
    verdict({ findings: [finding('note', 'N1')] })), true);
});

for (const content of [
  '| B2 | blocking | Second issue |',
  '|B2|blocking|Second issue|',
  'B2 — Second issue (blocking)',
  '- B2 — Second issue (blocking)',
  '- **B2 — Second issue** (blocking)'
]) test(`findings after a heading cannot disappear: ${content}`, async (t) => {
  const data = verdict({ findings: [finding('should-fix', 'S1')] });
  const report = `## Findings\n### S1 - First (should-fix)\n${content}`;
  assert.equal(consistent(report, data), false);
  const s = setup(t);
  await s.assessor.tick();
  s.finish(s.reviews()[0], data, report);
  await s.assessor.tick();
  assert.equal(s.store.get(s.job.id).state, 'awaiting-orchestrator');
  assert.match(s.store.get(s.job.id).summary, /inconsistent/);
});

test('bullet findings allow indented continuation details', () => {
  assert.equal(consistent('## Findings\n- N1 — A note (note)\n  Explanation of the note.\n  More detail.',
    verdict({ findings: [finding('note', 'N1')] })), true);
});

test('a None bullet explicitly declares no findings', () => {
  assert.equal(consistent('## Findings\n- None.', verdict()), true);
  assert.equal(consistent('## Findings\n- None.', verdict({ findings: [finding()] })), false);
});

test('asynchronous dispatch maps nonzero exits to exit codes and output tails', async () => {
  const exec = promisify(childProcess.execFile);
  const result = await defaultDispatch({
    task: { id: 'example', projectRoot: '/unused', brief: '/unused/brief.md' },
    lane: { agent: 'codex' }, job: { id: 'dispatch-exit' },
    scope: null,
    exec: () => exec(process.execPath, ['-e',
      'process.stdout.write("omitted\\nfirst\\nsecond\\nthird"); process.stderr.write("failure detail"); process.exitCode = 1;'])
  });
  assert.deepEqual(result, { ok: false, error: 'exit_1',
    detail: 'first second third failure detail', branch: 'agent/codex/example' });
});

test('asynchronous dispatch preserves spawn error codes and messages', async () => {
  const result = await defaultDispatch({
    task: { id: 'example', projectRoot: '/unused', brief: '/unused/brief.md' },
    lane: { agent: 'codex' }, job: { id: 'dispatch-spawn' },
    scope: null,
    exec: async () => { throw Object.assign(new Error('executable missing'), { code: 'ENOENT' }); }
  });
  assert.deepEqual(result, { ok: false, error: 'ENOENT',
    detail: 'executable missing', branch: 'agent/codex/example' });
});

test('advisory reports an unreadable fleet without accepting or blocking', async (t) => {
  const s = setup(t, { policy: 'advisory' });
  const assessor = createTestAssessor({ ...s.options, readFleet: () => ({ ok: false, error: 'permission denied' }) });
  await assessor.tick();
  const job = s.store.get(s.job.id);
  assert.equal(job.state, 'verifying');
  assert.match(job.summary, /review.*fleet/i);
  assert.match(job.summary, /permission denied/);
  assert.ok(s.events.some((event) => event.type === 'supervision.report' && /fleet/.test(event.detail)));
  assert.equal(s.dispatches.length, 0);
});

test('partial shortfall waits for the available reviewer and preserves its verdict before blocking', async (t) => {
  const s = setup(t, { impact: 'high' });
  const assessor = createTestAssessor({ ...s.options, readFleet: () => ({ ...readProjectFleet(s.root), lanes: lanes.slice(0, 2) }) });
  await assessor.tick();
  assert.equal(s.dispatches.length, 1);
  assert.equal(s.store.get(s.job.id).state, 'verifying');
  assert.equal(s.store.get(s.job.id).steps.reviewGate.shortfall, 1);
  await assessor.tick();
  assert.equal(s.store.get(s.job.id).state, 'verifying');
  s.finish(s.reviews()[0], verdict({ findings: [finding('note', 'N1')] }), '## Notes\n### N1 — Wrong result (note)');
  await assessor.tick();
  const job = s.store.get(s.job.id);
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.match(job.summary, /shortfall/);
  assert.equal(job.steps.reviewGate.verdicts[0].ok, true);
  assert.equal(job.steps.reviewGate.verdicts[0].verdict.findings[0].id, 'N1');
  assert.equal(s.dispatches.length, 1);
});

test('review failure handling does not overwrite a concurrent cancellation', async (t) => {
  const s = setup(t);
  const assessor = createTestAssessor({ ...s.options, readFleet: () => {
    s.assessor.decide({ assessmentId: s.job.id, decision: 'cancel', by: 'claude' });
    return { ...readProjectFleet(s.root), lanes: [lanes[0]] };
  } });
  await assessor.tick();
  assert.equal(s.store.get(s.job.id).state, 'cancelled');
  assert.equal(s.dispatches.length, 0);
});

test('reviewedRefsFor retries one empty git output and resolves', async () => {
  const job = { task: { projectRoot: '/unused', base: 'HEAD' }, steps: { dispatch: { branch: 'agent/codex/example' } } };
  let calls = 0;
  const exec = async () => {
    calls += 1;
    if (calls === 1) return { stdout: '' };
    return { stdout: 'abc1234\n' };
  };
  const refs = await reviewedRefsFor(job, { exec, delayMs: 0 });
  assert.deepEqual(refs, { base: 'abc1234', head: 'abc1234' });
  assert.equal(calls, 3);
});

test('reviewedRefsFor reports byte counts after two empty git outputs', async () => {
  const job = { task: { projectRoot: '/unused', base: 'HEAD' }, steps: { dispatch: { branch: 'agent/codex/example' } } };
  await assert.rejects(() => reviewedRefsFor(job, { exec: async () => ({ stdout: '', stderr: '' }), delayMs: 0 }),
    /cannot resolve reviewed implementation commit: git rev-parse exited 0:.*stdout 0 bytes/);
});

test('reviewedRefsFor does not retry a rejected git call', async () => {
  const job = { task: { projectRoot: '/unused', base: 'HEAD' }, steps: { dispatch: { branch: 'agent/codex/example' } } };
  let calls = 0;
  const exec = async () => {
    calls += 1;
    throw Object.assign(new Error('boom'), { code: 128 });
  };
  await assert.rejects(() => reviewedRefsFor(job, { exec, delayMs: 0 }), /cannot resolve reviewed implementation commit/);
  assert.equal(calls, 1);
});

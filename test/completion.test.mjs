import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { readLogTail, readRunStatus } from '../src/completion.mjs';
import { createAssessor, createAssessmentStore, defaultDispatch } from '../src/assessment.mjs';
import { createPlanStore, cancelPlan } from '../src/plan.mjs';
import { recordCoordination, readCoordination, deriveCoordination } from '../src/coordination.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const NOW = Date.parse('2026-11-28T10:00:00Z');
const FINISHED = '2026-11-28T09:59:00+00:00';
const BRANCH = 'agent/codex/parser';

function fixture(t, status = `state=done exit=0 commits=2 finished=${FINISHED}`) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-completion-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'project');
  const worktree = path.join(dir, 'worker with spaces');
  fs.mkdirSync(root);
  fs.mkdirSync(worktree);
  const writeStatus = (value) => fs.writeFileSync(path.join(worktree, '.agent-status'), value + '\n');
  writeStatus(status);
  const exec = async (bin, args) => {
    assert.equal(bin, 'git');
    assert.deepEqual(args, ['-C', root, 'worktree', 'list', '--porcelain', '-z']);
    return { stdout: `worktree ${root}\0HEAD aaaaa\0branch refs/heads/main\0\0worktree ${worktree}\0HEAD bbbbb\0branch refs/heads/${BRANCH}\0\0` };
  };
  return { dir, root, worktree, exec, writeStatus };
}

function setup(t, { status, plan = false } = {}) {
  const f = fixture(t, status);
  const store = createAssessmentStore({ file: path.join(f.dir, 'jobs.jsonl') });
  const planStore = createPlanStore({ file: path.join(f.dir, 'plans.jsonl') });
  const coordinationFile = path.join(f.dir, 'coordination.jsonl');
  const events = [];
  const overrides = {
    // T6 tests cover ingestion only; pin the reviewer policy instead of reading the live data/roles.json
    // (T27 dispatches reviews when it is 'mandatory', which the operator set on 2026-11-28).
    readRoles: () => ({ roles: { reviewer: { reviewerPolicy: 'disabled' } } }),
    store, planStore, exec: f.exec, now: () => NOW,
    readCaps: () => ({ agents: [] }), readRegistrySnapshot: () => null,
    readEvents: () => [], readFleet: () => ({ ok: false }),
    assess: async () => ({ ok: true, outcome: 'accept' }),
    record: (e) => {
      const result = recordCoordination(e, { file: coordinationFile, shared: null, now: new Date(NOW) });
      if (result.ok) events.push(result.event);
      return result;
    }, inbox: () => {}, routingLog: () => {}
  };
  const assessor = createTestAssessor(overrides);
  const submitted = assessor.submit({
    id: 'parser', project: 'project', projectRoot: f.root, objective: 'Implement parser',
    deliverable: 'Parser', files: ['src/parser.mjs'], acceptance: ['parses'], verify: 'npm test',
    taskType: 'core', authorization: { by: 'claude', dispatch: true, recovery: { maxAttempts: 0 } },
    ...(plan ? { planId: 'plan-parser', planRevision: 1, planTaskId: 'T1' } : {})
  });
  const job = store.put({ ...submitted.job, state: 'dispatched',
    steps: { dispatch: { branch: BRANCH, agent: 'codex', status: 'acknowledged' } } });
  if (plan) {
    const draft = planStore.draft({ id: 'plan-parser', project: 'project', projectRoot: f.root,
      tasks: [{ id: 'T1', objective: 'Implement parser', state: 'dispatched',
        dispatch: { attemptId: job.id, agent: 'codex', revision: 1 } }] });
    planStore.put({ ...draft, state: 'executing' });
  }
  return { ...f, store, planStore, assessor, overrides, events, job, coordinationFile };
}

test('readRunStatus matches an exact branch and parses status and a bounded log tail', async (t) => {
  const f = fixture(t, `agent=codex state=done base=abc exit=0 started=earlier finished=${FINISHED} commits=2`);
  fs.writeFileSync(path.join(f.worktree, '.agent.log'), Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n') + '\n');
  const result = await readRunStatus(f.root, BRANCH, { exec: f.exec });
  assert.deepEqual({ ...result, logTail: null }, { state: 'done', exit: 0, commits: 2, finished: FINISHED, logTail: null });
  assert.equal(result.worktree, f.worktree);
  assert.match(result.logTail, /line 299/);
  assert.doesNotMatch(result.logTail, /line 0\n/);
  assert.ok(Buffer.byteLength(result.logTail) <= 16384);
  assert.equal(await readRunStatus(f.root, 'codex/parser', { exec: f.exec }), null);
});

test('running and setup-failed statuses preserve absent numbers as unknown', async (t) => {
  const f = fixture(t, 'state=running agent=codex started=earlier');
  fs.writeFileSync(path.join(f.worktree, '.agent.log'), 'unfinished output\n');
  const running = await readRunStatus(f.root, BRANCH, { exec: f.exec });
  assert.equal(running.worktree, f.worktree);
  assert.deepEqual(running, {
    state: 'running', exit: null, commits: null, finished: null, logTail: ''
  });
  f.writeStatus('state=setup-failed agent=codex started=earlier');
  const failed = await readRunStatus(f.root, BRANCH, { exec: f.exec });
  assert.equal(failed.worktree, f.worktree);
  assert.deepEqual(failed, {
    state: 'setup-failed', exit: null, commits: null, finished: null, logTail: 'unfinished output'
  });
});

test('readLogTail retrieves the bounded log for a running worktree on demand', async (t) => {
  const f = fixture(t, 'state=running');
  fs.writeFileSync(path.join(f.worktree, '.agent.log'), Array.from({ length: 300 }, (_, i) => `line ${i}\n`).join(''));
  assert.equal(await readLogTail(f.worktree), Array.from({ length: 100 }, (_, i) => `line ${200 + i}`).join('\n'));
});

test('missing, malformed or unreadable run status is unknown', async (t) => {
  const f = fixture(t);
  for (const status of ['', 'state=other', 'state=done', 'state=done exit=0 commits=2oops',
    'state=done exit=0 commits=-1', 'state=done exit=0 commits=1.5',
    'state=done exit=0 commits=9007199254740992']) {
    f.writeStatus(status);
    assert.equal(await readRunStatus(f.root, BRANCH, { exec: f.exec }), null, status);
  }
  fs.unlinkSync(path.join(f.worktree, '.agent-status'));
  assert.equal(await readRunStatus(f.root, BRANCH, { exec: f.exec }), null);
  assert.equal(await readRunStatus(f.root, BRANCH, { exec: async () => { throw new Error('git unavailable'); } }), null);
});

for (const plan of [false, true]) {
  test(`done moves the job${plan ? ' and plan task' : ''} to verifying once, without acceptance or review dispatch`, async (t) => {
    const s = setup(t, { plan });
    await s.assessor.tick();
    const job = s.store.get(s.job.id);
    assert.equal(job.state, 'verifying');
    assert.equal(job.steps.completion.completedAt, FINISHED);
    assert.equal(job.steps.completion.commits, 2);
    assert.equal(job.steps.completion.branch, BRANCH);
    if (plan) {
      const current = s.planStore.get('plan-parser');
      assert.equal(current.state, 'verifying');
      assert.equal(current.tasks.find((task) => task.id === 'T1').state, 'verifying');
    }
    await s.assessor.tick();
    await createTestAssessor(s.overrides).tick();
    assert.equal(s.events.filter((e) => e.type === 'worker.done').length, 1);
    const done = s.events.find((e) => e.type === 'worker.done');
    assert.equal(done.from, 'codex');
    assert.equal(done.to, 'hermes');
    assert.equal(done.data.branch, BRANCH);
    assert.equal(done.data.commits, 2);
    const recorded = readCoordination({ file: s.coordinationFile, shared: null }).events;
    assert.equal(recorded.filter((e) => e.type === 'worker.done').length, 1);
    assert.equal(deriveCoordination(recorded, { now: NOW }).handoffs[0].status, 'result-reported');
    assert.equal(s.store.list().length, 1);
    assert.equal(s.events.some((e) => e.type === 'dispatch.requested'), false);
  });
}

for (const [status, exitCode, commits] of [
  ['state=failed exit=7 commits=1', 7, 1],
  ['state=done exit=0 commits=0', 0, 0],
  ['state=done exit=9 commits=2', 9, 2],
  ['state=setup-failed agent=codex', null, null],
  ['state=timeout exit=124 commits=1', 124, 1]
]) {
  test(`${status} reports a stopped failure with log and exit evidence once`, async (t) => {
    const s = setup(t, { status, plan: true });
    fs.writeFileSync(path.join(s.worktree, '.agent.log'), 'worker could not complete\nlast diagnostic\n');
    const failures = [];
    const failure = s.assessor.failure;
    s.assessor.failure = (args) => { failures.push(args); return failure(args); };
    await s.assessor.tick();
    await s.assessor.tick();
    assert.equal(failures.length, 1);
    assert.equal(failures[0].assessmentId, s.job.id);
    assert.equal(failures[0].stopped, true);
    assert.equal(failures[0].exitCode, exitCode);
    assert.equal(failures[0].commits, commits);
    assert.match(failures[0].log, /last diagnostic/);
    assert.equal(s.store.get(s.job.id).state, 'awaiting-orchestrator');
    assert.equal(s.planStore.get('plan-parser').tasks[0].state, 'awaiting-orchestrator');
    assert.equal(s.events.filter((e) => e.type === 'result.reported').length, 1);
    assert.equal(s.events.some((e) => e.type === 'worker.done'), false);
  });
}

test('running, unknown branch and missing status leave dispatched jobs unchanged', async (t) => {
  const s = setup(t, { status: 'state=running agent=codex' });
  const before = s.store.get(s.job.id);
  await s.assessor.tick();
  assert.deepEqual(s.store.get(s.job.id), before);
  s.store.put({ ...before, steps: { dispatch: { ...before.steps.dispatch, branch: 'unknown' } } });
  const unknown = s.store.get(s.job.id);
  await s.assessor.tick();
  assert.deepEqual(s.store.get(s.job.id), unknown);
  const missing = s.store.put(before);
  fs.unlinkSync(path.join(s.worktree, '.agent-status'));
  await s.assessor.tick();
  assert.deepEqual(s.store.get(s.job.id), missing);
});

test('done with no commits passes a 429 log to failure and records rate_limit', async (t) => {
  const s = setup(t, { status: 'state=done exit=0 commits=0' });
  fs.writeFileSync(path.join(s.worktree, '.agent.log'), 'HTTP 429: usage exceeds frequency limit\n');
  const failures = [];
  const failure = s.assessor.failure;
  s.assessor.failure = (args) => { failures.push(args); return failure(args); };
  await s.assessor.tick();
  await createTestAssessor(s.overrides).tick();
  assert.equal(failures.length, 1);
  assert.equal(failures[0].exitCode, 0);
  assert.equal(failures[0].commits, 0);
  assert.match(failures[0].log, /429.*usage exceeds frequency limit/);
  assert.equal(s.store.get(s.job.id).failure.recommendation.failureClass, 'rate_limit');
  const results = s.events.filter((e) => e.type === 'result.reported');
  assert.equal(results.length, 1);
  assert.equal(results[0].data.failureClass, 'rate_limit');
});

for (const status of ['state=done exit=0 commits=2', 'state=failed exit=1 commits=0']) {
  test(`restart recovers an unfinished completion claim after its lease: ${status}`, async (t) => {
    const s = setup(t, { status, plan: true });
    assert.ok(s.store.claimCompletion(s.job.id, { branch: BRANCH }, { run: s.job.run, now: NOW, leaseMs: 1000 }));
    const store = createAssessmentStore({ file: s.store.file });
    let now = NOW + 999;
    const restarted = createTestAssessor({ ...s.overrides, store, now: () => now });
    await restarted.tick();
    assert.equal(store.get(s.job.id).state, 'dispatched');
    now += 1;
    await restarted.tick();
    const expected = status.includes('done') ? 'verifying' : 'awaiting-orchestrator';
    assert.equal(store.get(s.job.id).state, expected);
    assert.equal(s.planStore.get('plan-parser').tasks[0].state, expected);
    await restarted.tick();
    assert.equal(s.events.filter((e) => ['worker.done', 'result.reported'].includes(e.type)).length, 1);
  });
}

test('restart recovers a legacy completion marker without a lease', async (t) => {
  const s = setup(t);
  s.store.put({ ...s.job, steps: { ...s.job.steps, completion: { branch: BRANCH, completedAt: FINISHED } } });
  await createTestAssessor(s.overrides).tick();
  assert.equal(s.store.get(s.job.id).state, 'verifying');
  assert.equal(s.events.filter((e) => e.type === 'worker.done').length, 1);
});

test('an expired failure claim cannot overwrite the replacement ingestion after JEV returns', async (t) => {
  const s = setup(t, { status: 'state=failed exit=1 commits=0' });
  let release, started;
  const waiting = new Promise((resolve) => { started = resolve; });
  const decision = new Promise((resolve) => { release = resolve; });
  const first = createTestAssessor({ ...s.overrides, config: { leaseMs: 1000 },
    assess: async () => { started(); return decision; } });
  const pending = first.tick();
  await waiting;
  const second = createTestAssessor({ ...s.overrides, now: () => NOW + 1000 });
  await second.tick();
  assert.equal(s.store.get(s.job.id).state, 'awaiting-orchestrator');
  release({ ok: true, outcome: 'accept' });
  await pending;
  assert.equal(s.events.filter((e) => e.type === 'result.reported').length, 1);
});

test('same-agent recovery dispatches to distinct deterministic branches and preserves the first name', (t) => {
  const s = setup(t);
  const branches = [];
  t.mock.method(childProcess, 'spawnSync', (bin, args) => {
    assert.ok(bin === process.execPath || (bin === 'systemd-run' && args.includes(process.execPath)));
    branches.push(args[args.indexOf('--branch') + 1]);
    return { status: 0, stdout: 'accepted' };
  });
  syncBuiltinESMExports();
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  const dispatch = (job) => defaultDispatch({ task: job.task, lane: { agent: 'codex' }, job, scope: null });
  assert.equal(dispatch(s.job).branch, 'agent/codex/parser');
  const retry = s.assessor.decide({ assessmentId: s.job.id, decision: 'retry', by: 'claude' });
  assert.equal(retry.ok, true);
  const second = dispatch(retry.job);
  assert.equal(second.ok, true);
  assert.match(second.branch, /^agent\/codex\/parser-r/);
  assert.notEqual(second.branch, BRANCH);
  assert.equal(dispatch(retry.job).branch, second.branch);
  const again = s.assessor.decide({ assessmentId: retry.job.id, decision: 'retry', by: 'claude' });
  assert.equal(again.ok, true);
  const third = dispatch(again.job);
  assert.equal(third.ok, true);
  assert.notEqual(third.branch, second.branch);
  assert.deepEqual(branches, [BRANCH, second.branch, second.branch, third.branch]);
});

test('overlapping ticks ingest a failure once while recovery awaits a decision', async (t) => {
  const s = setup(t, { status: 'state=failed exit=1 commits=0' });
  const failures = [];
  const failure = s.assessor.failure;
  s.assessor.failure = (args) => { failures.push(args); return failure(args); };
  await Promise.all([s.assessor.tick(), s.assessor.tick()]);
  assert.equal(failures.length, 1);
  assert.equal(s.events.filter((e) => e.type === 'result.reported').length, 1);
});

for (const change of ['revision', 'attempt', 'cancelled']) {
  test(`completion cannot advance a plan with a stale ${change}`, async (t) => {
    const s = setup(t, { plan: true });
    s.planStore.update('plan-parser', (current) => {
      if (change === 'revision') return { ...current, revision: 2 };
      if (change === 'cancelled') return cancelPlan(current).plan;
      current.tasks[0].dispatch.attemptId = 'replacement-attempt';
      return current;
    });
    const before = s.planStore.get('plan-parser');
    await s.assessor.tick();
    assert.deepEqual(s.planStore.get('plan-parser'), before);
    assert.equal(s.store.get(s.job.id).state, 'awaiting-orchestrator');
    assert.equal(s.events.some((e) => e.type === 'worker.done'), false);
  });
}

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readRunStatus } from '../src/completion.mjs';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { createPlanStore, cancelPlan } from '../src/plan.mjs';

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
  const events = [];
  const overrides = {
    store, planStore, exec: f.exec, now: () => NOW,
    readCaps: () => ({ agents: [] }), readRegistrySnapshot: () => null,
    readEvents: () => [], readFleet: () => ({ ok: false }),
    assess: async () => ({ ok: true, outcome: 'accept' }),
    record: (e) => { events.push(e); return {}; }, inbox: () => {}, routingLog: () => {}
  };
  const assessor = createAssessor(overrides);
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
  return { ...f, store, planStore, assessor, overrides, events, job };
}

test('readRunStatus matches an exact branch and parses status and a bounded log tail', async (t) => {
  const f = fixture(t, `agent=codex state=done base=abc exit=0 started=earlier finished=${FINISHED} commits=2`);
  fs.writeFileSync(path.join(f.worktree, '.agent.log'), Array.from({ length: 300 }, (_, i) => `line ${i}`).join('\n') + '\n');
  const result = await readRunStatus(f.root, BRANCH, { exec: f.exec });
  assert.deepEqual({ ...result, logTail: null }, { state: 'done', exit: 0, commits: 2, finished: FINISHED, logTail: null });
  assert.match(result.logTail, /line 299/);
  assert.doesNotMatch(result.logTail, /line 0\n/);
  assert.ok(Buffer.byteLength(result.logTail) <= 16384);
  assert.equal(await readRunStatus(f.root, 'codex/parser', { exec: f.exec }), null);
});

test('running and setup-failed statuses preserve absent numbers as unknown', async (t) => {
  const f = fixture(t, 'state=running agent=codex started=earlier');
  assert.deepEqual(await readRunStatus(f.root, BRANCH, { exec: f.exec }), {
    state: 'running', exit: null, commits: null, finished: null, logTail: ''
  });
  f.writeStatus('state=setup-failed agent=codex started=earlier');
  assert.deepEqual(await readRunStatus(f.root, BRANCH, { exec: f.exec }), {
    state: 'setup-failed', exit: null, commits: null, finished: null, logTail: ''
  });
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
    await createAssessor(s.overrides).tick();
    assert.equal(s.events.filter((e) => e.type === 'worker.done').length, 1);
    const done = s.events.find((e) => e.type === 'worker.done');
    assert.equal(done.from, 'codex');
    assert.equal(done.to, 'hermes');
    assert.equal(done.data.branch, BRANCH);
    assert.equal(done.data.commits, 2);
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

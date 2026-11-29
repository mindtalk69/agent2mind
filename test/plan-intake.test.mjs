import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { authorizePlan, createPlanStore } from '../src/plan.mjs';
import { createAssessmentStore, normalizeTaskPackage } from '../src/assessment.mjs';
import { planTaskPackage, readyPlanTasks, submitReadyPlanTasks } from '../src/plan-intake.mjs';

const NOW = Date.parse('2026-11-29T10:00:00Z');

function task(id, overrides = {}) {
  return {
    id, objective: `Implement ${id}`, deliverable: `Working ${id}`,
    acceptance: [`${id} passes its checks`], files: [`src/${id}.mjs`],
    verify: `node --check src/${id}.mjs`, taskType: 'core', capabilities: ['core'],
    routine: true, ...overrides
  };
}

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-plan-intake-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const planStore = createPlanStore({ file: path.join(dir, 'plans.jsonl') });
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const briefDir = path.join(dir, 'briefs');
  const calls = [];
  const submit = (pkg, options) => {
    calls.push({ pkg, options });
    return { ok: true, ...store.submit(normalizeTaskPackage(pkg).task, { now: NOW }) };
  };
  const run = (overrides = {}) => submitReadyPlanTasks({
    planStore, store, submit, briefDir, now: () => NOW, ...overrides
  });
  const save = (tasks, id = 'plan-example', revision = 1) => {
    const plan = authorizePlan({ id, revision, project: 'example', projectRoot: dir,
      objective: 'Complete the example', state: 'ready', tasks }, { at: NOW });
    assert.equal(plan.ok, true);
    return planStore.put(plan.plan);
  };
  return { dir, planStore, store, briefDir, calls, run, save };
}

test('submits A first and releases B only after plan acceptance of A', async (t) => {
  const s = setup(t);
  const plan = s.save([task('A'), task('B', { state: 'ready', dependsOn: ['A'] })]);
  assert.deepEqual(readyPlanTasks(plan, []).map(({ id }) => id), ['A']);
  const first = await s.run();
  const [a] = s.store.list();
  assert.deepEqual(first, { submitted: [a.id], skipped: [] });
  assert.deepEqual(await s.run(), { submitted: [], skipped: [] });
  s.planStore.update(plan.id, (current) => {
    current.state = 'executing';
    current.tasks[0].state = 'accepted';
    return current;
  });
  const second = await s.run();
  const [, b] = s.store.list();
  assert.deepEqual(second, { submitted: [b.id], skipped: [] });
  assert.deepEqual(s.calls.map(({ pkg }) => pkg.planTaskId), ['A', 'B']);
  assert.deepEqual(s.calls[1].pkg.dependsOn, ['A']);
});

test('honors plan state, authorization revision, blocking findings and the task gate', async (t) => {
  const s = setup(t);
  const authorized = s.save([task('A')]);
  const cases = [
    { state: 'draft' },
    { state: 'needs-revision' },
    { findings: [{ severity: 'blocking', code: 'open' }] },
    { tasks: [task('A', { state: 'ready', revalidationRequired: true })] },
    { tasks: [task('A', { state: 'running' })] },
    { tasks: [task('A', { state: 'ready', dependsOn: ['unknown'] })] },
    { revision: 2 }
  ];
  for (const changes of cases) {
    const plan = { ...authorized, ...changes };
    assert.deepEqual(readyPlanTasks(plan, []), [], JSON.stringify(changes));
    s.planStore.put(plan);
    assert.deepEqual(await s.run(), { submitted: [], skipped: [] });
  }
  assert.deepEqual(s.calls, []);
});

test('deduplicates live jobs by plan and task across revisions and retries cancelled or superseded jobs', async (t) => {
  const s = setup(t);
  const plan = s.save([task('A')]);
  await s.run();
  const [job] = s.store.list();
  for (const state of ['queued', 'running', 'dispatched', 'awaiting-retry']) {
    assert.deepEqual(readyPlanTasks(plan, [{ ...job, state }]), []);
  }
  for (const changes of [{ planId: 'other' }, { planTaskId: 'other' }]) {
    assert.deepEqual(readyPlanTasks(plan, [{ ...job, task: { ...job.task, ...changes } }]), plan.tasks);
  }
  assert.deepEqual(readyPlanTasks(plan, [{ ...job, task: { ...job.task, planRevision: 2 } }]), []);
  for (const state of ['cancelled', 'superseded']) {
    s.store.put({ ...job, state });
    assert.deepEqual(await s.run(), { submitted: [job.id], skipped: [] });
  }
  assert.equal(s.calls.length, 3);
});

test('holds intake while the task has an active or held job', async (t) => {
  const s = setup(t);
  const plan = s.save([task('A')]);
  await s.run();
  const [job] = s.store.list();
  const states = ['blocked', 'needs-clarification', 'awaiting-orchestrator',
    'dispatch-unknown', 'dispatched', 'verifying', 'awaiting-retry'];
  for (const state of states) {
    s.store.put({ ...job, state });
    assert.deepEqual(readyPlanTasks(plan, s.store.list()), [], state);
    assert.deepEqual((await s.run()).submitted, [], state);
  }

  const amended = s.save([task('A')], plan.id, 2);
  for (const state of states) {
    s.store.put({ ...job, state });
    assert.deepEqual(await s.run(), { submitted: [], skipped: [
      { planId: plan.id, taskId: 'A', reason: `previous attempt still active (${job.id}, ${state}, r1)` }
    ] }, state);
    assert.deepEqual(readyPlanTasks(amended, s.store.list()), [], state);
  }
  assert.equal(s.calls.length, 1);
  assert.deepEqual(fs.readdirSync(s.briefDir), [`${plan.id}-A-r1.md`]);
});

test('submits the new revision after the previous job becomes final', async (t) => {
  for (const state of ['cancelled', 'superseded', 'accepted']) {
    await t.test(state, async (t) => {
      const s = setup(t);
      const plan = s.save([task('A')]);
      await s.run();
      const [job] = s.store.list();
      s.store.put({ ...job, state: 'dispatched' });
      const amended = s.save([task('A')], plan.id, 2);
      assert.deepEqual(readyPlanTasks(amended, s.store.list()), []);

      s.store.put({ ...job, state });
      assert.deepEqual(readyPlanTasks(amended, s.store.list()), amended.tasks);
      const result = await s.run();
      const [, next] = s.store.list();
      assert.deepEqual(result, { submitted: [next.id], skipped: [] });
      assert.equal(next.task.planRevision, 2);
    });
  }
});

test('keeps same-named tasks from different plans in separate Hermes jobs', async (t) => {
  const s = setup(t);
  s.save([task('A')], 'plan-one');
  s.save([task('A')], 'plan-two');
  assert.equal((await s.run()).submitted.length, 2);
  assert.deepEqual(s.store.list().map(({ state }) => state), ['queued', 'queued']);
});

test('leaves reviewer-gate tasks to the review gate', async (t) => {
  const s = setup(t);
  s.save([task('A', { state: 'accepted' }),
    task('review:A', { origin: 'reviewer-gate', dependsOn: ['A'], taskType: 'review' })]);
  assert.deepEqual(await s.run(), { submitted: [], skipped: [] });
  assert.deepEqual(s.calls, []);
});

test('reports missing fields without writing a brief or submitting the task', async (t) => {
  const s = setup(t);
  const plan = s.save([task('A', { verify: '' }), task('B', { deliverable: '' })]);
  assert.deepEqual(readyPlanTasks(plan, []).map(({ id }) => id), ['B']);
  assert.deepEqual(planTaskPackage(plan, plan.tasks[0], s), { ok: false, missing: ['verify'] });
  assert.deepEqual(await s.run(), { submitted: [], skipped: [
    { planId: plan.id, taskId: 'A', reason: 'missing: verify' },
    { planId: plan.id, taskId: 'B', reason: 'missing: deliverable' }
  ] });
  assert.equal(fs.existsSync(s.briefDir), false);
  assert.deepEqual(s.calls, []);
});

test('submits a valid package and writes a private brief with the required sections', async (t) => {
  const s = setup(t);
  const plan = s.save([task('A', { permissions: ['workspace-write'] })]);
  await s.run();
  const [{ pkg, options }] = s.calls;
  assert.deepEqual(options, { channel: 'local' });
  const { task: normalized, missing, authorized } = normalizeTaskPackage(pkg);
  assert.deepEqual(missing, []);
  assert.equal(authorized, true);
  assert.equal(normalized.project, plan.project);
  assert.equal(normalized.projectRoot, plan.projectRoot);
  assert.equal(normalized.planId, plan.id);
  assert.equal(normalized.planTaskId, 'A');
  assert.equal(normalized.planRevision, plan.revision);
  assert.equal(normalized.routine, true);
  assert.deepEqual(normalized.permissions, ['workspace-write']);
  assert.deepEqual(pkg.authorization, { by: plan.authorization.by, dispatch: true,
    at: plan.authorization.at, note: `plan ${plan.id} r${plan.revision}` });
  assert.equal(pkg.brief, path.join(s.briefDir, `${plan.id}-A-r${plan.revision}.md`));
  assert.equal(fs.statSync(s.briefDir).mode & 0o777, 0o700);
  assert.equal(fs.statSync(pkg.brief).mode & 0o777, 0o600);
  const brief = fs.readFileSync(pkg.brief, 'utf8');
  assert.match(brief, /## Goal\nImplement A/);
  assert.match(brief, /^Files:\n- src\/A\.mjs$/m);
  assert.match(brief, /## Acceptance criteria\n- \[ \] A passes its checks/);
  assert.match(brief, /## How to verify\n```bash\nnode --check src\/A\.mjs\n```/);
});

test('reports submit failures and continues to the next task', async (t) => {
  const s = setup(t);
  const plan = s.save([task('A'), task('B'), task('C')]);
  const result = await s.run({ submit(pkg) {
    if (pkg.planTaskId === 'A') throw new Error('store locked');
    if (pkg.planTaskId === 'B') return { ok: false, error: 'not_authorized' };
    return { ok: true, job: { id: 'job-C' } };
  } });
  assert.deepEqual(result, { submitted: ['job-C'], skipped: [
    { planId: plan.id, taskId: 'A', reason: 'store locked' },
    { planId: plan.id, taskId: 'B', reason: 'not_authorized' }
  ] });
});

test('rejects unsafe brief filenames and continues to the next task', async (t) => {
  const s = setup(t);
  const plan = s.save([task('../outside'), task('A')]);
  const result = await s.run();
  assert.equal(result.submitted.length, 1);
  assert.deepEqual(result.skipped, [{ planId: plan.id, taskId: '../outside',
    reason: 'invalid plan id, task id, or revision for a brief filename' }]);
  assert.deepEqual(fs.readdirSync(s.briefDir), [`${plan.id}-A-r1.md`]);
});

test('preserves the submitted brief when another plan task has the same filename', async (t) => {
  const s = setup(t);
  s.save([task('C')], 'plan-A-B');
  s.save([task('B-C')], 'plan-A');
  const result = await s.run();
  assert.equal(result.submitted.length, 1);
  assert.equal(result.skipped.length, 1);
  assert.equal(result.skipped[0].taskId, 'B-C');
  assert.match(result.skipped[0].reason, /brief already exists/);
  const [{ pkg }] = s.calls;
  assert.match(fs.readFileSync(pkg.brief, 'utf8'), /## Goal\nImplement C/);
});

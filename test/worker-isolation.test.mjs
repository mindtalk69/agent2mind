import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAdapter, registerAdapter } from '../src/runtime-adapter.mjs';
import { workerScope, defaultDispatch, cancelDispatch } from '../src/runtimes/agent-dispatch.mjs';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';

const BIN = fileURLToPath(new URL('../bin/agent-project', import.meta.url));

test('workerScope builds documented argv, unit name and env, and returns null when prerequisites are missing', () => {
  const scope = workerScope({
    branch: 'agent/codex/fix-bug',
    uid: 999,
    which: (bin) => (bin === 'systemd-run' ? '/usr/bin/systemd-run' : null),
    exists: (dir) => dir === '/run/user/999'
  });
  assert.deepEqual(scope, {
    unit: 'a2m-worker-agent-codex-fix-bug.scope',
    argv: [
      'systemd-run', '--user', '--scope', '--quiet', '--collect',
      '--unit', 'a2m-worker-agent-codex-fix-bug.scope', '--'
    ],
    env: { XDG_RUNTIME_DIR: '/run/user/999' }
  });

  // Slug cases: slashes, spaces, disallowed chars, allowed chars, and 200-char cap.
  const spaced = workerScope({
    branch: 'feat / my_branch.1:v2@main',
    runtimeDir: '/run/user/1000',
    which: () => '/usr/bin/systemd-run',
    exists: () => true
  });
  assert.equal(spaced.unit, 'a2m-worker-feat---my_branch.1-v2-main.scope');
  assert.equal(spaced.env.XDG_RUNTIME_DIR, '/run/user/1000');

  const longBranch = `agent/codex/${'x'.repeat(250)}`;
  const capped = workerScope({
    branch: longBranch,
    uid: 999,
    which: () => '/usr/bin/systemd-run',
    exists: () => true
  });
  const expectedSlug = `agent-codex-${'x'.repeat(250)}`.slice(0, 200);
  assert.equal(capped.unit, `a2m-worker-${expectedSlug}.scope`);
  assert.equal(capped.unit.length, 'a2m-worker-'.length + 200 + '.scope'.length);

  // Missing systemd-run or runtimeDir returns null.
  assert.equal(workerScope({
    branch: 'agent/codex/x',
    uid: 999,
    which: () => null,
    exists: () => true
  }), null);
  assert.equal(workerScope({
    branch: 'agent/codex/x',
    uid: 999,
    which: () => '/usr/bin/systemd-run',
    exists: () => false
  }), null);
  assert.equal(workerScope({
    branch: 'agent/codex/x',
    uid: null,
    runtimeDir: null,
    which: () => '/usr/bin/systemd-run',
    exists: () => true
  }), null);
});

test('defaultDispatch prefixes argv when a scope exists on both sync and exec paths', async () => {
  const task = { id: 'scope-task', projectRoot: '/tmp/proj', brief: '/tmp/proj/tasks/t.md' };
  const lane = { agent: 'codex' };
  const job = { id: 'asm-scope-1', run: 1 };
  const branch = 'agent/codex/scope-task';
  const expectedUnit = 'a2m-worker-agent-codex-scope-task.scope';
  const innerArgs = [BIN, '--project', task.projectRoot, '--agent', 'codex', '--brief', task.brief, '--branch', branch, '--bg'];
  const fakeWhich = (bin) => (bin === 'systemd-run' ? '/usr/bin/systemd-run' : null);
  const fakeExists = (dir) => dir === '/run/user/999';

  const syncCalls = [];
  const syncResult = defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists,
    spawn: (cmd, args, opts) => {
      syncCalls.push({ cmd, args, opts });
      return { status: 0, stdout: 'accepted\n', stderr: '' };
    }
  });
  assert.deepEqual(syncResult, { ok: true, branch, detail: 'accepted', scope: expectedUnit });
  assert.equal(syncCalls.length, 1);
  assert.equal(syncCalls[0].cmd, 'systemd-run');
  assert.deepEqual(syncCalls[0].args, [
    '--user', '--scope', '--quiet', '--collect', '--unit', expectedUnit, '--',
    process.execPath, ...innerArgs
  ]);
  assert.equal(syncCalls[0].opts.env.XDG_RUNTIME_DIR, '/run/user/999');
  assert.equal(syncCalls[0].opts.env.A2M_ASSESSMENT_ID, 'asm-scope-1');

  const execCalls = [];
  const asyncResult = await defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists,
    exec: async (cmd, args, opts) => {
      execCalls.push({ cmd, args, opts });
      return { stdout: 'accepted\n' };
    }
  });
  assert.deepEqual(asyncResult, { ok: true, branch, detail: 'accepted', scope: expectedUnit });
  assert.equal(execCalls.length, 1);
  assert.equal(execCalls[0].cmd, 'systemd-run');
  assert.deepEqual(execCalls[0].args, syncCalls[0].args);
  assert.equal(execCalls[0].opts.env.XDG_RUNTIME_DIR, '/run/user/999');
  assert.equal(execCalls[0].opts.env.A2M_ASSESSMENT_ID, 'asm-scope-1');
});

test('defaultDispatch falls back once with isolation none when scoped spawn fails with a systemd error', async () => {
  const task = { id: 'fallback-task', projectRoot: '/tmp/proj', brief: '/tmp/proj/tasks/t.md' };
  const lane = { agent: 'codex' };
  const job = { id: 'asm-fallback-1', run: 1 };
  const branch = 'agent/codex/fallback-task';
  const fakeWhich = () => '/usr/bin/systemd-run';
  const fakeExists = () => true;

  const syncCalls = [];
  const syncFallback = defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists,
    spawn: (cmd, args, opts) => {
      syncCalls.push({ cmd, args, opts });
      if (syncCalls.length === 1) {
        return { status: 1, stdout: '', stderr: 'Failed to connect to user scope bus: No medium found\nsecond line' };
      }
      return { status: 0, stdout: 'started\n', stderr: '' };
    }
  });
  assert.equal(syncCalls.length, 2);
  assert.equal(syncCalls[0].cmd, 'systemd-run');
  assert.equal(syncCalls[1].cmd, process.execPath);
  assert.equal(syncCalls[1].opts.env.A2M_ASSESSMENT_ID, 'asm-fallback-1');
  assert.deepEqual(syncFallback, {
    ok: true,
    branch,
    detail: 'started',
    isolation: 'none',
    reason: 'Failed to connect to user scope bus: No medium found'
  });

  const execCalls = [];
  const asyncFallback = await defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists,
    exec: async (cmd, args, opts) => {
      execCalls.push({ cmd, args, opts });
      if (execCalls.length === 1) {
        throw Object.assign(new Error('Command failed'), {
          code: 1,
          stderr: 'systemd-run: Failed to start transient scope unit\nmore'
        });
      }
      return { stdout: 'started\n' };
    }
  });
  assert.equal(execCalls.length, 2);
  assert.equal(execCalls[0].cmd, 'systemd-run');
  assert.equal(execCalls[1].cmd, process.execPath);
  assert.deepEqual(asyncFallback, {
    ok: true,
    branch,
    detail: 'started',
    isolation: 'none',
    reason: 'systemd-run: Failed to start transient scope unit'
  });

  // A non-systemd worker failure does not retry without scope.
  const workerErrCalls = [];
  const noRetry = defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists,
    spawn: (cmd, args) => {
      workerErrCalls.push({ cmd, args });
      return { status: 1, stdout: '', stderr: 'agent-project: unknown agent' };
    }
  });
  assert.equal(workerErrCalls.length, 1);
  assert.equal(noRetry.ok, false);
  assert.equal(noRetry.error, 'exit_1');
  assert.equal(noRetry.isolation, undefined);
});

test('cancelDispatch runs systemctl --user stop when scope is recorded and returns not_supported without one', async () => {
  assert.deepEqual(cancelDispatch({}), {
    ok: false,
    error: 'not_supported',
    detail: 'agent-dispatch has no cancel; use agent-dispatch clean'
  });
  assert.deepEqual(cancelDispatch({ job: { steps: { dispatch: { branch: 'agent/codex/x' } } } }), {
    ok: false,
    error: 'not_supported',
    detail: 'agent-dispatch has no cancel; use agent-dispatch clean'
  });

  const calls = [];
  const okResult = cancelDispatch({
    job: { steps: { dispatch: { scope: 'a2m-worker-agent-codex-x.scope' } } },
    uid: 999,
    spawn: (cmd, args, opts) => {
      calls.push({ cmd, args, opts });
      return { status: 0, stdout: '', stderr: '' };
    }
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'systemctl');
  assert.deepEqual(calls[0].args, ['--user', 'stop', 'a2m-worker-agent-codex-x.scope']);
  assert.equal(calls[0].opts.env.XDG_RUNTIME_DIR, '/run/user/999');
  assert.deepEqual(okResult, { ok: true, detail: 'stopped a2m-worker-agent-codex-x.scope' });

  const failResult = await cancelDispatch({
    job: { steps: { dispatch: { scope: 'a2m-worker-agent-codex-missing.scope' } } },
    uid: 999,
    exec: async () => {
      throw Object.assign(new Error('failed'), {
        code: 5,
        stderr: 'Unit a2m-worker-agent-codex-missing.scope not loaded.'
      });
    }
  });
  assert.deepEqual(failResult, {
    ok: false,
    detail: 'Unit a2m-worker-agent-codex-missing.scope not loaded.'
  });
});

function assessmentFixture(t, { runtime = 'agent-dispatch', dispatchResult = null } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-isolation-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const agent = {
    id: 'codex', enabled: true, ready: true, dispatchable: true,
    currentModel: 'test-model', models: [{ id: 'test-model', available: true }]
  };
  const events = [];
  const assessor = createAssessor({
    store,
    cache: createEvidenceCache({ file: null }),
    readCaps: () => ({ generatedAt: new Date().toISOString(), agents: [agent] }),
    readFleet: () => ({
      ok: true,
      assignmentSource: 'local',
      policy: { exclude: [] },
      lanes: [{ agent: agent.id, lane: 'core', model: agent.currentModel, runtime }]
    }),
    readRegistrySnapshot: () => null,
    readEvents: () => [],
    record: (e) => { events.push(e); return { event: e }; },
    inbox: () => {},
    aa: async () => ({ ok: false, error: 'test' }),
    modelgrep: async () => ({ ok: false, error: 'test' }),
    ranking: async () => ({ ok: false, error: 'test' }),
    assess: async () => ({ ok: true, outcome: 'accept' }),
    dispatch: dispatchResult ? async () => dispatchResult : undefined
  });
  return { dir, store, assessor, events };
}

let customRuntimeSeq = 0;
function registerTestRuntime({ cancel }) {
  const id = `test-isolation-runtime-${++customRuntimeSeq}`;
  registerAdapter({
    id,
    async dispatch() { return { ok: true, branch: 'agent/codex/test', scope: 'a2m-worker-test.scope' }; },
    async status() { return { state: 'running' }; },
    cancel
  });
  return id;
}

test('assessor stores scope from dispatch result and decide cancel stops active jobs and records cancelStop', async (t) => {
  const scope = 'a2m-worker-agent-codex-scoped-job.scope';
  const f = assessmentFixture(t, { dispatchResult: { ok: true, branch: 'agent/codex/scoped-job', scope } });
  const { job } = f.assessor.submit({
    id: 'scoped-job', project: 'test', projectRoot: f.dir, objective: 'test scope persistence',
    deliverable: 'module', acceptance: ['tests pass'], files: ['src/a.mjs'], verify: 'npm test',
    taskType: 'core', brief: path.join(f.dir, 'brief.md'),
    authorization: { by: 'claude', dispatch: true }
  });
  const ran = await f.assessor.run(job.id);
  assert.equal(ran.job.state, 'dispatched');
  assert.equal(ran.job.steps.dispatch.branch, 'agent/codex/scoped-job');
  assert.equal(ran.job.steps.dispatch.scope, scope);

  for (const activeState of ['dispatched', 'running', 'verifying']) {
    const cancelCalls = [];
    const runtime = registerTestRuntime({
      cancel: ({ job: cancelledJob, branch }) => {
        cancelCalls.push({ id: cancelledJob.id, branch, scope: cancelledJob.steps.dispatch?.scope });
        return { ok: true, detail: `stopped ${cancelledJob.steps.dispatch?.scope}` };
      }
    });
    const jobId = `asm-active-${activeState}`;
    f.store.put({
      id: jobId, taskId: activeState, run: 1, state: activeState, lease: null,
      task: { id: activeState, objective: 'test', projectRoot: f.dir },
      steps: { dispatch: { status: 'acknowledged', agent: 'codex', branch: 'agent/codex/x', runtime, scope } }
    });

    const decided = f.assessor.decide({ assessmentId: jobId, decision: 'cancel', by: 'claude' });
    assert.equal(decided.ok, true);
    assert.equal(decided.job.state, 'cancelled');
    assert.equal(cancelCalls.length, 1);
    assert.deepEqual(cancelCalls[0], { id: jobId, branch: 'agent/codex/x', scope });
    const persisted = f.store.get(jobId);
    assert.equal(persisted.steps.cancelStop.ok, true);
    assert.equal(persisted.steps.cancelStop.detail, `stopped ${scope}`);
    assert.ok(persisted.steps.cancelStop.at);

    // Repeating cancel on an already-cancelled job does not call adapter.cancel again.
    const second = f.assessor.decide({ assessmentId: jobId, decision: 'cancel', by: 'claude' });
    assert.equal(second.ok, true);
    assert.equal(cancelCalls.length, 1);
  }
});

test('decide cancel succeeds with state cancelled even when adapter cancel fails or rejects', async (t) => {
  const f = assessmentFixture(t);

  // Case 1: synchronous { ok: false, detail }
  const failRuntime = registerTestRuntime({
    cancel: () => ({ ok: false, detail: 'systemctl unit not found' })
  });
  f.store.put({
    id: 'asm-stop-fail-sync', taskId: 'fail-sync', run: 1, state: 'running', lease: null,
    task: { id: 'fail-sync', objective: 'test', projectRoot: f.dir },
    steps: { dispatch: { status: 'acknowledged', agent: 'codex', branch: 'agent/codex/fail', runtime: failRuntime, scope: 'a2m-worker-fail.scope' } }
  });
  const r1 = f.assessor.decide({ assessmentId: 'asm-stop-fail-sync', decision: 'cancel', by: 'claude' });
  assert.equal(r1.ok, true);
  assert.equal(r1.job.state, 'cancelled');
  assert.equal(f.store.get('asm-stop-fail-sync').steps.cancelStop.ok, false);
  assert.equal(f.store.get('asm-stop-fail-sync').steps.cancelStop.detail, 'systemctl unit not found');

  // Case 2: synchronous throw
  const throwRuntime = registerTestRuntime({
    cancel: () => { throw new Error('dbus unreachable'); }
  });
  f.store.put({
    id: 'asm-stop-throw', taskId: 'fail-throw', run: 1, state: 'dispatched', lease: null,
    task: { id: 'fail-throw', objective: 'test', projectRoot: f.dir },
    steps: { dispatch: { status: 'acknowledged', agent: 'codex', branch: 'agent/codex/throw', runtime: throwRuntime } }
  });
  const r2 = f.assessor.decide({ assessmentId: 'asm-stop-throw', decision: 'cancel', by: 'claude' });
  assert.equal(r2.ok, true);
  assert.equal(r2.job.state, 'cancelled');
  assert.equal(f.store.get('asm-stop-throw').steps.cancelStop.ok, false);
  assert.equal(f.store.get('asm-stop-throw').steps.cancelStop.detail, 'dbus unreachable');

  // Case 3: async rejection
  const rejectRuntime = registerTestRuntime({
    async cancel() { throw new Error('async stop failed'); }
  });
  f.store.put({
    id: 'asm-stop-reject', taskId: 'fail-reject', run: 1, state: 'verifying', lease: null,
    task: { id: 'fail-reject', objective: 'test', projectRoot: f.dir },
    steps: { dispatch: { status: 'acknowledged', agent: 'codex', branch: 'agent/codex/reject', runtime: rejectRuntime } }
  });
  const r3 = f.assessor.decide({ assessmentId: 'asm-stop-reject', decision: 'cancel', by: 'claude' });
  assert.equal(r3.ok, true);
  assert.equal(r3.job.state, 'cancelled');
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(f.store.get('asm-stop-reject').steps.cancelStop.ok, false);
  assert.equal(f.store.get('asm-stop-reject').steps.cancelStop.detail, 'async stop failed');

  // Case 4: assessment_changed guard still rejects without calling adapter.cancel
  let calledOnGuard = 0;
  const guardRuntime = registerTestRuntime({
    cancel: () => { calledOnGuard += 1; return { ok: true }; }
  });
  f.store.put({
    id: 'asm-guard', taskId: 'guard', run: 1, state: 'dispatched', lease: null,
    task: { id: 'guard', objective: 'test', projectRoot: f.dir },
    steps: { dispatch: { status: 'acknowledged', agent: 'codex', branch: 'agent/codex/guard', runtime: guardRuntime } }
  });
  const r4 = f.assessor.decide({ assessmentId: 'asm-guard', decision: 'cancel', by: 'claude' }, { ifCurrent: () => false });
  assert.deepEqual(r4, { ok: false, error: 'assessment_changed' });
  assert.equal(calledOnGuard, 0);
  assert.equal(f.store.get('asm-guard').state, 'dispatched');
  assert.equal(getAdapter({ runtime: guardRuntime }).id, guardRuntime);
});

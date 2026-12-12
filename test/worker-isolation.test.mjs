import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAdapter, registerAdapter } from '../src/runtime-adapter.mjs';
import {
  workerScope,
  probeWorkerScope,
  resetWorkerScopeProbeCache,
  defaultDispatch,
  cancelDispatch
} from '../src/runtimes/agent-dispatch.mjs';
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

test('defaultDispatch prefixes argv when probe succeeds on both sync and exec paths', async () => {
  const task = { id: 'scope-task', projectRoot: '/tmp/proj', brief: '/tmp/proj/tasks/t.md' };
  const lane = { agent: 'codex' };
  const job = { id: 'asm-scope-1', run: 1 };
  const branch = 'agent/codex/scope-task';
  const now = () => 1700000000000;
  const expectedScope = workerScope({ branch, job, now, uid: 999, which: () => '/usr/bin/systemd-run', exists: () => true });
  const expectedUnit = expectedScope.unit;
  const innerArgs = [BIN, '--project', task.projectRoot, '--agent', 'codex', '--brief', task.brief, '--branch', branch, '--bg'];
  const fakeWhich = (bin) => (bin === 'systemd-run' ? '/usr/bin/systemd-run' : null);
  const fakeExists = (dir) => dir === '/run/user/999';

  const syncCalls = [];
  const syncResult = defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists, now, probeCache: new Map(),
    spawn: (cmd, args, opts) => {
      syncCalls.push({ cmd, args, opts });
      if (args.at(-1) === 'true') return { status: 0, stdout: '', stderr: '' };
      return { status: 0, stdout: 'accepted\n', stderr: '' };
    }
  });
  assert.deepEqual(syncResult, { ok: true, branch, detail: 'accepted', scope: expectedUnit });
  assert.equal(syncCalls.length, 2);
  assert.equal(syncCalls[0].cmd, 'systemd-run');
  assert.equal(syncCalls[0].args.at(-1), 'true');
  assert.equal(syncCalls[1].cmd, 'systemd-run');
  assert.deepEqual(syncCalls[1].args, [
    '--user', '--scope', '--quiet', '--collect', '--unit', expectedUnit, '--',
    process.execPath, ...innerArgs
  ]);
  assert.equal(syncCalls[1].opts.env.XDG_RUNTIME_DIR, '/run/user/999');
  assert.equal(syncCalls[1].opts.env.A2M_ASSESSMENT_ID, 'asm-scope-1');

  const execCalls = [];
  const asyncResult = await defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists, now, probeCache: new Map(),
    spawn: () => ({ status: 0, stdout: '', stderr: '' }),
    exec: async (cmd, args, opts) => {
      execCalls.push({ cmd, args, opts });
      return { stdout: 'accepted\n' };
    }
  });
  assert.deepEqual(asyncResult, { ok: true, branch, detail: 'accepted', scope: expectedUnit });
  assert.equal(execCalls.length, 1);
  assert.equal(execCalls[0].cmd, 'systemd-run');
  assert.deepEqual(execCalls[0].args, syncCalls[1].args);
  assert.equal(execCalls[0].opts.env.XDG_RUNTIME_DIR, '/run/user/999');
  assert.equal(execCalls[0].opts.env.A2M_ASSESSMENT_ID, 'asm-scope-1');
});

test('probeWorkerScope runs systemd-run probe with 10s timeout, caches 10m, and is resettable', (t) => {
  resetWorkerScopeProbeCache();
  t.after(() => resetWorkerScopeProbeCache());
  let clock = 1000;
  const calls = [];
  const spawn = (cmd, args, opts) => {
    calls.push({ cmd, args, opts });
    return calls.length === 1
      ? { status: 1, stdout: '', stderr: 'Access denied\nmore' }
      : { status: 0, stdout: '', stderr: '' };
  };

  const first = probeWorkerScope({ spawn, env: { XDG_RUNTIME_DIR: '/run/user/999' }, now: () => clock });
  assert.deepEqual(first, { ok: false, reason: 'Access denied' });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cmd, 'systemd-run');
  assert.deepEqual(calls[0].args, [
    '--user', '--scope', '--quiet', '--collect',
    '--unit', `a2m-probe-${process.pid}-1000.scope`, '--', 'true'
  ]);
  assert.equal(calls[0].opts.timeout, 10000);
  assert.equal(calls[0].opts.env.XDG_RUNTIME_DIR, '/run/user/999');

  // Cached within 10 minutes.
  clock += 9 * 60 * 1000;
  const cached = probeWorkerScope({ spawn, env: { XDG_RUNTIME_DIR: '/run/user/999' }, now: () => clock });
  assert.deepEqual(cached, { ok: false, reason: 'Access denied' });
  assert.equal(calls.length, 1);

  // Expires at 10 minutes.
  clock += 60 * 1000;
  const refreshed = probeWorkerScope({ spawn, env: { XDG_RUNTIME_DIR: '/run/user/999' }, now: () => clock });
  assert.deepEqual(refreshed, { ok: true, reason: null });
  assert.equal(calls.length, 2);

  // Explicit reset forces re-probe immediately.
  resetWorkerScopeProbeCache();
  const afterReset = probeWorkerScope({ spawn, env: { XDG_RUNTIME_DIR: '/run/user/999' }, now: () => clock });
  assert.deepEqual(afterReset, { ok: true, reason: null });
  assert.equal(calls.length, 3);
});

test('defaultDispatch runs unscoped with isolation none when probe fails and never uses systemd-run for dispatch', async () => {
  const task = { id: 'probe-fail-task', projectRoot: '/tmp/proj', brief: '/tmp/proj/tasks/t.md' };
  const lane = { agent: 'codex' };
  const job = { id: 'asm-probe-fail', run: 1 };
  const branch = 'agent/codex/probe-fail-task';
  const fakeWhich = () => '/usr/bin/systemd-run';
  const fakeExists = () => true;

  const syncCalls = [];
  const syncResult = defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists, probeCache: new Map(),
    spawn: (cmd, args, opts) => {
      syncCalls.push({ cmd, args, opts });
      if (cmd === 'systemd-run' && args.at(-1) === 'true') {
        return { status: 1, stdout: '', stderr: 'Access denied\nmore' };
      }
      assert.equal(cmd, process.execPath);
      return { status: 0, stdout: 'started\n', stderr: '' };
    }
  });
  assert.equal(syncCalls.length, 2);
  assert.equal(syncCalls[0].args.at(-1), 'true');
  assert.equal(syncCalls[1].cmd, process.execPath);
  assert.deepEqual(syncResult, {
    ok: true,
    branch,
    detail: 'started',
    isolation: 'none',
    reason: 'Access denied'
  });

  const execCalls = [];
  const probeCalls = [];
  const asyncResult = await defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists, probeCache: new Map(),
    spawn: (cmd, args) => {
      probeCalls.push({ cmd, args });
      return { status: 1, stdout: '', stderr: 'Failed to connect to bus' };
    },
    exec: async (cmd, args, opts) => {
      execCalls.push({ cmd, args, opts });
      return { stdout: 'started\n' };
    }
  });
  assert.equal(probeCalls.length, 1);
  assert.equal(execCalls.length, 1);
  assert.equal(execCalls[0].cmd, process.execPath);
  assert.deepEqual(asyncResult, {
    ok: true,
    branch,
    detail: 'started',
    isolation: 'none',
    reason: 'Failed to connect to bus'
  });
});

test('defaultDispatch does not retry when probe succeeds and scoped launcher exits non-zero', async () => {
  const task = { id: 'exit-task', projectRoot: '/tmp/proj', brief: '/tmp/proj/tasks/t.md' };
  const lane = { agent: 'codex' };
  const job = { id: 'asm-exit-1', run: 1 };
  const branch = 'agent/codex/exit-task';
  const fakeWhich = () => '/usr/bin/systemd-run';
  const fakeExists = () => true;

  const syncCalls = [];
  const syncResult = defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists, probeCache: new Map(),
    spawn: (cmd, args) => {
      syncCalls.push({ cmd, args });
      if (args.at(-1) === 'true') return { status: 0, stdout: '', stderr: '' };
      return { status: 1, stdout: '', stderr: 'Failed to connect inside worker' };
    }
  });
  assert.equal(syncCalls.length, 2);
  assert.equal(syncCalls[1].cmd, 'systemd-run');
  assert.deepEqual(syncResult, {
    ok: false,
    error: 'exit_1',
    detail: 'Failed to connect inside worker',
    branch
  });

  const execCalls = [];
  const asyncResult = await defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists, probeCache: new Map(),
    spawn: () => ({ status: 0, stdout: '', stderr: '' }),
    exec: async (cmd, args) => {
      execCalls.push({ cmd, args });
      throw Object.assign(new Error('Command failed'), { code: 1, stderr: 'systemd mentioned by launcher' });
    }
  });
  assert.equal(execCalls.length, 1);
  assert.equal(execCalls[0].cmd, 'systemd-run');
  assert.deepEqual(asyncResult, {
    ok: false,
    error: 'exit_1',
    detail: 'systemd mentioned by launcher',
    branch
  });
});

test('defaultDispatch retries unscoped once with isolation none when scoped spawn hits ENOENT without stdout', async () => {
  const task = { id: 'enoent-task', projectRoot: '/tmp/proj', brief: '/tmp/proj/tasks/t.md' };
  const lane = { agent: 'codex' };
  const job = { id: 'asm-enoent-1', run: 1 };
  const branch = 'agent/codex/enoent-task';
  const fakeWhich = () => '/usr/bin/systemd-run';
  const fakeExists = () => true;

  const syncCalls = [];
  const syncResult = defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists, probeCache: new Map(),
    spawn: (cmd, args) => {
      syncCalls.push({ cmd, args });
      if (args.at(-1) === 'true') return { status: 0, stdout: '', stderr: '' };
      if (cmd === 'systemd-run') {
        return { error: Object.assign(new Error('spawnSync systemd-run ENOENT'), { code: 'ENOENT' }), stdout: '', stderr: '' };
      }
      return { status: 0, stdout: 'started\n', stderr: '' };
    }
  });
  assert.equal(syncCalls.length, 3);
  assert.equal(syncCalls[1].cmd, 'systemd-run');
  assert.equal(syncCalls[2].cmd, process.execPath);
  assert.deepEqual(syncResult, { ok: true, branch, detail: 'started', isolation: 'none' });

  const execCalls = [];
  const asyncResult = await defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists, probeCache: new Map(),
    spawn: () => ({ status: 0, stdout: '', stderr: '' }),
    exec: async (cmd, args) => {
      execCalls.push({ cmd, args });
      if (cmd === 'systemd-run') {
        throw Object.assign(new Error('spawn systemd-run ENOENT'), { code: 'ENOENT' });
      }
      return { stdout: 'started\n' };
    }
  });
  assert.equal(execCalls.length, 2);
  assert.equal(execCalls[0].cmd, 'systemd-run');
  assert.equal(execCalls[1].cmd, process.execPath);
  assert.deepEqual(asyncResult, { ok: true, branch, detail: 'started', isolation: 'none' });

  // A spawn error after stdout was already emitted must not retry.
  const partialCalls = [];
  const partialResult = defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists, probeCache: new Map(),
    spawn: (cmd, args) => {
      partialCalls.push({ cmd, args });
      if (args.at(-1) === 'true') return { status: 0, stdout: '', stderr: '' };
      return { error: Object.assign(new Error('stream error'), { code: 'EIO' }), stdout: 'launched', stderr: '' };
    }
  });
  assert.equal(partialCalls.length, 2);
  assert.equal(partialResult.ok, false);
  assert.equal(partialResult.error, 'EIO');
  assert.equal(partialResult.isolation, undefined);
});

test('two dispatches of the same branch get distinct unit names within the 200-char slug cap', () => {
  const fakeWhich = () => '/usr/bin/systemd-run';
  const fakeExists = () => true;
  const task = { id: 'same-branch', projectRoot: '/tmp/proj', brief: '/tmp/proj/tasks/t.md' };
  const lane = { agent: 'codex' };
  const units = [];
  let clock = 1700000000000;
  for (const job of [{ id: 'asm-1', run: 1 }, { id: 'asm-1', run: 1 }]) {
    clock += 1;
    const res = defaultDispatch({
      task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists, now: () => clock, probeCache: new Map(),
      spawn: (_cmd, args) => {
        if (args.at(-1) === 'true') return { status: 0, stdout: '', stderr: '' };
        return { status: 0, stdout: 'accepted\n', stderr: '' };
      }
    });
    assert.equal(res.ok, true);
    units.push(res.scope);
  }
  assert.notEqual(units[0], units[1]);
  assert.match(units[0], /^a2m-worker-agent-codex-same-branch-1-[0-9a-f]{6}\.scope$/);
  assert.match(units[1], /^a2m-worker-agent-codex-same-branch-1-[0-9a-f]{6}\.scope$/);

  // Long branch keeps unique suffix within the 200-char slug cap.
  const longBranch = `agent/codex/${'z'.repeat(250)}`;
  const s1 = workerScope({ branch: longBranch, job: { id: 'asm-1', run: 1 }, now: () => 100, uid: 999, which: fakeWhich, exists: fakeExists });
  const s2 = workerScope({ branch: longBranch, job: { id: 'asm-2', run: 1 }, now: () => 100, uid: 999, which: fakeWhich, exists: fakeExists });
  assert.notEqual(s1.unit, s2.unit);
  assert.equal(s1.unit.length, 'a2m-worker-'.length + 200 + '.scope'.length);
  assert.equal(s2.unit.length, 'a2m-worker-'.length + 200 + '.scope'.length);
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

  for (const badScope of ['-bad', '--user', 'bad scope', 'bad/scope', '..', 123]) {
    let spawned = false;
    const res = cancelDispatch({
      job: { steps: { dispatch: { scope: badScope } } },
      spawn: () => { spawned = true; return { status: 0 }; }
    });
    assert.equal(spawned, false);
    assert.equal(res.ok, false);
    assert.equal(res.error, 'invalid_scope');
    assert.ok(res.detail);
  }
});

function assessmentFixture(t, { runtime = 'agent-dispatch', dispatchResult = null, dispatch = null } = {}) {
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
    dispatch: dispatch || (dispatchResult ? async () => dispatchResult : undefined)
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
    assert.equal(persisted.steps.cancelStop.pending, false);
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

test('decide cancel while dispatch is requested marks cancelStop pending and stops worker on late ack', async (t) => {
  for (const mode of ['sync', 'async']) {
    await t.test(`${mode} adapter cancel`, async (t) => {
      const scope = `a2m-worker-agent-codex-late-${mode}.scope`;
      const branch = `agent/codex/late-${mode}`;
      const ref = { id: `ref-${mode}` };
      const cancelCalls = [];
      const runtime = registerTestRuntime({
        cancel: ({ task, ref: cancelRef, branch: cancelBranch, job }) => {
          cancelCalls.push({
            taskId: task.id,
            ref: cancelRef,
            branch: cancelBranch,
            status: job.steps.dispatch?.status,
            scope: job.steps.dispatch?.scope
          });
          const outcome = { ok: true, detail: `stopped ${job.steps.dispatch?.scope}` };
          return mode === 'async' ? Promise.resolve(outcome) : outcome;
        }
      });

      const enteredDispatch = Promise.withResolvers();
      const releaseDispatch = Promise.withResolvers();
      const f = assessmentFixture(t, {
        runtime,
        dispatch: async () => {
          enteredDispatch.resolve();
          return releaseDispatch.promise;
        }
      });

      const { job } = f.assessor.submit({
        id: `late-${mode}`, project: 'test', projectRoot: f.dir, objective: 'test late ack stop',
        deliverable: 'module', acceptance: ['tests pass'], files: ['src/a.mjs'], verify: 'npm test',
        taskType: 'core', brief: path.join(f.dir, 'brief.md'),
        authorization: { by: 'claude', dispatch: true }
      });

      const runPromise = f.assessor.run(job.id);
      await enteredDispatch.promise;

      const during = f.store.get(job.id);
      assert.equal(during.steps.dispatch.status, 'requested');

      const cancelled = f.assessor.decide({ assessmentId: job.id, decision: 'cancel', by: 'claude' });
      assert.equal(cancelled.ok, true);
      assert.equal(cancelled.job.state, 'cancelled');
      assert.equal(cancelCalls.length, 0);
      assert.equal(cancelled.job.steps.cancelStop.ok, false);
      assert.equal(cancelled.job.steps.cancelStop.pending, true);
      assert.equal(
        cancelled.job.steps.cancelStop.detail,
        'dispatch pending; worker is stopped when the dispatch is acknowledged'
      );

      releaseDispatch.resolve({ ok: true, branch, ref, scope });
      const finished = await runPromise;
      assert.equal(finished.ok, true);
      assert.equal(finished.job.state, 'cancelled');
      assert.equal(finished.job.steps.dispatch.status, 'acknowledged-after-cancel');
      assert.equal(finished.job.steps.dispatch.scope, scope);

      if (mode === 'async') {
        await new Promise((resolve) => setImmediate(resolve));
      }

      assert.equal(cancelCalls.length, 1);
      assert.deepEqual(cancelCalls[0], {
        taskId: `late-${mode}`,
        ref,
        branch,
        status: 'acknowledged-after-cancel',
        scope
      });

      const persisted = f.store.get(job.id);
      assert.equal(persisted.steps.cancelStop.ok, true);
      assert.equal(persisted.steps.cancelStop.pending, false);
      assert.equal(persisted.steps.cancelStop.detail, `stopped ${scope}`);
      assert.ok(persisted.steps.cancelStop.at);
    });
  }
});

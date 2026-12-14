import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { fileURLToPath } from 'node:url';
import { getAdapter, registerAdapter } from '../src/runtime-adapter.mjs';
import {
  workerScope,
  probeWorkerScope,
  probeWorkerScopeAsync,
  resetWorkerScopeProbeCache,
  defaultDispatch,
  cancelDispatch
} from '../src/runtimes/agent-dispatch.mjs';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import {
  createPlanStore, validatePlan, applyValidation, authorizePlan, authorizeRecovery
} from '../src/plan.mjs';
import { readPinnedRoles } from './helpers/pinned-roles.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const BIN = fileURLToPath(new URL('../bin/agent-project', import.meta.url));

test.beforeEach(() => resetWorkerScopeProbeCache());
test.afterEach(() => resetWorkerScopeProbeCache());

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
  const innerArgs = [BIN, '--project', task.projectRoot, '--agent', 'codex', '--brief', task.brief, '--branch', branch, '--bg'];
  const fakeWhich = (bin) => (bin === 'systemd-run' ? '/usr/bin/systemd-run' : null);
  const fakeExists = (dir) => dir === '/run/user/999';
  const unitRe = /^a2m-worker-agent-codex-scope-task-1-[0-9a-f]{8}\.scope$/;

  const syncCalls = [];
  const syncResult = defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists, now, probeCache: new Map(),
    spawn: (cmd, args, opts) => {
      syncCalls.push({ cmd, args, opts });
      if (args.at(-1) === 'true') return { status: 0, stdout: '', stderr: '' };
      return { status: 0, stdout: 'accepted\n', stderr: '' };
    }
  });
  assert.equal(syncResult.ok, true);
  assert.equal(syncResult.branch, branch);
  assert.equal(syncResult.detail, 'accepted');
  assert.match(syncResult.scope, unitRe);
  assert.equal(syncCalls.length, 2);
  assert.equal(syncCalls[0].cmd, 'systemd-run');
  assert.equal(syncCalls[0].args.at(-1), 'true');
  assert.equal(syncCalls[1].cmd, 'systemd-run');
  assert.deepEqual(syncCalls[1].args, [
    '--user', '--scope', '--quiet', '--collect', '--unit', syncResult.scope, '--',
    process.execPath, ...innerArgs
  ]);
  assert.equal(syncCalls[1].opts.env.XDG_RUNTIME_DIR, '/run/user/999');
  assert.equal(syncCalls[1].opts.env.A2M_ASSESSMENT_ID, 'asm-scope-1');

  const execCalls = [];
  const asyncResult = await defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists, now, probeCache: new Map(),
    exec: async (cmd, args, opts) => {
      execCalls.push({ cmd, args, opts });
      if (args.at(-1) === 'true') return { stdout: '', stderr: '' };
      return { stdout: 'accepted\n' };
    }
  });
  assert.equal(asyncResult.ok, true);
  assert.equal(asyncResult.branch, branch);
  assert.equal(asyncResult.detail, 'accepted');
  assert.match(asyncResult.scope, unitRe);
  assert.notEqual(asyncResult.scope, syncResult.scope);
  assert.equal(execCalls.length, 2);
  assert.equal(execCalls[0].cmd, 'systemd-run');
  assert.equal(execCalls[0].args.at(-1), 'true');
  assert.equal(execCalls[1].cmd, 'systemd-run');
  assert.deepEqual(execCalls[1].args, [
    '--user', '--scope', '--quiet', '--collect', '--unit', asyncResult.scope, '--',
    process.execPath, ...innerArgs
  ]);
  assert.equal(execCalls[1].opts.env.XDG_RUNTIME_DIR, '/run/user/999');
  assert.equal(execCalls[1].opts.env.A2M_ASSESSMENT_ID, 'asm-scope-1');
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
  const asyncResult = await defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists, probeCache: new Map(),
    exec: async (cmd, args, opts) => {
      execCalls.push({ cmd, args, opts });
      if (cmd === 'systemd-run' && args.at(-1) === 'true') {
        throw Object.assign(new Error('Command failed'), { code: 1, stderr: 'Failed to connect to bus' });
      }
      return { stdout: 'started\n' };
    }
  });
  assert.equal(execCalls.length, 2);
  assert.equal(execCalls[0].cmd, 'systemd-run');
  assert.equal(execCalls[0].args.at(-1), 'true');
  assert.equal(execCalls[1].cmd, process.execPath);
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
    exec: async (cmd, args) => {
      execCalls.push({ cmd, args });
      if (cmd === 'systemd-run' && args.at(-1) === 'true') return { stdout: '', stderr: '' };
      throw Object.assign(new Error('Command failed'), { code: 1, stderr: 'systemd mentioned by launcher' });
    }
  });
  assert.equal(execCalls.length, 2);
  assert.equal(execCalls[0].cmd, 'systemd-run');
  assert.equal(execCalls[0].args.at(-1), 'true');
  assert.equal(execCalls[1].cmd, 'systemd-run');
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
  assert.deepEqual(syncResult, {
    ok: true,
    branch,
    detail: 'started',
    isolation: 'none',
    reason: 'spawnSync systemd-run ENOENT'
  });

  const execCalls = [];
  const asyncResult = await defaultDispatch({
    task, lane, job, uid: 999, which: fakeWhich, exists: fakeExists, probeCache: new Map(),
    exec: async (cmd, args) => {
      execCalls.push({ cmd, args });
      if (cmd === 'systemd-run' && args.at(-1) === 'true') return { stdout: '', stderr: '' };
      if (cmd === 'systemd-run') {
        throw Object.assign(new Error('spawn systemd-run ENOENT\nsecond line'), { code: 'ENOENT' });
      }
      return { stdout: 'started\n' };
    }
  });
  assert.equal(execCalls.length, 3);
  assert.equal(execCalls[0].cmd, 'systemd-run');
  assert.equal(execCalls[0].args.at(-1), 'true');
  assert.equal(execCalls[1].cmd, 'systemd-run');
  assert.equal(execCalls[2].cmd, process.execPath);
  assert.deepEqual(asyncResult, {
    ok: true,
    branch,
    detail: 'started',
    isolation: 'none',
    reason: 'spawn systemd-run ENOENT'
  });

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
  assert.match(units[0], /^a2m-worker-agent-codex-same-branch-1-[0-9a-f]{8}\.scope$/);
  assert.match(units[1], /^a2m-worker-agent-codex-same-branch-1-[0-9a-f]{8}\.scope$/);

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

function assessmentFixture(t, { runtime = 'agent-dispatch', dispatchResult = null, dispatch = null, agentOverrides = {} } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-isolation-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const store = createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const planStore = createPlanStore({ file: path.join(dir, 'plans.jsonl') });
  const agent = {
    id: 'codex', enabled: true, ready: true, dispatchable: true,
    currentModel: 'test-model', models: [{ id: 'test-model', available: true }],
    ...agentOverrides
  };
  const events = [];
  const assessor = createTestAssessor({
    readRoles: readPinnedRoles,
    store,
    planStore,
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
  return { dir, store, planStore, agent, assessor, events };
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

test('defaultDispatch with only an exec mock and a forced scope probes via exec and starts no real process', async (t) => {
  for (const method of ['spawn', 'spawnSync', 'execFile', 'execFileSync']) {
    t.mock.method(childProcess, method, () => {
      throw new Error(`unexpected real child process call: ${method}`);
    });
  }
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });

  const forcedScope = {
    unit: 'a2m-worker-forced-scope.scope',
    argv: ['systemd-run', '--user', '--scope', '--quiet', '--collect', '--unit', 'a2m-worker-forced-scope.scope', '--'],
    env: { XDG_RUNTIME_DIR: '/run/user/999' }
  };
  const execCalls = [];
  const res = await defaultDispatch({
    task: { id: 'exec-guard', projectRoot: '/tmp/proj', brief: '/tmp/proj/tasks/t.md' },
    lane: { agent: 'codex' },
    job: { id: 'asm-exec-guard', run: 1 },
    scope: forcedScope,
    probeCache: new Map(),
    exec: async (cmd, args, opts) => {
      execCalls.push({ cmd, args, opts });
      return args.at(-1) === 'true' ? { stdout: '', stderr: '' } : { stdout: 'accepted\n' };
    }
  });

  assert.deepEqual(res, {
    ok: true,
    branch: 'agent/codex/exec-guard',
    detail: 'accepted',
    scope: forcedScope.unit
  });
  assert.equal(execCalls.length, 2);
  assert.equal(execCalls[0].cmd, 'systemd-run');
  assert.deepEqual(execCalls[0].args.slice(-2), ['--', 'true']);
  assert.equal(execCalls[1].cmd, 'systemd-run');
  assert.ok(execCalls[1].args.includes(forcedScope.unit));
});

test('workerScope gives distinct units for two calls with the same job and same fixed clock', () => {
  const opts = {
    branch: 'agent/codex/same-job',
    job: { id: 'asm-fixed', run: 1 },
    now: () => 1700000000000,
    uid: 999,
    which: () => '/usr/bin/systemd-run',
    exists: () => true
  };
  const first = workerScope(opts);
  const second = workerScope(opts);
  assert.notEqual(first.unit, second.unit);
  assert.match(first.unit, /^a2m-worker-agent-codex-same-job-1-[0-9a-f]{8}\.scope$/);
  assert.match(second.unit, /^a2m-worker-agent-codex-same-job-1-[0-9a-f]{8}\.scope$/);
});

test('probeWorkerScope and probeWorkerScopeAsync rethrow runner errors without caching', async () => {
  const syncCache = new Map();
  let syncAttempts = 0;
  assert.throws(() => probeWorkerScope({
    cache: syncCache,
    now: () => 1000,
    env: { XDG_RUNTIME_DIR: '/run/user/999' },
    spawn: () => {
      syncAttempts += 1;
      assert.fail('sync mock assertion');
    }
  }), { code: 'ERR_ASSERTION' });
  assert.equal(syncCache.size, 0);
  const syncRecovered = probeWorkerScope({
    cache: syncCache,
    now: () => 1000,
    env: { XDG_RUNTIME_DIR: '/run/user/999' },
    spawn: () => {
      syncAttempts += 1;
      return { status: 0, stdout: '', stderr: '' };
    }
  });
  assert.deepEqual(syncRecovered, { ok: true, reason: null });
  assert.equal(syncAttempts, 2);

  const asyncCache = new Map();
  let asyncAttempts = 0;
  await assert.rejects(() => probeWorkerScopeAsync({
    cache: asyncCache,
    now: () => 2000,
    env: { XDG_RUNTIME_DIR: '/run/user/999' },
    exec: async () => {
      asyncAttempts += 1;
      assert.fail('async mock assertion');
    }
  }), { code: 'ERR_ASSERTION' });
  assert.equal(asyncCache.size, 0);

  await assert.rejects(() => probeWorkerScopeAsync({
    cache: asyncCache,
    now: () => 2000,
    env: { XDG_RUNTIME_DIR: '/run/user/999' },
    exec: async () => {
      asyncAttempts += 1;
      throw new Error('unexpected runner error');
    }
  }), { message: 'unexpected runner error' });
  assert.equal(asyncCache.size, 0);

  const asyncRecovered = await probeWorkerScopeAsync({
    cache: asyncCache,
    now: () => 2000,
    env: { XDG_RUNTIME_DIR: '/run/user/999' },
    exec: async () => {
      asyncAttempts += 1;
      return { stdout: '', stderr: '' };
    }
  });
  assert.deepEqual(asyncRecovered, { ok: true, reason: null });
  assert.equal(asyncAttempts, 3);

  // An assertion error during scoped dispatch must propagate rather than triggering unscoped fallback.
  let dispatchCalls = 0;
  await assert.rejects(() => defaultDispatch({
    task: { id: 'assert-dispatch', projectRoot: '/tmp/proj', brief: '/tmp/proj/tasks/t.md' },
    lane: { agent: 'codex' },
    job: { id: 'asm-assert', run: 1 },
    uid: 999,
    which: () => '/usr/bin/systemd-run',
    exists: () => true,
    probeCache: new Map(),
    exec: async (_cmd, args) => {
      dispatchCalls += 1;
      if (args.at(-1) === 'true') return { stdout: '', stderr: '' };
      assert.fail('scoped dispatch mock assertion');
    }
  }), { code: 'ERR_ASSERTION' });
  assert.equal(dispatchCalls, 2);
});

test('decide cancel while dispatch is requested clears cancelStop pending when in-flight dispatch fails', async (t) => {
  for (const outcome of ['failure_result', 'rejected']) {
    await t.test(outcome, async (t) => {
      const cancelCalls = [];
      const runtime = registerTestRuntime({
        cancel: (args) => {
          cancelCalls.push(args);
          return { ok: true };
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
        id: `fail-after-cancel-${outcome}`, project: 'test', projectRoot: f.dir, objective: 'test failed dispatch after cancel',
        deliverable: 'module', acceptance: ['tests pass'], files: ['src/a.mjs'], verify: 'npm test',
        taskType: 'core', brief: path.join(f.dir, 'brief.md'),
        authorization: { by: 'claude', dispatch: true }
      });

      const runPromise = f.assessor.run(job.id);
      await enteredDispatch.promise;

      const cancelled = f.assessor.decide({ assessmentId: job.id, decision: 'cancel', by: 'claude' });
      assert.equal(cancelled.ok, true);
      assert.equal(cancelled.job.state, 'cancelled');
      assert.equal(cancelled.job.steps.cancelStop.pending, true);

      if (outcome === 'failure_result') {
        releaseDispatch.resolve({ ok: false, error: 'spawn_failed', detail: 'boom' });
      } else {
        releaseDispatch.reject(new Error('transport failed'));
      }

      const finished = await runPromise;
      assert.equal(finished.ok, true);
      assert.equal(finished.job.state, 'cancelled');
      assert.equal(finished.job.steps.dispatch.status, 'requested');
      assert.equal(cancelCalls.length, 0);
      assert.equal(f.events.some((e) => e.type === 'dispatch.failed'), false);
      assert.equal(f.events.some((e) => e.type === 'plan.task.failed'), false);

      const expectedStop = {
        ok: true,
        pending: false,
        detail: 'dispatch failed after cancel; no worker started',
        at: finished.job.steps.cancelStop.at
      };
      assert.ok(expectedStop.at);
      assert.deepEqual(finished.job.steps.cancelStop, expectedStop);
      assert.deepEqual(f.store.get(job.id).steps.cancelStop, expectedStop);
    });
  }
});

test('decide cancel while dispatch is requested records plan task failure when in-flight dispatch fails and allows recovery', async (t) => {
  for (const outcome of ['failure_result', 'rejected']) {
    await t.test(outcome, async (t) => {
      const cancelCalls = [];
      const runtime = registerTestRuntime({
        cancel: (args) => {
          cancelCalls.push(args);
          return { ok: true };
        }
      });
      const enteredDispatch = Promise.withResolvers();
      const releaseDispatch = Promise.withResolvers();
      let dispatchFn = async () => {
        enteredDispatch.resolve();
        return releaseDispatch.promise;
      };
      const f = assessmentFixture(t, {
        runtime,
        agentOverrides: { capabilities: ['core'], tasks: ['core'], permissions: [], capacity: { status: 'idle' } },
        dispatch: async (...args) => dispatchFn(...args)
      });

      const draft = f.planStore.draft({
        id: `plan-cancel-fail-${outcome}`,
        project: 'test',
        projectRoot: f.dir,
        objective: 'Implement parser',
        outcome: 'Parser is covered',
        scope: { authorizedBy: 'user' },
        tasks: [{
          id: 'T1',
          objective: 'Implement parser',
          taskType: 'core',
          capabilities: ['core'],
          files: ['src/a.mjs'],
          acceptance: ['tests pass'],
          verify: 'npm test',
          impact: 'routine'
        }]
      });
      const validation = validatePlan(draft, { workers: [f.agent] });
      assert.equal(validation.ok, true);
      const authorized = authorizePlan(applyValidation(draft, validation), { by: 'claude' });
      assert.equal(authorized.ok, true);
      f.planStore.put(authorized.plan);

      const taskPkg = {
        id: `plan-fail-after-cancel-${outcome}`,
        project: 'test',
        projectRoot: f.dir,
        objective: 'Implement parser',
        deliverable: 'module',
        acceptance: ['tests pass'],
        files: ['src/a.mjs'],
        verify: 'npm test',
        taskType: 'core',
        capabilities: ['core'],
        brief: path.join(f.dir, 'brief.md'),
        planId: draft.id,
        planRevision: 1,
        planTaskId: 'T1',
        authorization: { by: 'claude', dispatch: true }
      };
      const { job } = f.assessor.submit(taskPkg);

      const runPromise = f.assessor.run(job.id);
      await enteredDispatch.promise;

      assert.equal(f.planStore.get(draft.id).tasks[0].state, 'dispatched');
      assert.equal(f.planStore.get(draft.id).tasks[0].attempt, 1);

      const cancelled = f.assessor.decide({ assessmentId: job.id, decision: 'cancel', by: 'claude' });
      assert.equal(cancelled.ok, true);
      assert.equal(cancelled.job.state, 'cancelled');
      assert.equal(cancelled.job.steps.cancelStop.pending, true);

      if (outcome === 'failure_result') {
        releaseDispatch.resolve({ ok: false, error: 'spawn_failed', detail: 'boom' });
      } else {
        releaseDispatch.reject(new Error('transport failed'));
      }

      const finished = await runPromise;
      assert.equal(finished.ok, true);
      assert.equal(finished.job.state, 'cancelled');
      assert.equal(finished.job.steps.dispatch.status, 'requested');
      assert.equal(cancelCalls.length, 0);
      assert.equal(f.events.some((e) => e.type === 'dispatch.failed'), false);

      const expectedStop = {
        ok: true,
        pending: false,
        detail: 'dispatch failed after cancel; no worker started',
        at: finished.job.steps.cancelStop.at
      };
      assert.ok(expectedStop.at);
      assert.deepEqual(finished.job.steps.cancelStop, expectedStop);
      assert.deepEqual(f.store.get(job.id).steps.cancelStop, expectedStop);

      const updatedPlan = f.planStore.get(draft.id);
      const task = updatedPlan.tasks.find((row) => row.id === 'T1');
      assert.equal(task.state, 'awaiting-orchestrator');
      assert.equal(task.attempt, 1);
      assert.equal(task.recovery, null);
      assert.equal(task.failure.agent, 'codex');
      assert.equal(task.failure.summary, 'dispatch failed after cancel; no worker started');
      assert.equal(task.failure.attempt, 1);
      assert.ok(task.failure.evidence.includes(job.id));
      assert.deepEqual(updatedPlan.failure, task.failure);

      const failedEvents = f.events.filter((e) => e.type === 'plan.task.failed');
      assert.equal(failedEvents.length, 1);
      assert.equal(failedEvents[0].taskId, task.id);
      assert.equal(failedEvents[0].status, 'failed');
      assert.equal(failedEvents[0].data.planId, draft.id);
      assert.equal(failedEvents[0].data.task.state, 'awaiting-orchestrator');
      assert.equal(failedEvents[0].data.task.attempt, 1);
      assert.deepEqual(failedEvents[0].data.failure, task.failure);

      // Recovery decision on the plan is now possible and allows a subsequent dispatch.
      assert.equal(f.assessor.decide({ assessmentId: job.id, decision: 'retry', by: 'claude' }).error, 'assessment_cancelled');
      const recovery = authorizeRecovery(updatedPlan, {
        taskId: 'T1',
        decision: 'retry',
        by: 'claude',
        note: 'retry after cancelled failed dispatch'
      });
      assert.equal(recovery.ok, true);
      assert.equal(recovery.task.state, 'ready');
      assert.equal(recovery.task.revalidationRequired, true);
      f.planStore.put(recovery.plan);

      dispatchFn = async () => ({ ok: true, branch: 'agent/codex/recovered', scope: 'a2m-worker-recovered.scope' });
      const replacement = f.assessor.submit({
        ...taskPkg,
        id: `plan-fail-after-cancel-${outcome}-retry`,
        recovery: { failedAttempt: job.id }
      });
      const replacementRun = await f.assessor.run(replacement.job.id);
      assert.equal(replacementRun.ok, true);
      assert.equal(replacementRun.job.state, 'dispatched');
      const recoveredPlan = f.planStore.get(draft.id);
      assert.equal(recoveredPlan.tasks[0].state, 'dispatched');
      assert.equal(recoveredPlan.tasks[0].attempt, 2);
      assert.equal(recoveredPlan.tasks[0].dispatch.attemptId, replacement.job.id);
    });
  }
});

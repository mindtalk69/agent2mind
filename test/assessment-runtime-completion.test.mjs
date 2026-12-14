import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { readRunStatus } from '../src/completion.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { registerAdapter } from '../src/runtime-adapter.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const runtime = 'fake-a2a';
const runs = new Map();
registerAdapter({
  id: runtime,
  dispatch({ task, lane }) {
    assert.equal(lane.a2a, 'test-endpoint');
    return { ok: true, ref: task.projectRoot };
  },
  async status({ task, ref, branch }) {
    assert.equal(ref, task.projectRoot);
    assert.equal(branch, 'agent/codex/remote-task');
    const status = runs.get(ref);
    if (status instanceof Error) throw status;
    return status;
  },
  async cancel() { return { ok: true }; }
});

async function fixture(t, { runtime: laneRuntime = runtime, readRunStatus: localStatus } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-completion-'));
  const projectRoot = path.join(dir, 'project');
  t.after(() => {
    runs.delete(projectRoot);
    fs.rmSync(dir, { recursive: true, force: true });
  });
  fs.mkdirSync(path.join(projectRoot, 'docs', 'agents'), { recursive: true });
  const git = (...args) => execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.name', 'Test');
  git('config', 'user.email', 'test@example.com');
  const worker = {
    id: 'codex', enabled: true, ready: true, dispatchable: true, currentModel: 'test-model',
    tasks: ['core'], models: [{ id: 'test-model', available: true }], capacity: { status: 'idle' }
  };
  fs.writeFileSync(path.join(projectRoot, 'docs', 'agents', 'fleet.json'), JSON.stringify({
    policy: { recovery: { maxAttempts: 2, unknown: 'reassign' } },
    lanes: [{ agent: worker.id, lane: 'core', model: worker.currentModel, runtime: laneRuntime, a2a: 'test-endpoint' }]
  }));
  const brief = path.join(projectRoot, 'brief.md');
  fs.writeFileSync(brief, '# Write a result\n');
  git('add', '-A');
  git('commit', '-qm', 'base');
  const openStore = () => createAssessmentStore({ file: path.join(dir, 'jobs.jsonl') });
  const store = openStore();
  const inbox = [];
  const events = [];
  const assessorOptions = {
    cache: createEvidenceCache({ file: null }),
    readCaps: () => ({ generatedAt: new Date().toISOString(), agents: [worker] }),
    readEvents: () => [], readRegistrySnapshot: () => null,
    readRoles: () => ({ roles: { reviewer: { reviewerPolicy: 'advisory' } } }),
    readRunStatus: localStatus || (() => assert.fail('remote runs must use the runtime status adapter')),
    record: (event) => { events.push(event); return { event }; },
    inbox: (event) => inbox.push(event),
    aa: async () => ({ ok: false, error: 'test' }),
    modelgrep: async () => ({ ok: false, error: 'test' }),
    ranking: async () => ({ ok: false, error: 'test' }),
    assess: async () => ({ ok: true, outcome: 'accept' }),
    ...(localStatus ? { dispatch: () => ({ ok: true, branch: 'agent/codex/local-result' }) } : {})
  };
  const assessor = createTestAssessor({ ...assessorOptions, store });
  const { job } = assessor.submit({
    id: 'remote-task', projectRoot, brief, objective: 'Write a result', deliverable: 'result',
    acceptance: ['the result exists'], files: ['src/result.txt'], verify: 'test -f src/result.txt',
    taskType: 'core', authorization: { by: 'claude', dispatch: true }
  }, { channel: 'local' });
  await assessor.run(job.id);
  return {
    projectRoot, git, assessor, store, inbox, events, id: job.id, current: () => store.get(job.id),
    restart: () => createTestAssessor({ ...assessorOptions, store: openStore() }),
    status: (value) => runs.set(projectRoot, value)
  };
}

test('remote runtime dispatch captures its reference and creates a reviewable branch on completion', async (t) => {
  const f = await fixture(t);
  const branch = 'agent/codex/remote-task';
  assert.equal(f.current().state, 'dispatched');
  assert.deepEqual(Object.fromEntries(Object.entries(f.current().steps.dispatch).filter(([key]) => key !== 'at')), {
    status: 'acknowledged', agent: 'codex', model: 'test-model', runtime, ref: f.projectRoot, branch
  });
  for (const state of ['running', 'unknown']) {
    f.status({ state });
    await f.assessor.tick();
    assert.equal(f.current().state, 'dispatched');
    assert.equal(f.git('branch', '--list', branch), '');
  }
  f.status({ state: 'done', artifacts: [{ path: 'src/result.txt', text: 'output\n' }] });
  await Promise.all([f.assessor.tick(), f.assessor.tick()]);
  assert.equal(f.current().state, 'verifying');
  assert.equal(f.current().steps.completion.commits, 1);
  assert.equal(f.current().steps.completion.exit, 0);
  assert.equal(f.events.filter((event) => event.type === 'worker.done').length, 1);
  assert.equal(f.git('rev-list', '--count', `main..${branch}`), '1');
  assert.equal(f.git('show', `${branch}:src/result.txt`), 'output');
  assert.equal((await readRunStatus(f.projectRoot, branch)).state, 'done');
});

test('a persisted artifact completion resumes after its claim expires without recreating the branch', async (t) => {
  const f = await fixture(t);
  const update = f.store.updateClaimedCompletion;
  f.store.updateClaimedCompletion = (...args) => {
    update(...args);
    return null; // Simulate interruption after recording the committed result.
  };
  f.status({ state: 'done', artifacts: [{ path: 'src/result.txt', text: 'output\n' }] });
  await f.assessor.tick();
  assert.equal(f.current().state, 'dispatched');
  f.store.updateClaimedCompletion = update;
  const expires = Date.parse(f.current().steps.completion.claim.until);
  f.assessor.deps.now = () => expires + 1;
  f.status({ state: 'unknown' });
  await f.assessor.tick();
  assert.equal(f.current().state, 'verifying');
  assert.equal(f.git('rev-list', '--count', 'main..agent/codex/remote-task'), '1');
});

test('reclaims a committed artifact result when the completion store write was lost', async (t) => {
  const f = await fixture(t);
  const branch = 'agent/codex/remote-task';
  const update = f.store.updateClaimedCompletion;
  f.store.updateClaimedCompletion = () => null;
  f.status({ state: 'done', artifacts: [{ path: 'src/result.txt', text: 'output\n' }] });
  await f.assessor.tick();
  assert.equal(f.current().state, 'dispatched');
  assert.equal(f.current().steps.completion.artifactsIngested, undefined);
  const head = f.git('rev-parse', branch);
  const worktrees = f.git('worktree', 'list', '--porcelain');
  assert.equal(worktrees.match(/^worktree /gm)?.length, 2);

  f.store.updateClaimedCompletion = update;
  const expires = Date.parse(f.current().steps.completion.claim.until);
  f.assessor.deps.now = () => expires + 1;
  await Promise.all([f.assessor.tick(), f.assessor.tick()]);
  assert.equal(f.current().state, 'verifying');
  assert.equal(f.current().steps.completion.commits, 1);
  assert.equal(f.events.filter((event) => event.type === 'worker.done').length, 1);
  assert.equal(f.git('rev-parse', branch), head);
  assert.equal(f.git('worktree', 'list', '--porcelain'), worktrees);
});

for (const [state, evidenceState, failureClass] of [
  ['failed', 'failed', 'task'], ['cancelled', 'failed', 'task'],
  ['setup-failed', 'setup-failed', 'task'], ['timeout', 'timeout', 'timeout']
]) {
  test(`remote ${state} is handled as a worker failure`, async (t) => {
    const f = await fixture(t);
    f.status({ state, detail: state === 'timeout' ? 'deadline elapsed' : 'tests failed' });
    await f.assessor.tick();
    assert.equal(f.current().state, 'awaiting-orchestrator');
    assert.equal(f.current().failure.evidence.state, evidenceState);
    assert.equal(f.current().failure.recommendation.failureClass, failureClass);
  });
}

test('a successful remote status poll resets the consecutive adapter error count', async (t) => {
  const f = await fixture(t);
  f.inbox.length = 0;
  f.status({ ok: false, error: 'a2a_connection' });
  for (let count = 1; count <= 4; count++) {
    await f.assessor.tick();
    assert.equal(f.current().steps.completion?.statusErrors, count);
  }
  f.status({ state: 'running' });
  await f.assessor.tick();
  assert.equal(f.current().steps.completion.statusErrors, 0);
  f.status(Object.assign(new Error('poll failed'), { code: 'ECONNRESET' }));
  await f.assessor.tick();
  assert.equal(f.current().steps.completion.statusErrors, 1);
  assert.equal(f.current().state, 'dispatched');
  assert.equal(f.inbox.length, 0);
});

test('five consecutive remote status errors record network failure and one coordinator notice', async (t) => {
  const f = await fixture(t);
  f.inbox.length = 0;
  f.status(Object.assign(new Error('poll failed'), { code: 'ECONNRESET' }));
  for (let count = 1; count <= 4; count++) {
    await f.assessor.tick();
    assert.equal(f.current().steps.completion?.statusErrors, count);
    assert.equal(f.current().state, 'dispatched');
    assert.equal(f.inbox.length, 0);
  }
  f.status({ ok: false, error: 'a2a_auth' });
  await Promise.all([f.assessor.tick(), f.assessor.tick()]);
  await f.assessor.tick();
  assert.equal(f.current().state, 'awaiting-orchestrator');
  assert.equal(f.current().steps.completion.statusErrors, 5);
  assert.equal(f.current().failure.recommendation.failureClass, 'network');
  assert.equal(f.current().failure.evidence.detail, 'a2a_auth');
  assert.equal(f.current().failure.scheduled, undefined);
  assert.equal(f.inbox.length, 1);
  assert.equal(f.inbox[0].to, 'claude');
  assert.match(f.inbox[0].detail, /a2a_auth/);
});

test('after restart the fifth status error fails once and preserves an uncoded error message', async (t) => {
  const f = await fixture(t);
  f.inbox.length = 0;
  f.status({ ok: false, error: 'a2a_connection' });
  for (let count = 1; count <= 3; count++) await f.assessor.tick();
  assert.equal(f.current().steps.completion.statusErrors, 3);
  assert.equal(f.inbox.length, 0);

  const restarted = f.restart();
  await restarted.tick();
  assert.equal(f.current().steps.completion.statusErrors, 4);
  assert.equal(f.current().state, 'dispatched');
  assert.equal(f.inbox.length, 0);

  const message = 'status response could not be decoded';
  f.status(new Error(message));
  await restarted.tick();
  const job = f.current();
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.equal(job.steps.completion.statusErrors, 5);
  assert.equal(job.steps.completion.statusError, message);
  assert.equal(job.failure.recommendation.failureClass, 'network');
  assert.equal(job.failure.evidence.detail, message);
  assert.equal(f.inbox.length, 1);
  assert.equal(f.inbox[0].to, 'claude');
  assert.match(f.inbox[0].detail, /status response could not be decoded/);
  await restarted.tick();
  assert.equal(f.inbox.length, 1);
});

for (const [artifacts, error] of [[undefined, 'artifact_not_text'], [[{ path: 'unlisted.txt', text: 'bad' }], 'artifact_path_not_allowed']]) {
  test(`remote done with ${error} returns a task failure`, async (t) => {
    const f = await fixture(t);
    f.status({ state: 'done', artifacts, detail: 'HTTP 402 Payment Required' });
    await f.assessor.tick();
    assert.equal(f.current().state, 'awaiting-orchestrator');
    assert.equal(f.current().failure.recommendation.failureClass, 'task');
    assert.equal(f.current().failure.evidence.detail, error);
    assert.equal(f.git('branch', '--list', 'agent/codex/remote-task'), '');
  });
}

test('repeated runtime questions send one coordinator notice and leave the worker dispatched', async (t) => {
  const f = await fixture(t);
  f.inbox.length = 0;
  f.events.length = 0;
  const detail = 'Which parser should I use?';
  f.status({ state: 'question', detail });
  await f.assessor.tick();
  await f.assessor.tick();
  assert.equal(f.current().state, 'dispatched');
  assert.equal(f.inbox.length, 1);
  assert.equal(f.inbox[0].to, 'claude');
  assert.match(f.inbox[0].detail, /Which parser should I use\?/);
  assert.ok(f.events.every((event) => event.to === 'claude'));
});

test('a legacy job still polls the injected worktree status with project root and branch', async (t) => {
  const calls = [];
  const f = await fixture(t, { runtime: 'agent-dispatch', readRunStatus: (...args) => {
    calls.push(args);
    return { state: 'done', exit: 0, commits: 1 };
  } });
  const job = f.current();
  assert.equal(job.steps.dispatch.runtime, 'agent-dispatch');
  assert.equal(job.steps.dispatch.ref, null);
  delete job.steps.dispatch.runtime;
  delete job.steps.dispatch.ref;
  f.store.put(job);
  await f.assessor.tick();
  assert.deepEqual(calls, [[f.projectRoot, 'agent/codex/local-result']]);
  assert.equal(f.current().state, 'verifying');
});

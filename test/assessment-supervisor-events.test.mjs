import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { createAssessmentStore, createAssessor, startAssessmentSupervisor } from '../src/assessment.mjs';
import { readPinnedRoles } from './helpers/pinned-roles.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const flush = () => new Promise((resolve) => setImmediate(resolve));

function setup(t, { intervalMs = 30_000, debounceMs, onTick = () => {}, watchError, exec } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-supervisor-events-'));
  const file = path.join(dir, 'jobs.jsonl');
  const watchers = new Map();
  const jobs = [];
  let calls = 0;
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const advance = async (ms) => { t.mock.timers.tick(ms); await flush(); };
  const watch = (directory, options, listener) => {
    assert.equal(options.recursive, false);
    if (watchError) throw watchError;
    assert.ok(!watchers.has(directory), `duplicate watcher for ${directory}`);
    const watcher = new EventEmitter();
    watcher.change = (name, event = 'change') => listener(event, name);
    watcher.close = () => watchers.delete(directory);
    watchers.set(directory, watcher);
    return watcher;
  };
  const store = createAssessmentStore({ file });
  const assessor = createTestAssessor({ readRoles: readPinnedRoles, store, exec });
  store.list = () => jobs;
  store.view = () => jobs;
  const supervisor = startAssessmentSupervisor({ intervalMs, debounceMs, watch, assessor: {
    deps: assessor.deps,
    async tick() {
      await onTick(++calls, file, store);
      return { triggered: [], ran: [] };
    }
  } });
  t.after(() => {
    supervisor.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { supervisor, watchers, file, dir, jobs, store, advance, calls: () => calls };
}

test('a store file event wakes the supervisor after the debounce', async (t) => {
  const { supervisor, watchers, dir, advance, calls } = setup(t);
  assert.deepEqual(supervisor.status().watching, { store: true, worktrees: 0 });
  const watcher = watchers.get(dir);
  watcher.change('jobs.jsonl.lock');
  await advance(250);
  assert.equal(calls(), 0);
  watcher.change('jobs.jsonl', 'rename');
  await advance(249);
  assert.equal(calls(), 0);
  await advance(1);
  assert.equal(calls(), 1);
  await advance(500);
  assert.equal(calls(), 1);
});

test('five store events in a burst cause one tick', async (t) => {
  const { watchers, dir, advance, calls } = setup(t);
  for (let i = 0; i < 5; i += 1) {
    watchers.get(dir).change('jobs.jsonl');
    await advance(30);
  }
  assert.equal(calls(), 0);
  await advance(220);
  assert.equal(calls(), 1);
  await advance(500);
  assert.equal(calls(), 1);
});

test('events during a tick queue exactly one immediate follow-up', async (t) => {
  const gate = Promise.withResolvers();
  const { supervisor, watchers, dir, advance, calls } = setup(t, {
    onTick: (call) => call === 1 ? gate.promise : undefined
  });
  const first = supervisor.kick();
  watchers.get(dir).change('jobs.jsonl');
  watchers.get(dir).change('jobs.jsonl');
  assert.equal(calls(), 1);
  gate.resolve();
  await first;
  assert.equal(calls(), 2);
  await advance(500);
  assert.equal(calls(), 2);
});

test('one write causes one follow-up and a later external append wakes the supervisor', async (t) => {
  const { supervisor, watchers, dir, file, advance, calls } = setup(t, {
    debounceMs: 10,
    onTick(call, file) {
      if (call !== 1) return;
      fs.appendFileSync(file, '{"id":"supervisor-write"}\n');
      watchers.get(dir).change('jobs.jsonl');
    }
  });
  await supervisor.kick();
  const watcher = watchers.get(dir);
  assert.equal(calls(), 2);
  watcher.change('jobs.jsonl');
  await advance(2000);
  assert.equal(calls(), 2);
  fs.appendFileSync(file, '{"id":"external-append"}\n');
  watcher.change('jobs.jsonl');
  await advance(10);
  assert.equal(calls(), 3);
  watcher.change('jobs.jsonl');
  await advance(10);
  assert.equal(calls(), 3);
});

test('store writes reported within a tick cannot keep re-queuing it', async (t) => {
  const { supervisor, watchers, dir, advance, calls } = setup(t, {
    async onTick(call, _file, store) {
      // Keep writing until the guard settles the chain. Cap the probe so a
      // regression fails the assertion instead of hanging the test runner.
      if (call > 4) return;
      store.put({ id: 'review', state: 'verifying' });
      await flush();
      watchers.get(dir).change('jobs.jsonl');
    }
  });
  await supervisor.kick();
  assert.equal(calls(), 2);
  await advance(500);
  assert.equal(calls(), 2);
});

test('a follow-up settles after submitting and claiming a job', async (t) => {
  const { supervisor, watchers, dir, calls } = setup(t, {
    onTick(call, _file, store) {
      // Bound the number of writes so a failure to settle ends the test.
      if (call > 4) return;
      const { job } = store.submit({ id: `review-${call}`, project: 'example', objective: 'Résumé' });
      store.claim(job.id, 'supervisor');
      watchers.get(dir).change('jobs.jsonl');
    }
  });
  await supervisor.kick();
  assert.equal(calls(), 2);
});

test('an external append during a tick is seen even when its event arrives late', async (t) => {
  const gate = Promise.withResolvers();
  let observed;
  const { supervisor, watchers, dir, file, advance, calls } = setup(t, {
    debounceMs: 10,
    async onTick(call, file) {
      if (call === 1) await gate.promise;
      else observed = fs.readFileSync(file, 'utf8');
    }
  });
  const first = supervisor.kick();
  const record = '{"id":"external-append"}\n';
  fs.appendFileSync(file, record);
  gate.resolve();
  await first;
  watchers.get(dir).change('jobs.jsonl');
  await advance(10);
  assert.equal(calls(), 2);
  assert.equal(observed, record);
});

test('an external append during the follow-up queues a third tick', async (t) => {
  const followUpStarted = Promise.withResolvers();
  const finishFollowUp = Promise.withResolvers();
  const { supervisor, watchers, dir, file, calls } = setup(t, {
    async onTick(call, _file, store) {
      if (call > 2) return;
      store.submit({ id: `supervisor-write-${call}`, project: 'example' });
      if (call === 1) {
        watchers.get(dir).change('jobs.jsonl');
      } else {
        followUpStarted.resolve();
        await finishFollowUp.promise;
      }
    }
  });
  const first = supervisor.kick();
  await followUpStarted.promise;
  createAssessmentStore({ file }).put({ id: 'external-append' });
  watchers.get(dir).change('jobs.jsonl');
  finishFollowUp.resolve();
  await first;
  assert.equal(calls(), 3);
});

test('missing filenames wake the supervisor when the store version changes', async (t) => {
  const { watchers, dir, file, advance, calls } = setup(t, { debounceMs: 10 });
  const watcher = watchers.get(dir);
  for (const filename of [null, undefined]) {
    const before = calls();
    fs.appendFileSync(file, '{"id":"external-append"}\n');
    watcher.change(filename);
    await advance(9);
    assert.equal(calls(), before);
    await advance(1);
    assert.equal(calls(), before + 1);
    watcher.change(filename);
    await advance(10);
    assert.equal(calls(), before + 1);
  }
});

function addDispatchedJob(dir, jobs) {
  const projectRoot = path.join(dir, 'project');
  const worktree = path.join(dir, 'custom worktree');
  const branch = 'agent/codex/example';
  const git = (...args) => execFileSync('git', args, { stdio: 'ignore' });
  git('init', projectRoot);
  git('-C', projectRoot, '-c', 'user.name=Test', '-c', 'user.email=test@example.test',
    'commit', '--allow-empty', '-m', 'base');
  git('-C', projectRoot, 'worktree', 'add', '-b', branch, worktree);
  const job = { state: 'dispatched', task: { projectRoot }, steps: { dispatch: { branch } } };
  jobs.push(job);
  return { job, worktree };
}

test('a dispatched worktree wakes the supervisor on status changes until the job leaves', async (t) => {
  let job;
  const { supervisor, watchers, dir, jobs, advance, calls } = setup(t, {
    onTick: (call) => {
      if (call === 2) job.state = 'verifying';
    }
  });
  const { worktree, job: dispatched } = addDispatchedJob(dir, jobs);
  job = dispatched;
  await supervisor.kick();
  assert.deepEqual(supervisor.status().watching, { store: true, worktrees: 1 });
  const watcher = watchers.get(worktree);
  watcher.change('.agent.log');
  await advance(250);
  assert.equal(calls(), 1);
  watcher.change('.agent-status', 'rename');
  await advance(250);
  assert.equal(calls(), 2);
  assert.deepEqual(supervisor.status().watching, { store: true, worktrees: 0 });
  assert.ok(!watchers.has(worktree));
});

test('worktree lookup uses the assessor’s injected exec', async (t) => {
  const commands = [];
  const { supervisor, watchers, dir, jobs } = setup(t, { exec: async (command, args) => {
    commands.push([command, ...args]);
    return { stdout: `worktree ${worktree}\0branch refs/heads/${branch}\0\0` };
  } });
  const projectRoot = path.join(dir, 'project');
  const worktree = path.join(dir, 'custom worktree');
  const branch = 'agent/codex/example';
  jobs.push({ state: 'dispatched', task: { projectRoot }, steps: { dispatch: { branch } } });
  await supervisor.kick();
  assert.deepEqual(commands, [['git', '-C', projectRoot, 'worktree', 'list', '--porcelain', '-z']]);
  assert.ok(watchers.has(worktree));
});

test('watch setup errors leave the fallback interval active', async (t) => {
  const watchError = Object.assign(new Error('too many open files'), { code: 'EMFILE' });
  const { supervisor, advance, calls } = setup(t, { intervalMs: 1000, watchError });
  assert.deepEqual(supervisor.status().watching, { store: false, worktrees: 0 });
  await advance(1000);
  assert.equal(calls(), 1);
});

test('an asynchronous watcher error closes that watcher and the interval still ticks', async (t) => {
  const { supervisor, watchers, dir, advance, calls } = setup(t, { intervalMs: 1000 });
  watchers.get(dir).emit('error', new Error('watch failed'));
  assert.deepEqual(supervisor.status().watching, { store: false, worktrees: 0 });
  assert.equal(watchers.size, 0);
  await advance(1000);
  assert.equal(calls(), 1);
});

test('stop closes all watchers and cancels a debounced tick', async (t) => {
  const { supervisor, watchers, dir, jobs, advance, calls } = setup(t);
  addDispatchedJob(dir, jobs);
  await supervisor.kick();
  assert.equal(watchers.size, 2);
  watchers.get(dir).change('jobs.jsonl');
  supervisor.stop();
  assert.equal(watchers.size, 0);
  assert.deepEqual(supervisor.status().watching, { store: false, worktrees: 0 });
  await advance(30_000);
  assert.equal(calls(), 1);
});

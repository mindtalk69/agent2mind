import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { EventEmitter } from 'node:events';
import { startAssessmentSupervisor } from '../src/assessment.mjs';

const flush = () => new Promise((resolve) => setImmediate(resolve));

function setup(t, { intervalMs = 30_000, onTick = () => {}, watchError } = {}) {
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
  const supervisor = startAssessmentSupervisor({ intervalMs, watch, assessor: {
    deps: { store: { file, list: () => jobs } },
    async tick() {
      await onTick(++calls, file);
      return { triggered: [], ran: [] };
    }
  } });
  t.after(() => {
    supervisor.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { supervisor, watchers, file, dir, jobs, advance, calls: () => calls };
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

test('notifications for the tick’s writes are ignored and a later append wakes it', async (t) => {
  const { supervisor, watchers, dir, file, advance, calls } = setup(t, {
    onTick: (_, file) => fs.appendFileSync(file, '{"id":"supervisor-write"}\n')
  });
  await supervisor.kick();
  const watcher = watchers.get(dir);
  watcher.change('jobs.jsonl');
  await advance(250);
  assert.equal(calls(), 1);
  fs.appendFileSync(file, '{"id":"external-append"}\n');
  watcher.change('jobs.jsonl');
  await advance(250);
  assert.equal(calls(), 2);
  watcher.change('jobs.jsonl');
  await advance(250);
  assert.equal(calls(), 2);
});

test('store writes reported within a tick cannot keep re-queuing it', async (t) => {
  const { supervisor, watchers, dir, advance, calls } = setup(t, {
    async onTick(call, file) {
      if (call > 2) return;
      fs.appendFileSync(file, JSON.stringify({ id: 'review', updatedAt: call }) + '\n');
      await flush();
      watchers.get(dir).change('jobs.jsonl');
    }
  });
  await supervisor.kick();
  assert.equal(calls(), 2);
  await advance(500);
  assert.equal(calls(), 2);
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

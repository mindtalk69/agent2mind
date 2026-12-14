import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const DISPATCHED_AT = Date.parse('2026-12-04T10:00:00Z');
const BRANCH = 'agent/codex/orphaned';
const DISPATCHER = `bash /usr/local/bin/agent-dispatch run codex ${BRANCH} tasks/orphaned.md`;

function fixture(t, runtime = 'agent-dispatch') {
  const worktree = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-orphaned-'));
  t.after(() => fs.rmSync(worktree, { recursive: true, force: true }));
  fs.writeFileSync(path.join(worktree, '.agent.log'), 'HTTP 429 Too Many Requests\nlast worker output\n');
  const store = createAssessmentStore({ file: path.join(worktree, 'jobs.jsonl') });
  const running = Object.defineProperty({ state: 'running', exit: null, commits: null, finished: null, logTail: '' },
    'worktree', { value: worktree });
  let status = running;
  let now = DISPATCHED_AT;
  let lines;
  let samples = 0;
  const failures = [];
  const events = [];
  const assessor = createTestAssessor({
    store, now: () => now,
    readStatus: async () => status,
    readProcessLines: () => { samples++; return typeof lines === 'function' ? lines() : lines; },
    readRoles: () => ({ roles: { reviewer: { reviewerPolicy: 'disabled' } } }),
    readCaps: () => ({ agents: [] }), readRegistrySnapshot: () => null,
    readEvents: () => [], readFleet: () => ({ ok: false }),
    assess: async () => ({ ok: true, outcome: 'accept' }),
    record: (event) => { events.push(event); }, inbox: () => {}, routingLog: () => {}
  });
  const failure = assessor.failure;
  assessor.failure = (args) => { failures.push(args); return failure(args); };

  function addJob(branch) {
    const submitted = assessor.submit({
      id: branch, project: 'sample', projectRoot: worktree, objective: 'Implement parser',
      deliverable: 'Parser', files: ['src/parser.mjs'], acceptance: ['parses'], verify: 'npm test',
      taskType: 'core', authorization: { by: 'claude', dispatch: true, recovery: { maxAttempts: 1 } }
    });
    assert.equal(submitted.ok, true);
    const job = store.put({ ...submitted.job, state: 'dispatched', steps: {
      dispatch: { branch, runtime, agent: 'codex', status: 'acknowledged', at: new Date(DISPATCHED_AT).toISOString() }
    } });
    return () => store.get(job.id);
  }

  return {
    addJob, current: addJob(BRANCH), failures, events, running,
    setStatus: (value) => { status = value; },
    samples: () => samples,
    tick: async (ageSeconds, processLines = []) => {
      now = DISPATCHED_AT + ageSeconds * 1000;
      lines = processLines;
      await assessor.tick();
    }
  };
}

test('a dispatcher absent for 60 seconds after grace reports a killed run once', async (t) => {
  const f = fixture(t);
  const before = f.current();
  await f.tick(121);
  await f.tick(180);
  assert.deepEqual(f.current(), before);
  assert.equal(f.failures.length, 0);

  await f.tick(181);
  const job = f.current();
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.deepEqual(job.failure.evidence, {
    state: 'failed', exit: null, commits: null, branch: BRANCH, completedAt: '2026-12-04T10:03:01.000Z', orphaned: true
  });
  assert.equal(job.failure.recommendation.failureClass, 'killed');
  assert.equal(job.failure.recommendation.route, 'orchestrator');
  assert.equal(job.failure.recommendation.auto, false);
  assert.equal(job.failure.scheduled, undefined);
  assert.equal(job.failure.summary, `worker dispatcher not running on ${BRANCH}: run ended without a final status (killed or host restart)`);
  assert.equal(f.failures[0].stopped, true);
  assert.equal(f.failures[0].log, 'HTTP 429 Too Many Requests\nlast worker output');

  await f.tick(241);
  assert.equal(f.failures.length, 1);
  assert.equal(f.events.filter((event) => event.type === 'result.reported').length, 1);
  assert.equal(f.samples(), 3);
});

test('a matching dispatcher clears the first absence', async (t) => {
  const f = fixture(t);
  await f.tick(121);
  await f.tick(181, [DISPATCHER]);
  await f.tick(241);
  assert.equal(f.current().state, 'dispatched');
  assert.equal(f.failures.length, 0);
  await f.tick(301);
  assert.equal(f.current().failure?.recommendation.failureClass, 'killed');
});

test('dispatches at or below the two-minute grace do not start an absence', async (t) => {
  const f = fixture(t);
  await f.tick(59);
  await f.tick(120);
  await f.tick(121);
  assert.equal(f.current().state, 'dispatched');
  assert.equal(f.failures.length, 0);
  await f.tick(181);
  assert.equal(f.current().failure?.recommendation.failureClass, 'killed');
});

test('unavailable process lists do not start or confirm an absence', async (t) => {
  const f = fixture(t);
  await f.tick(121, null);
  await f.tick(7200, null);
  await f.tick(7260);
  await f.tick(7320, null);
  assert.equal(f.current().state, 'dispatched');
  assert.equal(f.failures.length, 0);
  await f.tick(7380);
  assert.equal(f.current().failure?.recommendation.failureClass, 'killed');
});

test('running jobs share a process sample and require an exact branch match', async (t) => {
  const f = fixture(t);
  const other = f.addJob(`${BRANCH}-other`);
  const lines = [DISPATCHER.replace(`${BRANCH} `, `${BRANCH}-other `)];
  await f.tick(121, lines);
  await f.tick(181, lines);
  assert.equal(f.current().failure?.recommendation.failureClass, 'killed');
  assert.equal(other().state, 'dispatched');
  assert.equal(f.samples(), 2);
});

test('a missing status clears a prior absence and does not sample processes', async (t) => {
  const f = fixture(t);
  await f.tick(121);
  f.setStatus(null);
  await f.tick(181);
  assert.equal(f.samples(), 1);
  f.setStatus(f.running);
  await f.tick(241);
  assert.equal(f.current().state, 'dispatched');
  assert.equal(f.failures.length, 0);
  await f.tick(301);
  assert.equal(f.current().failure?.recommendation.failureClass, 'killed');
});

test('done still enters verifying without sampling processes', async (t) => {
  const f = fixture(t);
  f.setStatus({ ...f.running, state: 'done', exit: 0, commits: 2, finished: '2026-12-04T10:02:01.000Z' });
  await f.tick(181);
  assert.equal(f.current().state, 'verifying');
  assert.equal(f.current().steps.completion.commits, 2);
  assert.equal(f.samples(), 0);
  assert.equal(f.failures.length, 0);
});

test('remote running status does not use local process liveness', async (t) => {
  const f = fixture(t, 'a2a');
  await f.tick(121);
  await f.tick(181);
  assert.equal(f.current().state, 'dispatched');
  assert.equal(f.samples(), 0);
  assert.equal(f.failures.length, 0);
});

test('a dispatcher that writes done and exits during the process sample completes normally', async (t) => {
  const f = fixture(t);
  await f.tick(121);
  await f.tick(181, () => {
    f.setStatus({ ...f.running, state: 'done', exit: 0, commits: 2, finished: '2026-12-04T10:03:01.000Z' });
    return [];
  });
  assert.equal(f.current().state, 'verifying');
  assert.equal(f.failures.length, 0);
});

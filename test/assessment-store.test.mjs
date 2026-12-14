import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore, startAssessmentSupervisor } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { reviewTaskFor } from '../src/review-gate.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-assessment-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'assessments.jsonl');
  return { dir, file, store: createAssessmentStore({ file }) };
}

function reviewFixture(t, { policy = 'mandatory', reviewState = 'qualified', readVerdicts } = {}) {
  const { dir, file, store } = fixture(t);
  const assessor = createTestAssessor({
    store, cache: createEvidenceCache({ file: null }),
    readCaps: () => null, readRegistryVersion: () => null, readEvents: () => [],
    readFleet: () => ({ ok: true }), readRoles: () => ({ reviewer: { reviewerPolicy: policy } }),
    readVerdicts
  });
  const task = {
    id: 'implementation', project: 'test', projectRoot: dir, taskType: 'core',
    objective: 'Implement a change', deliverable: 'Working change', files: ['src/example.mjs'],
    acceptance: ['Tests pass'], verify: 'npm test'
  };
  const reviewer = { agent: 'reviewer', model: 'test-model' };
  const implementation = store.put({
    ...store.submit(task).job, state: 'verifying', steps: {
      dispatch: { branch: 'agent/codex/implementation' },
      reviewGate: { reviewers: [reviewer], jobs: [], reasons: [], base: 'aaaaaaa', head: 'bbbbbbb' }
    }
  });
  const review = store.put({ ...store.submit(reviewTaskFor(implementation, reviewer)).job, state: reviewState });
  const implementationRecords = () => fs.readFileSync(file, 'utf8').trimEnd().split('\n')
    .filter((line) => JSON.parse(line).id === implementation.id).length;
  return { store, assessor, implementation, review, implementationRecords };
}

test('a qualified review updates its implementation gate only once across five ticks', async (t) => {
  const { store, assessor, implementation, review, implementationRecords } = reviewFixture(t);
  const before = implementationRecords();

  for (let i = 0; i < 5; i += 1) {
    await assessor.tick();
    assert.equal(store.get(review.id).state, 'qualified');
    assert.equal(store.get(implementation.id).state, 'verifying');
  }

  assert.deepEqual(store.get(implementation.id).steps.reviewGate.jobs, [review.id]);
  assert.equal(implementationRecords() - before, 1);
});

test('an unchanged advisory verdict appends no implementation records across three further ticks', async (t) => {
  const { store, assessor, implementation, review, implementationRecords } = reviewFixture(t, {
    policy: 'advisory', reviewState: 'verifying',
    readVerdicts: async ([job]) => [{
      jobId: job.id, ok: true, verdict: { verdict: 'accept', findings: [] }, errors: []
    }]
  });
  await assessor.tick();
  const gate = store.get(implementation.id).steps.reviewGate;
  assert.equal(gate.verdicts[0].jobId, review.id);
  assert.equal(gate.verdicts[0].verdict.verdict, 'accept');
  assert.deepEqual(gate.notes, []);
  const before = implementationRecords();

  for (let i = 0; i < 3; i += 1) {
    await assessor.tick();
    assert.equal(store.get(review.id).state, 'verifying');
    assert.equal(store.get(implementation.id).state, 'verifying');
  }

  assert.equal(implementationRecords() - before, 0);
});

test('a store larger than the string decoding limit is read record by record', (t) => {
  const { file, store } = fixture(t);
  const limit = 1024 * 1024;
  const records = Array.from({ length: 32 }, (_, id) => ({
    id: `job-${id}`, text: 'x'.repeat(limit / 16)
  }));
  fs.writeFileSync(file, records.map((job) => JSON.stringify(job)).join('\n') + '\n');
  const toString = Buffer.prototype.toString;
  const limitedDecode = t.mock.method(Buffer.prototype, 'toString', function (...args) {
    if (this.length > limit) throw new RangeError('simulated string decoding limit');
    return toString.apply(this, args);
  });
  let actual;
  try {
    actual = store.list();
  } finally {
    limitedDecode.mock.restore();
  }
  assert.deepEqual(actual.map((job) => job.id), records.map((job) => job.id));
});

test('a missing store starts empty', (t) => {
  const { store } = fixture(t);
  assert.deepEqual(store.list(), []);
});

test('the first write creates a new store', (t) => {
  const { file, store } = fixture(t);
  assert.equal(fs.existsSync(file), false);
  const job = store.put({ id: 'first' });
  assert.deepEqual(createAssessmentStore({ file }).list(), [job]);
});

test('a loaded store refuses to write while its file is missing', (t) => {
  const { file, store } = fixture(t);
  const jobs = [store.put({ id: 'first' }), store.put({ id: 'second' })];
  assert.deepEqual(store.list(), jobs);
  const backup = `${file}.backup`;
  fs.renameSync(file, backup);

  assert.throws(() => store.put({ id: 'third' }), {
    message: `assessment store ${file} is missing; it was loaded before, so a write now would create a partial store. Restore or recreate it first.`
  });
  assert.equal(fs.existsSync(file), false);
  fs.renameSync(backup, file);
  assert.deepEqual(store.list(), jobs);
});

test('the supervisor reports a missing store when a queued job needs a write', async (t) => {
  const { file, store } = fixture(t);
  const job = store.put({ id: 'queued', state: 'queued' });
  assert.deepEqual(store.list(), [job]);
  fs.renameSync(file, `${file}.backup`);
  const assessor = createTestAssessor({
    store, cache: createEvidenceCache({ file: null }),
    readCaps: () => null, readRegistryVersion: () => null, readEvents: () => [], readRoles: () => ({})
  });
  const supervisor = startAssessmentSupervisor({ assessor });
  t.after(() => supervisor.stop());

  await supervisor.kick();

  const { running, last } = supervisor.status();
  assert.equal(running, true);
  assert.equal(last.ok, false);
  assert.match(last.error, /would create a partial store/);
  assert.equal(fs.existsSync(file), false);
});

test('a loaded store keeps its jobs while the file is missing and reloads a replacement', (t) => {
  const { file, store } = fixture(t);
  const cached = { id: 'cached' };
  fs.writeFileSync(file, JSON.stringify(cached) + '\n');
  assert.deepEqual(store.list(), [cached]);
  // Keep the old inode allocated so the replacement cannot reuse it.
  fs.linkSync(file, `${file}.backup`);
  fs.unlinkSync(file);
  assert.deepEqual(store.list(), [cached]);

  const replacement = { id: 'replacement' };
  fs.writeFileSync(file, JSON.stringify(replacement) + '\n');
  assert.deepEqual(store.list(), [replacement]);
});

test('an unreadable store reports its path on first load', (t) => {
  const { file, store } = fixture(t);
  fs.mkdirSync(file);
  assert.throws(() => store.list(), (error) => error.message.includes(file));
});

test('Hermes CLI reports an unreadable store on one stderr line', (t) => {
  const { dir, file } = fixture(t);
  fs.mkdirSync(file);
  const env = { ...process.env, AGENT2MIND_STATE: dir, AGENT2MIND_DATA: dir, AGENT2MIND_ASSESSMENTS: file };
  for (const args of [
    ['src/hermes-cli.mjs', 'hermes', 'state'],
    ['src/hermes-cli.mjs', 'hermes', 'state', 'missing-job'],
    ['src/cli.mjs', 'hermes', 'tick']
  ]) {
    const result = spawnSync(process.execPath, args, { cwd: new URL('..', import.meta.url), env, encoding: 'utf8' });
    assert.ifError(result.error);
    assert.equal(result.status, 1, args.join(' '));
    assert.equal(result.stdout, '');
    assert.equal(result.stderr, `hermes: cannot read assessment store ${file}: path is a directory\n`);
  }
});

test('an unreadable store keeps the loaded jobs and resumes reading when it recovers', (t) => {
  const { file, store } = fixture(t);
  const job = { id: 'cached' };
  fs.writeFileSync(file, JSON.stringify(job) + '\n');
  assert.deepEqual(store.list(), [job]);
  const backup = `${file}.backup`;
  fs.renameSync(file, backup);
  fs.mkdirSync(file);
  assert.deepEqual(store.list(), [job]);

  fs.rmdirSync(file);
  fs.renameSync(backup, file);
  const added = { id: 'added' };
  fs.appendFileSync(file, JSON.stringify(added) + '\n');
  assert.deepEqual(store.list(), [job, added]);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessor, createAssessmentStore } from '../src/assessment.mjs';
import { createEvidenceCache } from '../src/model-evidence.mjs';
import { reviewTaskFor } from '../src/review-gate.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-assessment-store-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'assessments.jsonl');
  return { dir, file, store: createAssessmentStore({ file }) };
}

function reviewFixture(t, { policy = 'mandatory', reviewState = 'qualified', readVerdicts } = {}) {
  const { dir, file, store } = fixture(t);
  const assessor = createAssessor({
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

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { createAssessmentStore } from '../src/assessment.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-assessment-readonly-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'assessments.jsonl');
  return { file, store: createAssessmentStore({ file }) };
}

const line = (job) => `${JSON.stringify(job)}\n`;

test('readonly list matches list while exposing a deeply frozen cache', (t) => {
  const { file, store } = fixture(t);
  const job = { id: 'a', state: 'queued', steps: { nested: { values: [1, 2] } } };
  fs.writeFileSync(file, line(job));
  const readonly = store.listReadonly();
  assert.deepEqual(readonly, store.list());
  assert.ok(Object.isFrozen(readonly[0]));
  assert.ok(Object.isFrozen(readonly[0].steps));
  assert.ok(Object.isFrozen(readonly[0].steps.nested.values));
  const clone = store.list();
  clone[0].steps.nested.values.push(3);
  assert.deepEqual(store.listReadonly()[0].steps.nested.values, [1, 2]);
});

test('readonly list reflects appended records', (t) => {
  const { store } = fixture(t);
  store.put({ id: 'first', steps: {} });
  assert.deepEqual(store.listReadonly().map(({ id }) => id), ['first']);
  store.put({ id: 'second', steps: {} });
  assert.deepEqual(store.listReadonly().map(({ id }) => id), ['first', 'second']);
});

test('readonly list is at least 10x faster than cloning a large cache', (t) => {
  const { file, store } = fixture(t);
  const payload = 'x'.repeat(50 * 1024);
  fs.writeFileSync(file, Array.from({ length: 500 }, (_, i) => line({ id: `job-${i}`, payload, steps: { phase: { status: 'done' } } })).join(''));
  assert.equal(store.listReadonly().length, 500);
  // Warm, alternate order to avoid charging either method for the initial parse.
  let cloneDuration = 0;
  let readonlyDuration = 0;
  for (let i = 0; i < 5; i += 1) {
    let start = performance.now();
    store.listReadonly();
    readonlyDuration += performance.now() - start;
    start = performance.now();
    store.list();
    cloneDuration += performance.now() - start;
  }
  assert.ok(cloneDuration / readonlyDuration >= 10, `clone ${cloneDuration.toFixed(2)}ms; readonly ${readonlyDuration.toFixed(2)}ms`);
});

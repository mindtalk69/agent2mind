import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createAssessmentStore } from '../src/assessment.mjs';

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-store-cache-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'assessments.jsonl');
  return { file, store: createAssessmentStore({ file }) };
}

const line = (job) => `${JSON.stringify(job)}\n`;

test('unchanged reads use the cache and external appends update it', (t) => {
  const { file, store } = fixture(t);
  fs.writeFileSync(file, line({ id: 'a', value: 1 }));
  const read = t.mock.method(fs, 'readSync');
  const parse = t.mock.method(JSON, 'parse');
  assert.equal(store.get('a').value, 1);
  const firstReads = read.mock.callCount();
  const firstParses = parse.mock.callCount();
  assert.ok(firstReads > 0);
  assert.equal(store.list().length, 1);
  assert.equal(store.get('a').value, 1);
  assert.ok(read.mock.callCount() > firstReads);
  assert.equal(parse.mock.callCount(), firstParses);
  const oldSize = fs.statSync(file).size;
  fs.appendFileSync(file, line({ id: 'a', value: 2 }) + line({ id: 'b' }));
  assert.deepEqual(store.list(), [{ id: 'a', value: 2 }, { id: 'b' }]);
  const calls = read.mock.calls.slice(firstReads + 2);
  assert.ok(calls.length > 0);
  assert.equal(calls.at(-1).arguments[4], oldSize);
});

test('torn records and split UTF-8 are only applied once complete', (t) => {
  const { file, store } = fixture(t);
  const bytes = Buffer.from(line({ id: 'a', text: 'café' }));
  const split = bytes.indexOf(Buffer.from('é')) + 1;
  fs.writeFileSync(file, bytes.subarray(0, split));
  assert.deepEqual(store.list(), []);
  fs.appendFileSync(file, bytes.subarray(split));
  assert.deepEqual(store.list(), [{ id: 'a', text: 'café' }]);
  assert.deepEqual(store.list(), [{ id: 'a', text: 'café' }]);
});

test('a valid final record without a newline remains visible and can become a torn record', (t) => {
  const { file, store } = fixture(t);
  fs.writeFileSync(file, line({ id: 'a', value: 1 }) + '{"id":"a","value":2}');
  assert.equal(store.get('a').value, 2);
  fs.appendFileSync(file, ' broken');
  assert.equal(store.get('a').value, 1);
  fs.appendFileSync(file, '\n' + line({ id: 'b' }));
  assert.deepEqual(store.list(), [{ id: 'a', value: 1 }, { id: 'b' }]);
});

test('truncation, replacement and same-size rewrite reload the store; removal keeps the cache until a new file appears', (t) => {
  const { file, store } = fixture(t);
  fs.writeFileSync(file, line({ id: 'original', value: 'long record' }));
  assert.equal(store.list().length, 1);
  fs.writeFileSync(file, line({ id: 'short' }));
  assert.deepEqual(store.list(), [{ id: 'short' }]);
  const replacement = `${file}.replacement`;
  fs.writeFileSync(replacement, line({ id: 'replacement', value: 'a longer record' }));
  fs.renameSync(replacement, file);
  assert.deepEqual(store.list(), [{ id: 'replacement', value: 'a longer record' }]);
  fs.writeFileSync(file, line({ id: 'replacement', value: 'a longer recorD' }));
  const later = new Date(Date.now() + 2000);
  fs.utimesSync(file, later, later);
  assert.equal(store.get('replacement').value, 'a longer recorD');
  fs.unlinkSync(file);
  assert.deepEqual(store.list(), [{ id: 'replacement', value: 'a longer recorD' }]);
  fs.writeFileSync(file, line({ id: 'new' }));
  assert.deepEqual(store.list(), [{ id: 'new' }]);
});

test('truncate and rewrite to a larger file reloads instead of reading an append', (t) => {
  const { file, store } = fixture(t);
  fs.writeFileSync(file, line({ id: 'old' }));
  assert.deepEqual(store.list(), [{ id: 'old' }]);
  const inode = fs.statSync(file).ino;
  fs.writeFileSync(file, line({ id: 'new-a', value: 'longer' }) + line({ id: 'new-b', value: 'longer' }));
  assert.equal(fs.statSync(file).ino, inode);
  assert.deepEqual(store.list(), [{ id: 'new-a', value: 'longer' }, { id: 'new-b', value: 'longer' }]);
});

test('same-size rewrite with the same mtime reloads the store', (t) => {
  const { file, store } = fixture(t);
  const timestamp = new Date('2026-01-01T00:00:00.000Z');
  fs.writeFileSync(file, line({ id: 'old', value: 1 }));
  fs.utimesSync(file, timestamp, timestamp);
  assert.deepEqual(store.list(), [{ id: 'old', value: 1 }]);
  const before = fs.statSync(file);
  fs.writeFileSync(file, line({ id: 'new', value: 2 }));
  fs.utimesSync(file, timestamp, timestamp);
  const after = fs.statSync(file);
  assert.equal(after.ino, before.ino);
  assert.equal(after.size, before.size);
  assert.equal(after.mtimeMs, before.mtimeMs);
  assert.deepEqual(store.list(), [{ id: 'new', value: 2 }]);
});

test('writes deduplicate across stores and returned nested objects cannot mutate the cache', (t) => {
  const { file, store } = fixture(t);
  const other = createAssessmentStore({ file });
  const task = { id: 'task', project: 'p', objective: 'goal', files: ['a'], authorization: {} };
  const first = store.submit(task);
  assert.equal(other.submit(task).duplicate, true);
  const duplicate = store.submit(task);
  duplicate.job.task.files.push('duplicate mutation');
  const listed = store.list();
  listed[0].task.files.push('list mutation');
  const got = store.get(first.job.id);
  got.task.files.push('get mutation');
  assert.deepEqual(store.get(first.job.id).task.files, ['a']);
  const claimed = store.claim(first.job.id, 'owner');
  claimed.task.files.push('claim mutation');
  assert.deepEqual(store.get(first.job.id).task.files, ['a']);
  store.put({ ...store.get(first.job.id), state: 'dispatched', steps: { dispatch: { branch: 'work' } } });
  const completion = store.claimCompletion(first.job.id, { branch: 'work' }, { run: 1 });
  completion.task.files.push('completion mutation');
  assert.deepEqual(store.get(first.job.id).task.files, ['a']);
  other.put({ id: 'external', nested: { ok: true } });
  assert.deepEqual(store.get('external').nested, { ok: true });
});

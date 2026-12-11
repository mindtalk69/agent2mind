import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAssignmentRecords } from '../src/delegation.mjs';

// Reference copy of the pre-fix O(n^2) dedupe in readAssignmentRecords
// (src/delegation.mjs). Kept here so the equivalence test below compares the
// new single-pass implementation against the exact old behavior.
function oldDedupe(rows, multi) {
  const unique = multi
    ? rows.filter((row, index) => rows.findIndex((other) => JSON.stringify(other) === JSON.stringify(row)) === index)
    : rows;
  return unique.sort((a, b) => String((a && a.at) || '').localeCompare(String((b && b.at) || '')));
}

function readRawRows(files) {
  const rows = [];
  for (const target of files) {
    const raw = fs.readFileSync(target, 'utf8');
    for (const line of raw.split('\n')) {
      if (!line) continue;
      try { rows.push(JSON.parse(line)); } catch {}
    }
  }
  return rows;
}

function withTempLogs(fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-assign-dedupe-'));
  const prevPrivate = process.env.AGENT2MIND_ASSIGNMENT_LOG;
  const prevShared = process.env.AGENT2MIND_SHARED_ASSIGNMENT_LOG;
  const privateLog = path.join(dir, 'assignments.jsonl');
  const sharedLog = path.join(dir, 'shared', 'assignments.jsonl');
  fs.mkdirSync(path.dirname(sharedLog), { recursive: true });
  process.env.AGENT2MIND_ASSIGNMENT_LOG = privateLog;
  process.env.AGENT2MIND_SHARED_ASSIGNMENT_LOG = sharedLog;
  try {
    return fn({ dir, privateLog, sharedLog });
  } finally {
    if (prevPrivate === undefined) delete process.env.AGENT2MIND_ASSIGNMENT_LOG;
    else process.env.AGENT2MIND_ASSIGNMENT_LOG = prevPrivate;
    if (prevShared === undefined) delete process.env.AGENT2MIND_SHARED_ASSIGNMENT_LOG;
    else process.env.AGENT2MIND_SHARED_ASSIGNMENT_LOG = prevShared;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function writeLines(file, records) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, records.map((r) => JSON.stringify(r)).join('\n') + '\n');
}

// Fixture covering: mirrored duplicates across both logs, intentional repeats
// within one file, equal `at` timestamps, and rows without `at`.
function fixtureRecords() {
  return [
    { decision: 'delegate', taskId: 'T-1', at: '2026-12-01T00:00:00.000Z', evidence: { lane: 'core' } },
    { decision: 'queue', taskId: 'T-2', at: '2026-12-01T00:00:00.000Z' },
    { taskId: 'T-3', note: 'no timestamp' },
    { decision: 'blocked', taskId: 'T-4', at: '2026-12-02T00:00:00.000Z', nested: { a: [1, 2], b: { c: 'x' } } },
    { decision: 'delegate', taskId: 'T-5' },
  ];
}

test('mirrored dedupe matches the old O(n^2) algorithm exactly', () => {
  withTempLogs(({ privateLog, sharedLog }) => {
    const base = fixtureRecords();
    // Private log holds every row plus intentional in-file repeats.
    writeLines(privateLog, [...base, base[0], base[2]]);
    // Shared mirror holds a copy of every row (mirrored duplicates).
    writeLines(sharedLog, [...base]);
    const rows = readRawRows([privateLog, sharedLog]);
    const expected = oldDedupe(rows.map((r) => JSON.parse(JSON.stringify(r))), true);
    const actual = readAssignmentRecords();
    assert.deepEqual(actual, expected);
    // First-occurrence order is preserved before the stable `at` sort:
    // T-1 < T-2 share an `at`, T-3/T-5 have none, T-4 is latest.
    assert.deepEqual(actual.map((r) => r.taskId), ['T-3', 'T-5', 'T-1', 'T-2', 'T-4']);
  });
});

test('a single-file read keeps intentional repeats', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-assign-'));
  try {
    const file = path.join(dir, 'assignments.jsonl');
    const record = { decision: 'queue', taskId: 'T-9', at: '2026-12-01T00:00:00.000Z' };
    writeLines(file, [record, record, { decision: 'delegate', taskId: 'T-10' }]);
    const rows = readAssignmentRecords(file);
    assert.equal(rows.length, 3);
    // The row without `at` sorts before the dated rows; repeats are kept.
    assert.deepEqual(rows.map((r) => r.taskId), ['T-10', 'T-9', 'T-9']);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('3,000 mirrored rows read in under 300 ms (median of 3)', () => {
  withTempLogs(({ privateLog, sharedLog }) => {
    const records = Array.from({ length: 3000 }, (_, i) => ({
      decision: i % 3 === 0 ? 'queue' : 'delegate',
      taskId: `T-${i}`,
      at: new Date(Date.UTC(2026, 11, 1, 0, 0, Math.floor(i / 10), (i % 10) * 100)).toISOString(),
    }));
    writeLines(privateLog, records);
    writeLines(sharedLog, records);
    const times = [];
    let rows;
    for (let i = 0; i < 3; i++) {
      const start = process.hrtime.bigint();
      rows = readAssignmentRecords();
      times.push(Number(process.hrtime.bigint() - start) / 1e6);
    }
    times.sort((a, b) => a - b);
    assert.equal(rows.length, 3000);
    assert.ok(
      times[1] < 300,
      `median read took ${times[1].toFixed(1)} ms (runs: ${times.map((t) => t.toFixed(1)).join(', ')} ms), expected < 300 ms`
    );
  });
});

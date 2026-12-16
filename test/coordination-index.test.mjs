import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as coordination from '../src/coordination.mjs';

const { listCoordinationProjects, readCoordination, readCoordinationInbox, resetCoordinationCache } = coordination;

function logs() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-index-'));
  return { dir, file: path.join(dir, 'events.jsonl'), shared: path.join(dir, 'shared.jsonl'), inbox: path.join(dir, 'inbox.jsonl') };
}
function event(i, extra = {}) {
  return { id: `id-${i}`, type: i % 9 ? 'worker.done' : 'notification', at: new Date(1_700_000_000_000 + i * 1000).toISOString(), project: `p${i % 4}`, correlationId: `c${i % 7}`, to: i % 2 ? 'hermes' : 'owner', n: i, ...extra };
}
function oldRead({ file, shared, limit = 500, project = null, correlationId = null, since = null }) {
  const seen = new Map();
  for (const target of [shared, file]) {
    if (!target) continue;
    let raw;
    try { raw = fs.readFileSync(path.resolve(target), 'utf8'); } catch { continue; }
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const value = JSON.parse(line);
        if (!value || !value.type || !value.id) continue;
        if (project && value.project && value.project !== project) continue;
        if (correlationId && value.correlationId !== correlationId) continue;
        if (since && String(value.at || '') < String(since)) continue;
        seen.set(value.id, value);
      } catch {}
    }
  }
  return [...seen.values()].sort((a, b) => String(a.at || '').localeCompare(String(b.at || '')) || String(a.id).localeCompare(String(b.id)))
    .slice(-Math.max(1, Math.min(Number(limit) || 500, 2000)));
}
function oldInbox({ file, limit = 50, owner }) {
  let raw;
  try { raw = fs.readFileSync(path.resolve(file), 'utf8'); } catch { raw = ''; }
  return raw.split('\n').filter((line) => line.trim()).map((line) => {
    try { return JSON.parse(line); } catch { return null; }
  }).filter((value) => value && (value.type === 'notification' || value.type === 'supervision.report'))
    .filter((value) => !(typeof owner === 'string' && owner.length) || !value.to || value.to === 'hermes' || value.to === owner)
    .slice(-Math.max(1, Math.min(Number(limit) || 50, 200))).reverse();
}
function jsonlPayloadBytes(lines) {
  return lines.reduce((total, line) => total + Buffer.byteLength(line.endsWith('\n') ? line.slice(0, -1) : line), 0);
}
function countReadSyncBytes(fn) {
  const original = fs.readSync;
  let bytes = 0;
  fs.readSync = function readSyncCountingWrapper(...args) {
    const result = original.apply(this, args);
    if (typeof result === 'number') bytes += result;
    else if (result && typeof result.bytesRead === 'number') bytes += result.bytesRead;
    return result;
  };
  try {
    const value = fn();
    return { bytes, value };
  } finally {
    fs.readSync = original;
  }
}

test('lists distinct projects from both warm indexes without reading payloads', (t) => {
  const { dir, file, shared } = logs();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(shared, [event(1), event(2)].map(JSON.stringify).join('\n') + '\n');
  fs.writeFileSync(file, [event(5), event(3), event(4, { project: null }), event(0, { id: undefined, project: 'invalid' })].map(JSON.stringify).join('\n') + '\n');
  assert.equal(readCoordination({ file, shared, limit: 1 }).events[0].project, 'p1');

  const { bytes, value } = countReadSyncBytes(() => listCoordinationProjects({ file, shared }));
  assert.deepEqual(value.sort(), ['p1', 'p2', 'p3']);
  assert.equal(bytes, 0);
});

test('grouped windows match fleet and per-project reads over mixed logs', (t) => {
  const { dir, file, shared } = logs();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const sharedRows = [
    event(15, { project: null, id: 'common' }),
    event(9, { project: 'A', id: 'mirror' }),
    event(5, { project: 'A', id: 'scope-change' }),
    event(7, { project: 'B', id: 'moves-to-common' }),
    event(8, { project: 'A', id: 'e\u0301' }),
    event(8, { project: null, id: 'é' }),
    event(1, { project: '__proto__' }),
  ];
  const fileRows = [
    event(11, { project: 'B', id: 'scope-change' }),
    event(9, { project: 'A', id: 'mirror', detail: 'private copy' }),
    event(13, { project: 'A', id: 'common' }),
    event(4, { project: null, id: 'moves-to-common' }),
    event(8, { project: 'A', id: 'é' }),
    event(18, { project: 'invalid', id: undefined }),
  ];
  fs.writeFileSync(shared, sharedRows.map(JSON.stringify).join('\n') + '\n{broken}\n');
  fs.writeFileSync(file, fileRows.map(JSON.stringify).join('\n') + '\n{"torn":');
  const projectNames = ['A', 'B', '__proto__'];
  for (const limit of [1, 3, 5, undefined, Infinity]) {
    for (const filters of [{}, { since: event(8).at }, { correlationId: 'c1' }]) {
      const options = { file, shared, limit, ...filters };
      const grouped = coordination.readCoordinationByProject({ ...options, includeFleet: true });
      assert.deepEqual([...grouped.projects.keys()], projectNames);
      assert.deepEqual(grouped.events, readCoordination(options).events);
      for (const project of projectNames) {
        assert.deepEqual(grouped.projects.get(project), readCoordination({ ...options, project }).events, `${project}, limit ${limit}`);
      }
    }
  }
  const lengths = [...sharedRows, ...fileRows].map((row) => Buffer.byteLength(JSON.stringify(row)));
  const grouped = countReadSyncBytes(() => coordination.readCoordinationByProject({ file, shared, limit: 1, includeFleet: true }));
  // B and __proto__ share the fleet's latest record. A's latest is its private replacement.
  assert.equal(grouped.bytes, lengths[0] + lengths[sharedRows.length + 2]);
  const unreadable = coordination.readCoordinationByProject({ shared, file: dir, includeFleet: true });
  assert.deepEqual(unreadable.warnings, readCoordination({ shared, file: dir }).warnings);
  assert.equal(unreadable.warnings.length, 1);
});

test('indexed results equal the old reader over overlapping, invalid, and torn logs', () => {
  const l = logs();
  const shared = Array.from({ length: 5200 }, (_, i) => event(i));
  const primary = Array.from({ length: 5100 }, (_, i) => event(i, { detail: 'primary' }));
  shared[25] = { ...shared[25], detail: 'shared' };
  fs.writeFileSync(l.shared, shared.map(JSON.stringify).join('\n') + '\n{broken}\n');
  fs.writeFileSync(l.file, primary.map(JSON.stringify).join('\n') + '\n{"torn":');
  const limits = [undefined, 1, 7, 500, 2000, 2500, 0];
  const projects = [undefined, 'p0', 'p1', 'p2', 'p3', 'missing'];
  const correlations = [undefined, 'c0', 'c2', 'c6', 'missing'];
  const sinces = [undefined, new Date(1_700_000_000_000 + 1000 * 1000).toISOString(), new Date(1_700_000_000_000 + 4000 * 1000).toISOString()];
  for (const limit of limits) for (const project of projects) for (const correlationId of correlations) for (const since of sinces) {
    const option = { ...l, limit, project, correlationId, since };
    resetCoordinationCache();
    assert.deepEqual(readCoordination(option).events, oldRead(option));
  }
});

test('inbox owner and limit filtering match the old reader', () => {
  const l = logs();
  const values = Array.from({ length: 350 }, (_, i) => event(i, { type: i % 2 ? 'notification' : 'worker.done' }));
  values.push({ ...event(400), id: 'report', type: 'supervision.report', to: 'owner' });
  fs.writeFileSync(l.inbox, values.map(JSON.stringify).join('\n') + '\n{invalid}\n{"torn":');
  for (const limit of [undefined, 1, 19, 200, 400, 0]) for (const owner of [undefined, 'owner', 'other', 'hermes']) {
    const option = { file: l.inbox, limit, owner };
    resetCoordinationCache();
    assert.deepEqual(readCoordinationInbox(option).events, oldInbox(option));
  }
});

test('append, torn-line completion, tail fingerprint and compaction are incremental and correct', () => {
  const l = logs();
  fs.writeFileSync(l.file, JSON.stringify(event(1)) + '\n');
  resetCoordinationCache();
  assert.deepEqual(readCoordination({ ...l }).events.map((e) => e.id), ['id-1']);
  const second = JSON.stringify(event(2));
  fs.appendFileSync(l.file, second.slice(0, 20));
  assert.deepEqual(readCoordination({ ...l }).events.map((e) => e.id), ['id-1']);
  fs.appendFileSync(l.file, second.slice(20) + '\n');
  assert.deepEqual(readCoordination({ ...l }).events.map((e) => e.id), ['id-1', 'id-2']);
  const tail = JSON.stringify(event(3, { padding: 'x'.repeat(5000) }));
  fs.appendFileSync(l.file, tail.slice(0, -1));
  const before = readCoordination({ ...l }).events.map((e) => e.id);
  fs.appendFileSync(l.file, '\n' + JSON.stringify(event(4)) + '\n');
  assert.deepEqual(readCoordination({ ...l }).events.map((e) => e.id), [...before, 'id-4']);
  fs.writeFileSync(l.file, JSON.stringify(event(5)) + '\n');
  assert.deepEqual(readCoordination({ ...l }).events.map((e) => e.id), ['id-5']);
});

test('same-size rewrites with changed torn tail do not reuse stale cache entries', () => {
  const l = logs();
  const first = JSON.stringify(event(1)) + '\n';
  const staleTail = JSON.stringify(event(2)).slice(0, 40);
  fs.writeFileSync(l.file, first + staleTail);
  resetCoordinationCache();
  assert.deepEqual(readCoordination({ ...l }).events.map((e) => e.id), ['id-1']);
  const replacement = JSON.stringify(event(3)).slice(0, 40);
  assert.equal(Buffer.byteLength(replacement), Buffer.byteLength(staleTail));
  fs.writeFileSync(l.file, first + replacement);
  assert.deepEqual(readCoordination({ ...l }).events.map((e) => e.id), ['id-1']);
  fs.appendFileSync(l.file, JSON.stringify(event(4)) + '\n');
  assert.deepEqual(readCoordination({ ...l }).events.map((e) => e.id), ['id-1']);
  fs.appendFileSync(l.file, '\n' + JSON.stringify(event(5)) + '\n');
  assert.deepEqual(readCoordination({ ...l }).events.map((e) => e.id), ['id-1', 'id-5']);
});

test('large unchanged reads use the index structurally and remain faster', (t) => {
  const l = logs();
  const rows = [];
  let bytes = 0;
  for (let i = 0; bytes < 20 * 1024 * 1024; i++) {
    const row = JSON.stringify(event(i, { payload: 'x'.repeat(900) })) + '\n';
    rows.push(row); bytes += Buffer.byteLength(row);
  }
  fs.writeFileSync(l.file, rows.join(''));
  resetCoordinationCache();
  const time = (fn) => { const start = process.hrtime.bigint(); fn(); return Number(process.hrtime.bigint() - start) / 1e6; };
  const cold = time(() => { resetCoordinationCache(); readCoordination({ ...l, limit: 50 }); });
  const warmRead = countReadSyncBytes(() => readCoordination({ ...l, limit: 50 }));
  const warm = time(() => readCoordination({ ...l, limit: 50 }));
  const selectedBytes = jsonlPayloadBytes(rows.slice(-50));
  assert.ok(warmRead.bytes <= selectedBytes + 8 * 1024, `expected warm read ${warmRead.bytes} bytes <= selected ${selectedBytes} + 8 KiB`);
  t.diagnostic(`warm ${warm.toFixed(1)}ms vs cold/5 ${(cold / 5).toFixed(1)}ms`);

  const appended = Array.from({ length: 10 }, (_, i) => JSON.stringify(event(200000 + i)) + '\n');
  const appendedBytes = appended.reduce((total, row) => total + Buffer.byteLength(row), 0);
  fs.appendFileSync(l.file, appended.join(''));
  const appendedRead = countReadSyncBytes(() => readCoordination({ ...l, limit: 50 }));
  assert.equal(appendedRead.value.events.length, 50);
  const selectedAfterAppendBytes = jsonlPayloadBytes([...rows.slice(-40), ...appended]);
  assert.ok(appendedRead.bytes <= appendedBytes + selectedAfterAppendBytes + 8 * 1024, `expected appended read ${appendedRead.bytes} bytes <= appended ${appendedBytes} + selected ${selectedAfterAppendBytes} + 8 KiB`);
  assert.deepEqual(appendedRead.value.events.slice(-10).map((e) => e.id), appended.map((row) => JSON.parse(row).id));
  t.diagnostic(`20 MiB log cold=${cold.toFixed(1)}ms warm=${warm.toFixed(1)}ms warmRead=${warmRead.bytes}B appendedRead=${appendedRead.bytes}B`);
});

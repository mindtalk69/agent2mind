import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readCoordination, resetCoordinationCache } from '../src/coordination.mjs';

function logs() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'coord-index-'));
  return { dir, file: path.join(dir, 'events.jsonl'), shared: path.join(dir, 'shared.jsonl') };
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

test('indexed results equal the old reader over overlapping, invalid, and torn logs', () => {
  const l = logs();
  const shared = Array.from({ length: 5200 }, (_, i) => event(i));
  const primary = Array.from({ length: 5100 }, (_, i) => event(i, { detail: 'primary' }));
  shared[25] = { ...shared[25], detail: 'shared' };
  fs.writeFileSync(l.shared, shared.map(JSON.stringify).join('\n') + '\n{broken}\n');
  fs.writeFileSync(l.file, primary.map(JSON.stringify).join('\n') + '\n{"torn":');
  const opts = [{}, { limit: 1 }, { limit: 77 }, { limit: 2000 }, { project: 'p1' }, { project: 'p2', limit: 23 },
    { correlationId: 'c2' }, { project: 'p3', correlationId: 'c4' },
    { since: new Date(1_700_000_000_000 + 3000 * 1000).toISOString() },
    { project: 'p0', correlationId: 'c0', since: new Date(1_700_000_000_000 + 1000 * 1000).toISOString(), limit: 40 }];
  for (const option of opts) {
    resetCoordinationCache();
    assert.deepEqual(readCoordination({ ...l, ...option }).events, oldRead({ ...l, ...option }));
  }
});

test('incrementally completes torn append and rebuilds after rewrite', () => {
  const l = logs();
  fs.writeFileSync(l.file, JSON.stringify(event(1)) + '\n');
  resetCoordinationCache();
  assert.deepEqual(readCoordination({ ...l }).events.map((e) => e.id), ['id-1']);
  const next = JSON.stringify(event(2));
  fs.appendFileSync(l.file, next.slice(0, 20));
  assert.deepEqual(readCoordination({ ...l }).events.map((e) => e.id), ['id-1']);
  fs.appendFileSync(l.file, next.slice(20) + '\n');
  assert.deepEqual(readCoordination({ ...l }).events.map((e) => e.id), ['id-1', 'id-2']);
  fs.writeFileSync(l.file, JSON.stringify(event(3)) + '\n');
  assert.deepEqual(readCoordination({ ...l }).events.map((e) => e.id), ['id-3']);
});

test('large unchanged reads are substantially faster and appends remain incremental', (t) => {
  const l = logs();
  const rows = Array.from({ length: 125000 }, (_, i) => JSON.stringify(event(i, { payload: 'x'.repeat(120) })) + '\n').join('');
  fs.writeFileSync(l.file, rows);
  resetCoordinationCache();
  const time = (fn) => { const start = process.hrtime.bigint(); fn(); return Number(process.hrtime.bigint() - start) / 1e6; };
  const cold = time(() => { resetCoordinationCache(); readCoordination({ ...l, limit: 0 }); });
  const warm = time(() => readCoordination({ ...l, limit: 0 }));
  assert.ok(warm < cold / 20, `expected warm ${warm.toFixed(1)}ms < cold/20 ${cold.toFixed(1)}ms`);
  fs.appendFileSync(l.file, Array.from({ length: 10 }, (_, i) => JSON.stringify(event(130000 + i)) + '\n').join(''));
  assert.equal(readCoordination({ ...l, limit: 20 }).events.length, 20);
  t.diagnostic(`large log cold=${cold.toFixed(1)}ms warm=${warm.toFixed(1)}ms`);
});

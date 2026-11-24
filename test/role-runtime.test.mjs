import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { recordModelUse, readModelUse, modelUsageFile } from '../src/role-runtime.mjs';

test('recordModelUse appends configured-vs-actual + fallback lines and readModelUse reads them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-usage-'));
  const file = path.join(dir, 'model-usage.jsonl');
  const r1 = recordModelUse({ role: 'planner', project: 'bais-malware', configured: 'opus', actual: 'fable', fallback: true, via: 'claude', detail: 'fallback' }, { file });
  assert.equal(r1.ok, true);
  const r2 = recordModelUse({ role: 'planner', project: 'bais-malware', configured: 'openrouter/free', actual: 'openrouter/free', fallback: true, via: 'openrouter' }, { file });
  assert.equal(r2.ok, true);

  const rows = readModelUse({ file });
  assert.equal(rows.length, 2);
  assert.equal(rows[0].role, 'planner');
  assert.equal(rows[0].configured, 'opus');
  assert.equal(rows[0].actual, 'fable');
  assert.equal(rows[0].fallback, true);
  assert.equal(rows[1].via, 'openrouter');
  assert.ok(rows[0].at, 'timestamp present');
});

test('readModelUse returns [] for a missing file and caps detail length', () => {
  assert.deepEqual(readModelUse({ file: '/nonexistent/usage.jsonl' }), []);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-usage2-'));
  const file = path.join(dir, 'm.jsonl');
  recordModelUse({ role: 'reviewer', actual: 'k3.1-pro', detail: 'x'.repeat(2000) }, { file });
  recordModelUse({ role: 'reviewer', actual: 'k3.1-pro' }, { file });
  const rows = readModelUse({ file });
  assert.equal(rows.length, 2);
  assert.ok(rows[0].detail.length <= 500, 'detail is capped');
  // modelUsageFile points into the state dir, not the repo
  assert.ok(modelUsageFile().includes('model-usage.jsonl'));
});

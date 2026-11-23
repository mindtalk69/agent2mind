import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cliModels } from '../src/scan.mjs';
import { DISCOVERABLE } from '../src/discovery.mjs';

const def = { id: 'opencode', bin: 'opencode', modelsCmd: ['models'] };
const NOW = Date.parse('2026-11-18T12:00:00Z');

test('lists the CLI models, caches them, and re-asks only after the TTL', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cli-')), 'm.json');
  let calls = 0;
  const run = () => { calls += 1; return 'opencode-go/glm-5.3-flash\nopencode-go/glm-5.3\n\nnot a model id!\n'; };
  assert.deepEqual(cliModels(def, { file, now: NOW, run }), ['opencode-go/glm-5.3-flash', 'opencode-go/glm-5.3']);
  cliModels(def, { file, now: NOW + 3600e3, run });
  assert.equal(calls, 1, 'cached within 6 h');
  cliModels(def, { file, now: NOW + 7 * 3600e3, run });
  assert.equal(calls, 2);
});

test('a failing CLI keeps the last good list; no command means no models', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cli-')), 'm.json');
  cliModels(def, { file, now: NOW, run: () => 'a/b\n' });
  assert.deepEqual(cliModels(def, { file, now: NOW + 7 * 3600e3, run: () => { throw new Error('timeout'); } }), ['a/b']);
  assert.deepEqual(cliModels({ id: 'x', bin: 'x' }, { file, now: NOW }), []);
});

test('qwen --list-models: "Name (id)" rows advertise both, the header is dropped', () => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'cli-')), 'm.json');
  const qwen = DISCOVERABLE.find((a) => a.id === 'qwen');
  assert.deepEqual(qwen.modelsCmd, ['--list-models']);
  const out = 'MODEL\nQwen4-Max (qmodel_latest)\nQwen3.8-Max (qmodel_38max)\nQwen3.8-Flash (qfmodel)\n';
  assert.deepEqual(cliModels({ ...qwen, bin: 'qwen' }, { file, now: NOW, run: () => out }),
    ['Qwen4-Max', 'qmodel_latest', 'Qwen3.8-Max', 'qmodel_38max', 'Qwen3.8-Flash', 'qfmodel']);
});

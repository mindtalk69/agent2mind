import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAiderConfig } from '../src/scan.mjs';

function tmpFile(content) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-aider-'));
  const file = path.join(dir, '.aider.conf.yml');
  if (content != null) fs.writeFileSync(file, content);
  return { dir, file };
}

test('readAiderConfig reads a top-level model key', () => {
  const { file } = tmpFile('model: azure/gpt-5.5\n');
  const cfg = readAiderConfig(file);
  assert.equal(cfg.present, true);
  assert.equal(cfg.model, 'azure/gpt-5.5');
});

test('readAiderConfig strips quotes and a trailing comment', () => {
  const { file } = tmpFile('model: "azure/gpt-5.5"  # coding lane\n');
  assert.equal(readAiderConfig(file).model, 'azure/gpt-5.5');
});

test('a comment or an indented key does not count', () => {
  const { file } = tmpFile('# model: x\nother:\n  model: y\n');
  const cfg = readAiderConfig(file);
  assert.equal(cfg.present, true);
  assert.equal(cfg.model, null);
});

test('a missing file is absent', () => {
  const { dir } = tmpFile(null);
  const missing = readAiderConfig(path.join(dir, '.aider.conf.yml'));
  assert.equal(missing.present, false);
  assert.equal(missing.model, null);
});

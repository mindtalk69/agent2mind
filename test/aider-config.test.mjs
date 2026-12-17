import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { aiderConfig } from '../src/provider-adapters.mjs';
import { readAiderConfig } from '../src/scan.mjs';

const clean = raw => aiderConfig(raw, { kind: 'azure-foundry' }, { home: '/target/account', model: 'gpt-5.5' }).after;

test('Aider removes an emptied set-env block without changing the header, model or other settings', () => {
  const header = '# Aider configuration\n# Operator defaults\nmodel: azure/gpt-5.5\n';
  const block = 'set-env:\n  - AZURE_API_BASE=https://example.openai.azure.com\n  - AZURE_API_VERSION=2024-10-21\n';
  const tail = '# Keep this\nauto-commits: false\n';
  assert.equal(clean(header + block + tail), header + tail);
});

test('Aider preserves operator items, comments, CRLF and unrelated lists on repeated cleanup', () => {
  const start = 'set-env: # overrides\r\n  - FOO=bar\r\n  # operator note\r\n';
  const stale = '  - AZURE_API_KEY=\r\n  - "OPENAI_API_BASE=old"\r\n  - OPENAI_BASE_URL=old\r\n  - OPENAI_API_KEY=\r\n';
  const end = '  - OPENAI_API_KEY_EXTRA=keep\r\nother:\r\n  - OPENAI_API_BASE=keep';
  const after = clean(start + stale + end);
  assert.equal(after, start + end);
  assert.equal(clean(after), after);
});

test('Aider leaves absent, nested and non-block set-env settings untouched', () => {
  for (const raw of ['', 'model: azure/gpt-5.5', 'set-env: OPENAI_API_BASE=old\n',
    'set-env: [OPENAI_API_BASE=old]\n', 'other:\n  set-env:\n    - OPENAI_API_BASE=keep\n']) {
    assert.equal(clean(raw), raw);
  }
});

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

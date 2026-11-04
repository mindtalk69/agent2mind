import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { codebaseDigest } from '../src/codebase.mjs';

test('codebaseDigest inventories source, skips node_modules and redacts keys', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-code-'));
  try {
    fs.mkdirSync(path.join(dir, 'src'));
    fs.mkdirSync(path.join(dir, 'node_modules'));
    fs.writeFileSync(path.join(dir, 'README.md'), '# Demo\n');
    fs.writeFileSync(path.join(dir, 'src', 'app.js'), 'export const token = "sk-test-0123456789abcdef";\n');
    fs.writeFileSync(path.join(dir, 'node_modules', 'dep.js'), 'SHOULD_NOT_APPEAR\n');
    const out = codebaseDigest(dir, 8000);
    assert.match(out, /README/);
    assert.match(out, /src\/app\.js/);
    assert.doesNotMatch(out, /node_modules/);
    assert.doesNotMatch(out, /sk-test-0123456789abcdef/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('redaction keeps the key name and never emits a literal $1', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-code-'));
  try {
    fs.writeFileSync(path.join(dir, 'README.md'), '# Demo\n');
    fs.writeFileSync(path.join(dir, 'app.js'), 'const api_key = "abcdefgh12345678";\n');
    const out = codebaseDigest(dir, 8000);
    assert.match(out, /api_key/);
    assert.doesNotMatch(out, /\$1/);
    assert.doesNotMatch(out, /abcdefgh12345678/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('codebaseDigest includes untracked source in a git repo', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-code-'));
  try {
    fs.writeFileSync(path.join(dir, 'README.md'), '# Demo\n');
    execFileSync('git', ['init', '-q'], { cwd: dir });
    execFileSync('git', ['add', 'README.md'], { cwd: dir });
    fs.writeFileSync(path.join(dir, 'untracked.js'), 'export const b = 2;\n');
    const out = codebaseDigest(dir, 8000);
    assert.match(out, /untracked\.js/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

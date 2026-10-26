import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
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

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

// The service runs as orca and imports/reads these files directly. A 600 file
// puts it into a systemd restart loop (EACCES), which looks like "the server is
// not loaded". Keep source/data/public/tool files readable by the service user.
const ROOT = path.resolve(import.meta.dirname, '..');
const DIRS = ['src', 'data', 'public', 'tools'];
const EXT = new Set(['.mjs', '.js', '.json', '.css', '.html', '.sh']);

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (EXT.has(path.extname(entry.name))) out.push(full);
  }
  return out;
}

test('service-read files are not owner-only', () => {
  const bad = [];
  for (const dir of DIRS) {
    for (const file of walk(path.join(ROOT, dir))) {
      if (!(fs.statSync(file).mode & 0o004)) bad.push(path.relative(ROOT, file));
    }
  }
  assert.deepEqual(bad, [], `chmod 644 these files for the orca service: ${bad.join(', ')}`);
});

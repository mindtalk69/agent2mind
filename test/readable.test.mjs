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
// Runtime caches the service writes as its own (owner) user and keeps private on purpose.
// provider-credits.json holds account balances (PRD T10b); it is git-ignored.
const OWNER_ONLY = new Set(['data/provider-credits.json', 'data/fleet-audit-state.json', 'data/notices-state.json']);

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
      const rel = path.relative(ROOT, file);
      if (!OWNER_ONLY.has(rel) && !(fs.statSync(file).mode & 0o004)) bad.push(rel);
    }
  }
  assert.deepEqual(bad, [], `chmod 644 these files for the orca service: ${bad.join(', ')}`);
});

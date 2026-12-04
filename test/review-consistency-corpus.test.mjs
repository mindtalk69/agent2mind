import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(new URL('../scripts/review-consistency-corpus.mjs', import.meta.url));
const cleanReport = '## Findings\n\nNo findings.\n';
const acceptingVerdict = '{"verdict":"accept","findings":[]}';

function tempRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function writePair(root, worktree, name, verdict, report = cleanReport) {
  const dir = path.join(root, worktree, 'tasks', 'reviews');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `${name}.md`), report);
  fs.writeFileSync(path.join(dir, `${name}.verdict.json`), verdict);
}

function run(root) {
  return spawnSync(process.execPath, [entry, root], { encoding: 'utf8', timeout: 5000 });
}

test('review consistency corpus reports inconsistent verdicts and totals', (t) => {
  const root = tempRoot(t);
  writePair(root, 'wt-a', 'ok', acceptingVerdict);
  writePair(root, 'wt-a', 'bad', '{"verdict":"accept","findings":[{"id":"S1","severity":"should-fix","file":"x","line":1,"summary":"y"}]}');
  writePair(root, 'wt-b', 'ok', acceptingVerdict);
  writePair(root, 'wt-b', 'broken', '{not json');
  writePair(root, 'wt-b', 'orphan', acceptingVerdict);
  fs.rmSync(path.join(root, 'wt-b', 'tasks', 'reviews', 'orphan.md'));
  fs.mkdirSync(path.join(root, 'wt-c'), { recursive: true });

  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, 'bad.verdict.json\n# total 2 inconsistent 1\n');
});

test('review consistency corpus accepts a missing root', (t) => {
  const root = tempRoot(t);
  fs.rmSync(root, { recursive: true, force: true });

  const result = run(root);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, '# total 0 inconsistent 0\n');
});

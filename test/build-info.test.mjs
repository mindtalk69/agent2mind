import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBuildInfo, buildLabel, gitFacts } from '../src/build-info.mjs';

function fakeRepo(version = '1.2.3') {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-build-'));
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ version }));
  return root;
}

function fakeGit(state) {
  const calls = [];
  const impl = (cmd, args) => {
    calls.push(args);
    const sub = args.slice(4);
    if (!state.repo) return { status: 128, stdout: '', stderr: 'not a git repository' };
    if (sub[0] === 'rev-parse') return { status: 0, stdout: state.head + '\n' };
    if (sub[0] === 'branch') return { status: 0, stdout: 'main\n' };
    if (sub[0] === 'log') return { status: 0, stdout: '2026-11-12T11:36:00+07:00\n' };
    if (sub[0] === 'status') return { status: 0, stdout: state.dirty ? ' M src/x.mjs\n' : '' };
    return { status: 1, stdout: '' };
  };
  return { impl, calls };
}

test('reports the version and the commit that was running at start', () => {
  const read = createBuildInfo({ root: fakeRepo(), spawnImpl: fakeGit({ repo: true, head: '6e7d19b' }).impl, env: {} });
  const b = read();
  assert.equal(b.version, '1.2.3');
  assert.equal(b.commit, '6e7d19b');
  assert.equal(b.branch, 'main');
  assert.equal(b.dirty, false);
  assert.equal(b.restartNeeded, false);
  assert.equal(buildLabel(b), 'v1.2.3 · 6e7d19b (main)');
});

test('flags restartNeeded when the checkout moved past the running commit', () => {
  const state = { repo: true, head: '6e7d19b' };
  const read = createBuildInfo({ root: fakeRepo(), spawnImpl: fakeGit(state).impl, env: {} });
  state.head = 'abc1234';
  const b = read();
  assert.equal(b.commit, '6e7d19b', 'the running commit does not change');
  assert.equal(b.restartNeeded, true);
  assert.equal(b.pendingCommit, 'abc1234');
  assert.match(buildLabel(b), /restart to load abc1234/);
});

test('scopes git trust to the repository (service runs as another account)', () => {
  const root = fakeRepo();
  const g = fakeGit({ repo: true, head: '6e7d19b' });
  gitFacts(root, g.impl);
  assert.ok(g.calls.length > 0);
  for (const args of g.calls) assert.deepEqual(args.slice(0, 4), ['-c', `safe.directory=${root}`, '-C', root]);
});

test('marks tracked changes as dirty', () => {
  const read = createBuildInfo({ root: fakeRepo(), spawnImpl: fakeGit({ repo: true, head: '6e7d19b', dirty: true }).impl, env: {} });
  assert.match(buildLabel(read()), /6e7d19b\+dirty/);
});

test('without git it falls back to A2M_BUILD, then to unknown', () => {
  const noGit = fakeGit({ repo: false }).impl;
  const packaged = createBuildInfo({ root: fakeRepo(), spawnImpl: noGit, env: { A2M_BUILD: 'release-7' } })();
  assert.equal(packaged.commit, 'release-7');
  assert.equal(packaged.restartNeeded, false);
  const bare = createBuildInfo({ root: fakeRepo(), spawnImpl: noGit, env: {} })();
  assert.equal(bare.commit, null);
  assert.equal(buildLabel(bare), 'v1.2.3 · build unknown');
});

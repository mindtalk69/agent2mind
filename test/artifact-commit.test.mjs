import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { materializeArtifacts } from '../src/artifact-commit.mjs';

const branch = 'agent/codex/artifacts';
const MiB = 1024 * 1024;

function fixture(t, prepare = () => {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-artifact-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const projectRoot = path.join(dir, 'project');
  fs.mkdirSync(projectRoot);
  const git = (...args) => execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 'test@example.com');
  git('config', 'user.name', 'Test');
  fs.writeFileSync(path.join(projectRoot, 'keep.txt'), 'unchanged\n');
  prepare(projectRoot, dir);
  git('add', '-A');
  git('commit', '-qm', 'base');
  const write = (artifacts, allowedFiles = ['src/result.txt']) => materializeArtifacts({
    projectRoot, base: 'main', branch, author: 'codex', allowedFiles, artifacts
  });
  const assertNoWorktree = () => {
    assert.equal(git('worktree', 'list', '--porcelain').match(/^worktree /gm)?.length, 1);
    assert.equal(git('branch', '--list', branch), '');
    const worktrees = path.join(dir, '.worktrees', 'project');
    if (fs.existsSync(worktrees)) assert.deepEqual(fs.readdirSync(worktrees), []);
  };
  return { dir, projectRoot, write, git, assertNoWorktree };
}

test('commits only the supplied literal paths in the project worktree and skips Git hooks', async (t) => {
  const f = fixture(t, (root) => fs.writeFileSync(path.join(root, 'literalA.txt'), 'keep\n'));
  const hooks = path.join(f.projectRoot, '.git', 'hooks');
  for (const hook of ['post-checkout', 'pre-commit', 'fsmonitor']) {
    fs.writeFileSync(path.join(hooks, hook), '#!/bin/sh\ntouch hook-ran\nexit 1\n', { mode: 0o755 });
  }
  f.git('config', 'core.fsmonitor', path.join(hooks, 'fsmonitor'));
  const artifacts = [{ path: 'src/result.txt', text: 'hello\n' }, { path: 'literal[AB].txt', text: 'literal\n' }];
  const result = await f.write(artifacts, ['src/result.txt', 'literal[AB].txt', 'keep.txt']);
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(path.dirname(result.worktree), path.join(f.dir, '.worktrees', 'project'));
  assert.equal(result.commits, 1);
  assert.deepEqual(result.files, artifacts.map((artifact) => artifact.path));
  assert.equal(f.git('rev-list', '--count', `main..${branch}`), '1');
  assert.equal(f.git('show', '-s', '--format=%an <%ae>%n%s', branch),
    'codex <codex@agent2mind.local>\nagent(codex): agent/codex/artifacts');
  assert.equal(f.git('diff', '--name-only', 'main', branch), 'literal[AB].txt\nsrc/result.txt');
  assert.equal(f.git('show', `${branch}:src/result.txt`), 'hello');
  assert.equal(fs.readFileSync(path.join(result.worktree, 'src/result.txt'), 'utf8'), 'hello\n');
  assert.match(fs.readFileSync(path.join(result.worktree, '.agent-status'), 'utf8'),
    /^state=done agent=codex base=main finished=\S+ exit=0 commits=1 artifacts=[a-f0-9]{64}\s*$/);
  assert.equal(fs.existsSync(path.join(result.worktree, 'hook-ran')), false);
  assert.equal(fs.existsSync(path.join(f.projectRoot, 'src')), false);
});

test('refuses invalid artifact paths before creating a branch or writing any artifact', async (t) => {
  const f = fixture(t);
  for (const [artifactPath, allow] of [
    ['keep.txt', false], ['src/../keep.txt', true], [path.join(f.dir, 'outside.txt'), true],
    ['src/a\0b', true], ['src\\..\\keep.txt', true], ['.git', true], ['.agent-status', true]
  ]) {
    const result = await f.write([{ path: 'src/result.txt', text: 'hello' }, { path: artifactPath, text: 'bad' }],
      ['src/result.txt', ...(allow ? [artifactPath] : [])]);
    assert.equal(result.error, 'artifact_path_not_allowed', JSON.stringify(artifactPath));
    f.assertNoWorktree();
  }
  assert.equal(fs.readFileSync(path.join(f.projectRoot, 'keep.txt'), 'utf8'), 'unchanged\n');
  assert.equal(fs.existsSync(path.join(f.dir, 'outside.txt')), false);
});

test('refuses non-text artifacts and byte or file count limits before creating a worktree', async (t) => {
  const f = fixture(t);
  const files = (count, text) => Array.from({ length: count }, (_, index) => ({ path: `out-${index}`, text }));
  for (const [artifacts, error] of [
    [null, 'artifact_not_text'], [[{ path: 'src/result.txt', text: Buffer.from('bytes') }], 'artifact_not_text'],
    [files(1, 'é'.repeat(MiB / 2 + 1)), 'artifact_too_large'],
    [files(5, 'x'.repeat(MiB)), 'artifact_too_large'],
    [files(33, ''), 'artifact_too_large']
  ]) {
    const result = await f.write(artifacts, artifacts?.map((artifact) => artifact.path));
    assert.equal(result.error, error);
    f.assertNoWorktree();
  }
});

test('refuses an existing branch and preserves its head', async (t) => {
  const f = fixture(t);
  f.git('branch', branch);
  const head = f.git('rev-parse', branch);
  const result = await f.write([{ path: 'src/result.txt', text: 'hello' }]);
  assert.equal(result.error, 'artifact_branch_exists');
  assert.equal(f.git('rev-parse', branch), head);
  assert.equal(f.git('worktree', 'list', '--porcelain').match(/^worktree /gm)?.length, 1);
});

test('reuses exactly the recorded artifacts, including a file already present on the base', async (t) => {
  const f = fixture(t);
  const artifacts = [{ path: 'src/result.txt', text: 'héllo\n' }, { path: 'keep.txt', text: 'unchanged\n' }];
  const allowed = ['src/result.txt', 'keep.txt', 'other.txt'];
  const first = await f.write(artifacts, allowed);
  assert.equal(first.ok, true, JSON.stringify(first));
  const head = f.git('rev-parse', branch);
  assert.deepEqual(await f.write(artifacts.toReversed(), allowed), { ok: true, commits: 1, reused: true });
  for (const mismatch of [
    [{ path: 'src/result.txt', text: 'changed\n' }, artifacts[1]],
    [{ path: 'other.txt', text: artifacts[0].text }, artifacts[1]],
    [artifacts[0]]
  ]) {
    assert.equal((await f.write(mismatch, allowed)).error, 'artifact_branch_exists');
  }
  assert.equal(f.git('rev-parse', branch), head);
  assert.equal(f.git('worktree', 'list', '--porcelain').match(/^worktree /gm)?.length, 2);
});

test('reuses a commit with a legacy marker only after checking its changed paths and blobs', async (t) => {
  const f = fixture(t);
  const file = 'literal[AB].txt';
  const artifacts = [{ path: file, text: 'héllo\n' }];
  const first = await f.write(artifacts, [file]);
  assert.equal(first.ok, true, JSON.stringify(first));
  const marker = path.join(first.worktree, '.agent-status');
  fs.writeFileSync(marker, fs.readFileSync(marker, 'utf8').replace(/ artifacts=[a-f0-9]{64}/, ''));
  assert.deepEqual(await f.write(artifacts, [file]), { ok: true, commits: 1, reused: true });
  assert.equal((await f.write([{ path: file, text: 'héllo' }], [file])).error, 'artifact_branch_exists');
  assert.equal((await f.write([...artifacts, { path: 'keep.txt', text: 'unchanged\n' }], [file, 'keep.txt'])).error,
    'artifact_branch_exists');
});

test('reuses a committed artifact and restores its missing status marker', async (t) => {
  const f = fixture(t);
  const artifacts = [{ path: 'src/result.txt', text: 'héllo\n' }];
  const first = await f.write(artifacts);
  assert.equal(first.ok, true, JSON.stringify(first));
  const marker = path.join(first.worktree, '.agent-status');
  const original = fs.readFileSync(marker, 'utf8');
  fs.unlinkSync(marker);
  const head = f.git('rev-parse', branch);
  const worktrees = f.git('worktree', 'list', '--porcelain');

  assert.deepEqual(await f.write(artifacts), { ok: true, commits: 1, reused: true });
  const restored = fs.readFileSync(marker, 'utf8');
  assert.match(restored, /^state=done agent=codex base=main finished=\S+ exit=0 commits=1 artifacts=[a-f0-9]{64}\n$/);
  assert.equal(restored.replace(/finished=\S+/, ''), original.replace(/finished=\S+/, ''));
  assert.equal(f.git('rev-list', '--count', `main..${branch}`), '1');
  assert.equal(f.git('rev-parse', branch), head);
  assert.equal(worktrees.match(/^worktree /gm)?.length, 2);
  assert.equal(f.git('worktree', 'list', '--porcelain'), worktrees);
});

test('refuses markerless reuse with different text, paths, or author', async (t) => {
  const f = fixture(t);
  const artifacts = [{ path: 'src/result.txt', text: 'hello\n' }, { path: 'extra.txt', text: 'extra\n' }];
  const allowed = ['src/result.txt', 'extra.txt', 'other.txt'];
  const first = await f.write(artifacts, allowed);
  assert.equal(first.ok, true, JSON.stringify(first));
  const marker = path.join(first.worktree, '.agent-status');
  fs.unlinkSync(marker);

  for (const mismatch of [
    [{ ...artifacts[0], text: 'changed\n' }, artifacts[1]],
    [{ ...artifacts[0], path: 'other.txt' }, artifacts[1]],
    [...artifacts, { path: 'other.txt', text: 'extra\n' }],
    [artifacts[0]]
  ]) {
    assert.equal((await f.write(mismatch, allowed)).error, 'artifact_branch_exists');
    assert.equal(fs.existsSync(marker), false);
  }

  f.git('-C', first.worktree, 'commit', '--amend', '--no-edit', '--author', 'codex <other@example.com>');
  assert.equal((await f.write(artifacts, allowed)).error, 'artifact_branch_exists');
  assert.equal(fs.existsSync(marker), false);
});

for (const mismatch of ['status', 'author', 'content', 'extra path']) {
  test(`refuses reuse when the existing worktree has mismatched ${mismatch}`, async (t) => {
    const f = fixture(t);
    const artifacts = [{ path: 'src/result.txt', text: 'hello\n' }];
    const first = await f.write(artifacts);
    assert.equal(first.ok, true, JSON.stringify(first));
    const git = (...args) => f.git('-C', first.worktree, ...args);
    if (mismatch === 'status') {
      const marker = path.join(first.worktree, '.agent-status');
      fs.writeFileSync(marker, fs.readFileSync(marker, 'utf8').replace('state=done', 'state=running'));
    } else if (mismatch === 'author') {
      git('commit', '--amend', '--no-edit', '--author', 'codex <other@example.com>');
    } else {
      const file = mismatch === 'content' ? 'src/result.txt' : 'extra.txt';
      fs.writeFileSync(path.join(first.worktree, file), 'different\n');
      git('add', '--', file);
      git('commit', '--amend', '--no-edit');
    }
    const head = f.git('rev-parse', branch);
    assert.equal((await f.write(artifacts)).error, 'artifact_branch_exists');
    assert.equal(f.git('rev-parse', branch), head);
  });
}

test('refuses symlink parents and leaves and removes the rejected worktree and branch', async (t) => {
  const f = fixture(t, (root, dir) => {
    fs.mkdirSync(path.join(dir, 'outside'));
    fs.writeFileSync(path.join(dir, 'outside', 'target.txt'), 'outside\n');
    fs.symlinkSync(path.join(dir, 'outside'), path.join(root, 'link'));
    fs.symlinkSync(path.join(dir, 'outside', 'target.txt'), path.join(root, 'leaf.txt'));
  });
  for (const artifactPath of ['link/new/file.txt', 'leaf.txt']) {
    const result = await f.write([{ path: 'src/result.txt', text: 'hello' }, { path: artifactPath, text: 'bad' }],
      ['src/result.txt', artifactPath]);
    assert.equal(result.error, 'artifact_path_not_allowed');
    f.assertNoWorktree();
    assert.deepEqual(fs.readdirSync(path.join(f.dir, 'outside')), ['target.txt']);
    assert.equal(fs.readFileSync(path.join(f.dir, 'outside', 'target.txt'), 'utf8'), 'outside\n');
  }
});

test('rolls back the branch and worktree when the files cannot produce a commit', async (t) => {
  const f = fixture(t);
  const result = await f.write([{ path: 'keep.txt', text: 'unchanged\n' }], ['keep.txt']);
  assert.equal(result.error, 'artifact_materialize_failed');
  f.assertNoWorktree();
});

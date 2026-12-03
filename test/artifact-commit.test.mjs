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
    /^state=done agent=codex base=main finished=\S+ exit=0 commits=1\s*$/);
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

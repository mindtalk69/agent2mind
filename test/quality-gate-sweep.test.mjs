import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { startAssessmentSupervisor } from '../src/assessment.mjs';
import { sweepStaleGateDirs } from '../src/quality-gate.mjs';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-gate-sweep-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const tmpDir = path.join(root, 'gates');
  const repoRoot = path.join(root, 'fixture repo');
  fs.mkdirSync(tmpDir);
  const makeDir = (name, parent = tmpDir) => {
    const dir = path.join(parent, name);
    fs.mkdirSync(dir, { mode: 0o700 });
    return dir;
  };
  const gate = (name) => makeDir(`agent2mind-quality-${name}`);
  const git = (...args) => execFileSync('git', ['-C', repoRoot, ...args],
    { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  const initRepo = () => {
    fs.mkdirSync(repoRoot);
    git('init', '-b', 'main');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.test', '-c', 'commit.gpgsign=false',
      'commit', '--allow-empty', '-m', 'fixture');
  };
  const writeOwner = (dir) => fs.writeFileSync(path.join(dir, '.owner'), JSON.stringify({
    pid: process.pid, host: os.hostname(), startedAt: new Date().toISOString(), repoRoot
  }), { mode: 0o600 });
  return { root, tmpDir, repoRoot, makeDir, gate, git, initRepo, writeOwner,
    sweep: (options) => sweepStaleGateDirs({ tmpDir, ...options }) };
}

test('a dead gate is removed and its detached worktree is unregistered', async (t) => {
  const f = fixture(t);
  f.initRepo();
  const dir = f.gate('dead');
  f.writeOwner(dir);
  const tree = path.join(dir, 'head');
  f.git('worktree', 'add', '--detach', '--', tree, 'HEAD');
  assert.ok(f.git('worktree', 'list', '--porcelain').includes(`worktree ${tree}`));

  const result = await f.sweep({ isAlive(pid) { assert.equal(pid, process.pid); return false; } });

  assert.deepEqual(result, { removed: [dir], kept: [], warnings: [] });
  assert.equal(fs.existsSync(dir), false);
  assert.deepEqual(f.git('worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')),
    [`worktree ${f.repoRoot}`]);
});

test('a live local owner keeps a gate even past the age threshold', async (t) => {
  const f = fixture(t);
  const dir = f.gate('live');
  f.writeOwner(dir);
  const result = await f.sweep({ now: () => Date.now() + 7_200_000 });
  assert.deepEqual(result, { removed: [], kept: [{ dir, reason: 'live owner' }], warnings: [] });
  assert.ok(fs.existsSync(dir));
});

test('ownerless gates age out and the legacy gitdir identifies the repository', async (t) => {
  const f = fixture(t);
  f.initRepo();
  const young = f.gate('young');
  const old = f.gate('old');
  const tree = path.join(old, 'head');
  f.git('worktree', 'add', '--detach', '--', tree, 'HEAD');
  const now = Date.now();
  const oldTime = new Date(now - 7_200_000);
  fs.utimesSync(old, oldTime, oldTime);

  const result = await f.sweep({ now: () => now });

  assert.deepEqual(result, { removed: [old], kept: [{ dir: young, reason: 'young directory without a readable owner' }], warnings: [] });
  assert.ok(fs.existsSync(young));
  assert.equal(fs.existsSync(old), false);
  assert.ok(!f.git('worktree', 'list', '--porcelain').includes(`worktree ${tree}`));
});

test('the sweep ignores symlinked gates and non-matching directories', async (t) => {
  const f = fixture(t);
  const outside = f.makeDir('outside', f.root);
  f.writeOwner(outside);
  const link = path.join(f.tmpDir, 'agent2mind-quality-x');
  fs.symlinkSync(outside, link, 'dir');
  const unrelated = f.makeDir('unrelated');
  f.writeOwner(unrelated);

  const result = await f.sweep({ isAlive: () => assert.fail('ignored owners must not be checked') });

  assert.deepEqual(result, { removed: [], kept: [], warnings: [] });
  assert.ok(fs.lstatSync(link).isSymbolicLink());
  assert.ok(fs.existsSync(path.join(outside, '.owner')));
  assert.ok(fs.existsSync(path.join(unrelated, '.owner')));
});

test('symlinked worktrees and Git metadata do not send Git outside the gate', async (t) => {
  const f = fixture(t);
  f.initRepo();
  const outside = path.join(f.root, 'outside-worktree');
  f.git('worktree', 'add', '--detach', '--', outside, 'HEAD');
  const dir = f.gate('symlinks');
  f.writeOwner(dir);
  fs.symlinkSync(outside, path.join(dir, 'head'), 'dir');
  const merged = f.makeDir('merged', dir);
  fs.symlinkSync(path.join(outside, '.git'), path.join(merged, '.git'), 'file');

  const result = await f.sweep({ isAlive: () => false, exec: () => assert.fail('Git must not run for symlinks') });

  assert.deepEqual(result, { removed: [dir], kept: [], warnings: [] });
  assert.ok(fs.existsSync(outside));
  assert.ok(f.git('worktree', 'list', '--porcelain').includes(`worktree ${outside}`));
});

test('a Git failure warns and leaves the affected gate while the sweep continues', async (t) => {
  const f = fixture(t);
  const broken = f.gate('a-broken');
  f.writeOwner(broken);
  fs.writeFileSync(path.join(f.makeDir('head', broken), '.git'), 'gitdir: unavailable\n');
  const removable = f.gate('z-removable');
  f.writeOwner(removable);

  const result = await f.sweep({ isAlive: () => false, exec: async () => ({ exitCode: 128, stderr: 'git failed' }) });

  assert.deepEqual(result, { removed: [removable], kept: [], warnings: [`${broken}: git failed`] });
  assert.ok(fs.existsSync(broken));
  assert.equal(fs.existsSync(removable), false);
});

test('the supervisor does not sweep by default', async (t) => {
  const sweepImpl = t.mock.fn();
  const supervisor = startAssessmentSupervisor({ assessor: {}, sweepImpl });
  t.after(() => supervisor.stop());

  await setImmediate();

  assert.equal(sweepImpl.mock.callCount(), 0);
});

test('the supervisor sweeps the supplied temp directory once and stops during the sweep', { timeout: 5000 }, async (t) => {
  const { tmpDir } = fixture(t);
  const sweepImpl = t.mock.fn(() => new Promise(() => {}));
  const supervisor = startAssessmentSupervisor({ assessor: {}, sweepGateDirs: true, sweepTmpDir: tmpDir, sweepImpl });
  t.after(() => supervisor.stop());

  await setImmediate();
  assert.equal(sweepImpl.mock.callCount(), 1);
  assert.deepEqual(sweepImpl.mock.calls[0].arguments, [{ tmpDir }]);

  await supervisor.stop();
  assert.equal(supervisor.status().running, false);
});

test('the dashboard enables sweeping when running as a service', () => {
  const source = fs.readFileSync(new URL('../src/server.mjs', import.meta.url), 'utf8');
  assert.match(source, /startAssessmentSupervisor\(\{\s*\.\.\.\(!testServer && \{ sweepGateDirs: true \}\),/);
  assert.match(source, /\btestServer: TEST_SERVER\b/);
});

for (const sameDir of [false, true]) {
  test(`startup sweeps ${sameDir ? 'a shared gate and legacy directory once' : 'both the configured gate and legacy directories'}`, async (t) => {
    const { root, tmpDir } = fixture(t);
    const legacyDir = path.join(root, 'legacy');
    const previous = process.env.A2M_GATE_TMPDIR;
    t.after(() => {
      if (previous === undefined) delete process.env.A2M_GATE_TMPDIR;
      else process.env.A2M_GATE_TMPDIR = previous;
    });
    process.env.A2M_GATE_TMPDIR = sameDir ? legacyDir : tmpDir;
    t.mock.method(os, 'tmpdir', () => legacyDir);
    const sweepImpl = t.mock.fn(async () => ({ removed: [], warnings: [] }));
    const supervisor = startAssessmentSupervisor({ assessor: {}, sweepGateDirs: true, sweepImpl });
    t.after(() => supervisor.stop());

    await setImmediate();

    assert.deepEqual(sweepImpl.mock.calls.map(({ arguments: args }) => args),
      sameDir ? [[{ tmpDir: legacyDir }]] : [[{ tmpDir }], [{ tmpDir: legacyDir }]]);
  });
}

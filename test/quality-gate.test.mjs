import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';
import { qualityConfig, runQualityGate, sweepRustcTmp } from '../src/quality-gate.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const state = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-quality-state-'));
after(() => fs.rmSync(state, { recursive: true, force: true }));
process.env.AGENT2MIND_AGENT_HOME = state;
process.env.AGENT2MIND_STATE = state;
process.env.AGENT2MIND_DATA = state;
process.env.A2M_GATE_CARGO_DIR = path.join(state, 'cargo-target');
const { createAssessor, createAssessmentStore } = await import('../src/assessment.mjs');
const { gateTmpDir, gateCargoDir, gateCargoMaxBytes, GATE_CARGO_MAX_BYTES_DEFAULT, CARGO_CACHEDIR_TAG, dirSizeBytes } =
  await import('../src/quality-gate.mjs');
const execGit = promisify(execFile);

function fixture(t, { conflict = false, cargo = false, answer = () => ({ stdout: '# tests 10\n' }) } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-quality-test-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const repoRoot = path.join(dir, 'repo');
  const tmpDir = path.join(dir, 'worktrees');
  fs.mkdirSync(repoRoot);
  fs.mkdirSync(tmpDir);
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  git(repoRoot, 'init', '-b', 'main');
  git(repoRoot, 'config', 'user.name', 'Fixture');
  git(repoRoot, 'config', 'user.email', 'fixture@example.test');
  git(repoRoot, 'config', 'commit.gpgsign', 'false');
  const write = (file, value) => fs.writeFileSync(path.join(repoRoot, file), value);
  const commit = () => {
    git(repoRoot, 'add', '.');
    git(repoRoot, 'commit', '-m', 'fixture');
    return git(repoRoot, 'rev-parse', 'HEAD');
  };
  write('package.json', JSON.stringify({ scripts: { test: 'must-not-run' } }));
  write('worker.txt', 'base');
  const base = commit();
  git(repoRoot, 'checkout', '-b', 'worker');
  write('worker.txt', 'head');
  if (cargo) write('Cargo.toml', '[workspace]\n');
  const head = commit();
  git(repoRoot, 'checkout', 'main');
  write('target.txt', 'target');
  if (conflict) write('worker.txt', 'conflict');
  const targetHead = commit();
  const calls = [];
  const verify = 'must-not-run-verify';
  const exec = (bin, args, options) => {
    if (bin === 'git') return execGit(bin, args, options);
    assert.equal(bin, 'bash');
    assert.deepEqual(args.slice(0, 1), ['-lc']);
    const { cwd } = options;
    const tree = path.basename(cwd);
    calls.push({ tree, cmd: args[1], timeout: options.timeout });
    assert.equal(git(cwd, 'rev-parse', 'HEAD'), { head, merged: targetHead, base }[tree]);
    assert.equal(fs.readFileSync(path.join(cwd, 'worker.txt'), 'utf8'), tree === 'base' ? 'base' : 'head');
    assert.equal(fs.existsSync(path.join(cwd, 'target.txt')), tree === 'merged');
    assert.equal(fs.existsSync(path.join(cwd, 'verify-output')), false);
    return answer({ cwd, tree, cmd: args[1], verify });
  };
  const cleaned = () => {
    assert.deepEqual(fs.readdirSync(tmpDir), []);
    assert.deepEqual(git(repoRoot, 'worktree', 'list', '--porcelain').split('\n').filter((line) => line.startsWith('worktree ')),
      [`worktree ${repoRoot}`]);
    assert.equal(git(repoRoot, 'rev-parse', 'HEAD'), targetHead);
  };
  return { dir, repoRoot, base, head, verify, exec, calls, cleaned, git,
    run: (options) => runQualityGate({ repoRoot, base, head, target: 'main', verify, exec, tmpDir, ...options }) };
}

test('qualityConfig chooses project defaults and honors all four overrides', (t) => {
  const { repoRoot: root } = fixture(t);
  const defaults = qualityConfig({}, root);
  assert.deepEqual(defaults, { enabled: true, suite: 'npm test',
    testCountPattern: '^# tests (\\d+)$|test result: ok\\. (\\d+) passed', timeoutMs: 1_200_000 });
  assert.equal(qualityConfig({ root }).suite, null);
  fs.writeFileSync(path.join(root, 'package.json'), '{}');
  assert.equal(qualityConfig({}, root).suite, null);
  fs.writeFileSync(path.join(root, 'Cargo.toml'), '[workspace]');
  assert.equal(qualityConfig({}, root).suite, 'cargo test --workspace');
  const override = { enabled: false, suite: null, testCountPattern: '^total (\\d+)$', timeoutMs: 250 };
  assert.deepEqual(qualityConfig({ policy: { qualityLadder: override } }, root), override);
});

test('verify and suites use detached worktrees for exact head, merged tree and base', async (t) => {
  const f = fixture(t, { answer: ({ cmd, cwd, verify }) => {
    if (cmd === verify) {
      fs.writeFileSync(path.join(cwd, 'worker.txt'), 'changed by verify');
      fs.writeFileSync(path.join(cwd, 'verify-output'), 'generated');
    }
    return { stdout: 'test result: ok. 10 passed; 0 failed\n' };
  } });
  const result = await f.run({ timeoutMs: 250 });
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(result.rungs.map(({ id, ok, exitCode }) => [id, ok, exitCode]), [
    ['verify', true, 0], ['suite-head', true, 0], ['suite-merged', true, 0], ['count', true, 0]
  ]);
  assert.deepEqual(result.counts, { base: 10, head: 10, merged: 10 });
  assert.deepEqual(f.calls.map(({ tree, cmd, timeout }) => [tree, cmd, timeout]), [
    ['head', f.verify, 250], ['head', 'npm test', 250], ['merged', 'npm test', 250], ['base', 'npm test', 250]
  ]);
  f.cleaned();
});

test('verify failure stops the gate, retains the last 40 lines and removes the worktree', async (t) => {
  const lines = Array.from({ length: 43 }, (_, index) => `line ${index}`);
  const f = fixture(t, { answer: () => ({ exitCode: 7, stdout: lines.slice(0, 42).join('\n'), stderr: lines.at(-1) }) });
  const result = await f.run();
  assert.equal(result.ok, false);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(result.rungs.map(({ id, exitCode, tail }) => [id, exitCode, tail]),
    [['verify', 7, lines.slice(-40).join('\n')]]);
  f.cleaned();
});

function setEnv(t, name, value) {
  const previous = process.env[name];
  t.after(() => {
    if (previous === undefined) delete process.env[name];
    else process.env[name] = previous;
  });
  if (value === undefined) delete process.env[name];
  else process.env[name] = value;
}

test('all rung commands share the per-repo Cargo target, which outlives the gate', async (t) => {
  setEnv(t, 'CARGO_TARGET_DIR', undefined);
  setEnv(t, 'CARGO_PROFILE_DEV_DEBUG', undefined);
  setEnv(t, 'CARGO_PROFILE_TEST_DEBUG', undefined);
  setEnv(t, 'CARGO_INCREMENTAL', undefined);
  const f = fixture(t);
  const targetDir = path.join(f.dir, 'cargo');
  const result = await f.run({ cargoDir: targetDir, exec: (bin, args, options) => {
    if (bin === 'bash') {
      assert.equal(options.env.CARGO_TARGET_DIR, targetDir);
      assert.equal(options.env.CARGO_PROFILE_DEV_DEBUG, '0');
      assert.equal(options.env.CARGO_PROFILE_TEST_DEBUG, '0');
      assert.equal(options.env.CARGO_INCREMENTAL, '0');
      if (!fs.existsSync(path.join(targetDir, 'artifact'))) {
        fs.mkdirSync(targetDir, { recursive: true });
        fs.writeFileSync(path.join(targetDir, 'artifact'), 'built by verify');
      }
      assert.equal(fs.readFileSync(path.join(targetDir, 'artifact'), 'utf8'), 'built by verify');
    }
    return f.exec(bin, args, options);
  } });

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(f.calls.length, 4);
  assert.equal(fs.readFileSync(path.join(targetDir, 'artifact'), 'utf8'), 'built by verify');
  f.cleaned();
});

test('the operator and inline commands can override the Cargo target', async (t) => {
  const f = fixture(t);
  const targetDir = path.join(f.dir, 'operator-target');
  setEnv(t, 'CARGO_TARGET_DIR', targetDir);
  setEnv(t, 'CARGO_PROFILE_DEV_DEBUG', 'full');
  setEnv(t, 'CARGO_INCREMENTAL', '1');
  const result = await f.run({ exec: undefined, config: qualityConfig(),
    verify: `printf '%s\n' "$CARGO_TARGET_DIR" "$CARGO_PROFILE_DEV_DEBUG" "$CARGO_INCREMENTAL"; CARGO_TARGET_DIR=inline bash -c 'printf "%s\n" "$CARGO_TARGET_DIR"'` });

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.rungs[0].tail, `${targetDir}\nfull\n1\ninline`);
  assert.equal(process.env.CARGO_PROFILE_DEV_DEBUG, 'full');
  assert.equal(process.env.CARGO_INCREMENTAL, '1');
  f.cleaned();
});

test('gateTmpDir uses the home cache by default and the gate creates a private configured root', async (t) => {
  const f = fixture(t);
  const home = path.join(f.dir, 'fake-home');
  const cargoRoot = path.join(f.dir, 'cargo-cache');
  setEnv(t, 'A2M_GATE_TMPDIR', undefined);
  setEnv(t, 'CARGO_TARGET_DIR', undefined);
  setEnv(t, 'A2M_GATE_CARGO_DIR', cargoRoot);
  assert.equal(gateTmpDir(home), path.join(home, '.cache', 'agent2mind', 'gates'));

  const tmpDir = path.join(f.dir, 'custom', 'gates');
  process.env.A2M_GATE_TMPDIR = tmpDir;
  assert.equal(gateTmpDir(home), tmpDir);
  const result = await f.run({ tmpDir: undefined, exec: undefined, config: qualityConfig(),
    verify: 'printf "%s\\n" "$CARGO_TARGET_DIR"' });

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.rungs[0].tail, gateCargoDir(f.repoRoot));
  assert.equal(path.dirname(result.rungs[0].tail), cargoRoot);
  assert.equal(fs.statSync(tmpDir).mode & 0o777, 0o700);
  assert.deepEqual(fs.readdirSync(tmpDir), []);
  f.cleaned();
});

test('gateCargoDir is stable per repo and honours A2M_GATE_CARGO_DIR', (t) => {
  const f = fixture(t);
  const other = path.join(f.dir, 'other-repo');
  const root = path.join(f.dir, 'cargo-root');
  setEnv(t, 'A2M_GATE_CARGO_DIR', root);
  const target = gateCargoDir(f.repoRoot);
  assert.equal(gateCargoDir(f.repoRoot), target);
  assert.equal(path.dirname(target), root);
  assert.match(path.basename(target), new RegExp(`^${path.basename(f.repoRoot)}-[0-9a-f]{8}$`));
  assert.notEqual(gateCargoDir(other), target);
  const moved = path.join(f.dir, 'moved-cargo-root');
  process.env.A2M_GATE_CARGO_DIR = moved;
  assert.equal(path.dirname(gateCargoDir(f.repoRoot)), moved);
  process.env.A2M_GATE_CARGO_DIR = root;
});

test('sweepRustcTmp removes only stale rustc temp files', async (t) => {
  const f = fixture(t);
  const dir = path.join(f.dir, 'target', 'debug', 'build', 'app', '303f94a82f6027fe', 'out');
  fs.mkdirSync(dir, { recursive: true });
  const old = ['assessments-303f94a82f6027fe.tmpe3d5016', 'app.tmp64f14b6',
    'assessments-303f94a82f6027fe', 'notes.tmp'];
  for (const name of old) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, 'old');
    fs.utimesSync(file, new Date(Date.now() - 2 * 60 * 60 * 1000), new Date(Date.now() - 2 * 60 * 60 * 1000));
  }
  const fresh = path.join(dir, 'theme-a3c786e2b7b24aac.tmpa9d1062');
  fs.writeFileSync(fresh, 'fresh');

  const result = await sweepRustcTmp(path.join(f.dir, 'target'));
  assert.equal(result.files, 2);
  assert.equal(fs.existsSync(path.join(dir, 'assessments-303f94a82f6027fe.tmpe3d5016')), false);
  assert.equal(fs.existsSync(path.join(dir, 'app.tmp64f14b6')), false);
  assert.equal(fs.existsSync(fresh), true);
  assert.equal(fs.existsSync(path.join(dir, 'assessments-303f94a82f6027fe')), true);
  assert.equal(fs.existsSync(path.join(dir, 'notes.tmp')), true);
  assert.deepEqual(await sweepRustcTmp(path.join(f.dir, 'missing')), { files: 0, bytes: 0 });
});

test('dirSizeBytes sums regular files without following symlinks', async (t) => {
  const f = fixture(t);
  const dir = path.join(f.dir, 'target');
  const nested = path.join(dir, 'nested');
  fs.mkdirSync(nested, { recursive: true });
  fs.writeFileSync(path.join(dir, 'file'), 'y'.repeat(10));
  fs.writeFileSync(path.join(nested, 'file'), 'z'.repeat(5));
  const outsideDir = path.join(f.dir, 'outside-dir');
  fs.mkdirSync(outsideDir);
  fs.writeFileSync(path.join(outsideDir, 'big'), 'x'.repeat(100));
  fs.symlinkSync(outsideDir, path.join(dir, 'dir-link'));
  fs.symlinkSync(path.join(outsideDir, 'big'), path.join(dir, 'file-link'));
  const files = [path.join(dir, 'file'), path.join(nested, 'file')];
  const expected = files.reduce((sum, file) => sum + fs.statSync(file).blocks * 512, 0);
  assert.equal(await dirSizeBytes(dir), expected);
  assert.equal(await dirSizeBytes(path.join(f.dir, 'missing')), 0);
});

test('dirSizeBytes counts a hard-linked file once', async (t) => {
  const f = fixture(t);
  const dir = path.join(f.dir, 'target');
  const nested = path.join(dir, 'nested');
  const file = path.join(dir, 'file');
  fs.mkdirSync(nested, { recursive: true });
  fs.writeFileSync(file, 'x'.repeat(8192));
  fs.linkSync(file, path.join(nested, 'link'));

  assert.equal(await dirSizeBytes(dir), fs.statSync(file).blocks * 512);
});

test('dirSizeBytes stops once the total exceeds the limit', async (t) => {
  const f = fixture(t);
  const dir = path.join(f.dir, 'limited');
  fs.mkdirSync(dir, { recursive: true });
  for (let index = 0; index < 5; index++) {
    fs.writeFileSync(path.join(dir, `file-${index}`), 'x'.repeat(4096));
  }
  const full = await dirSizeBytes(dir);
  const limit = 1;
  const partial = await dirSizeBytes(dir, limit);
  assert.ok(partial > limit);
  assert.ok(partial < full);
});

test('a failing cargo clean warns and the gate continues', async (t) => {
  setEnv(t, 'CARGO_TARGET_DIR', undefined);
  setEnv(t, 'A2M_GATE_CARGO_MAX_GB', '0.000001');
  const f = fixture(t, { cargo: true });
  const cargoDir = path.join(f.dir, 'cargo');
  fs.mkdirSync(cargoDir, { recursive: true });
  fs.writeFileSync(path.join(cargoDir, 'big'), 'x'.repeat(2048));
  const result = await f.run({ cargoDir, exec: (bin, args, options) => {
    if (bin === 'bash' && args[1].startsWith('cargo clean')) return { stdout: 'cargo clean failed', exitCode: 3 };
    return f.exec(bin, args, options);
  } });

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.ok(result.warnings.some((warning) => warning.includes('cargo clean failed')));
  assert.ok(result.warnings.every((warning) => !warning.startsWith('pruned Cargo target')));
  assert.equal(f.calls.length, 4);
  f.cleaned();
});

test('an oversized Cargo target is pruned with cargo clean before verify', async (t) => {
  setEnv(t, 'CARGO_TARGET_DIR', undefined);
  setEnv(t, 'A2M_GATE_CARGO_MAX_GB', '0.000001');
  const f = fixture(t, { cargo: true });
  const cargoDir = path.join(f.dir, 'cargo');
  fs.mkdirSync(cargoDir, { recursive: true });
  fs.writeFileSync(path.join(cargoDir, 'big'), 'x'.repeat(2048));
  const stale = path.join(cargoDir, 'app.tmp64f14b6');
  fs.writeFileSync(stale, 'stale');
  fs.utimesSync(stale, new Date(Date.now() - 2 * 60 * 60 * 1000), new Date(Date.now() - 2 * 60 * 60 * 1000));
  const bash = [];
  const result = await f.run({ cargoDir, exec: (bin, args, options) => {
    if (bin === 'bash') bash.push({ cmd: args[1], cwd: options.cwd, env: options.env });
    return f.exec(bin, args, options);
  } });

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(bash.length, 5);
  assert.equal(bash[0].cmd, 'cargo clean --target-dir "$A2M_CARGO_DIR"');
  assert.equal(bash[0].env.A2M_CARGO_DIR, cargoDir);
  assert.equal(bash[0].cwd, bash[1].cwd);
  assert.equal(bash[1].cmd, f.verify);
  assert.equal(bash[1].env.CARGO_TARGET_DIR, cargoDir);
  assert.ok(result.warnings.some((warning) => warning.startsWith('pruned Cargo target')));
  assert.ok(result.warnings.some((warning) => warning.startsWith('removed 1 stale rustc temp files')));
  assert.equal(fs.existsSync(stale), false);
  assert.equal(fs.readFileSync(path.join(cargoDir, 'CACHEDIR.TAG'), 'utf8'), CARGO_CACHEDIR_TAG);
  f.cleaned();
});

test('an existing CACHEDIR.TAG is not overwritten', async (t) => {
  setEnv(t, 'CARGO_TARGET_DIR', undefined);
  const f = fixture(t, { cargo: true });
  const cargoDir = path.join(f.dir, 'cargo');
  const tag = path.join(cargoDir, 'CACHEDIR.TAG');
  fs.mkdirSync(cargoDir, { recursive: true });
  fs.writeFileSync(tag, 'operator tag\n');

  const result = await f.run({ cargoDir });

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(fs.readFileSync(tag, 'utf8'), 'operator tag\n');
  f.cleaned();
});

test('a Cargo target under the cap is not pruned', async (t) => {
  setEnv(t, 'CARGO_TARGET_DIR', undefined);
  setEnv(t, 'A2M_GATE_CARGO_MAX_GB', undefined);
  assert.equal(gateCargoMaxBytes(), GATE_CARGO_MAX_BYTES_DEFAULT);
  const f = fixture(t, { cargo: true });
  const cargoDir = path.join(f.dir, 'cargo');
  fs.mkdirSync(cargoDir, { recursive: true });
  fs.writeFileSync(path.join(cargoDir, 'small'), 'x'.repeat(2048));
  const cleans = [];
  const result = await f.run({ cargoDir, exec: (bin, args, options) => {
    if (bin === 'bash' && args[1].startsWith('cargo clean')) cleans.push(args[1]);
    return f.exec(bin, args, options);
  } });

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.deepEqual(cleans, []);
  assert.equal(result.warnings, undefined);
  f.cleaned();
});

test('an env CARGO_TARGET_DIR overrides the per-repo target and skips pruning', async (t) => {
  setEnv(t, 'A2M_GATE_CARGO_MAX_GB', '0.000001');
  const f = fixture(t, { cargo: true });
  const targetDir = path.join(f.dir, 'operator-target');
  setEnv(t, 'CARGO_TARGET_DIR', targetDir);
  const cargoDir = path.join(f.dir, 'cargo');
  fs.mkdirSync(cargoDir, { recursive: true });
  fs.writeFileSync(path.join(cargoDir, 'big'), 'x'.repeat(2048));
  const bash = [];
  const result = await f.run({ cargoDir, exec: (bin, args, options) => {
    if (bin === 'bash') bash.push({ cmd: args[1], env: options.env });
    return f.exec(bin, args, options);
  } });

  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(bash[0].cmd, f.verify);
  assert.equal(bash[0].env.CARGO_TARGET_DIR, targetDir);
  assert.ok(bash.every(({ cmd }) => !cmd.startsWith('cargo clean')));
  assert.equal(result.warnings, undefined);
  f.cleaned();
});

test('the gate writes a private owner marker before adding its first worktree', async (t) => {
  const f = fixture(t);
  const before = Date.now();
  const result = await f.run({ exec: (bin, args, options) => {
    if (bin === 'git' && args.includes('add')) {
      const tree = args[args.indexOf('--') + 1];
      const file = path.join(path.dirname(tree), '.owner');
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
      const { startedAt, ...owner } = JSON.parse(fs.readFileSync(file, 'utf8'));
      assert.deepEqual(owner, { pid: process.pid, host: os.hostname(), repoRoot: f.repoRoot });
      assert.equal(new Date(startedAt).toISOString(), startedAt);
      assert.ok(Date.parse(startedAt) >= before && Date.parse(startedAt) <= Date.now());
    }
    return f.exec(bin, args, options);
  } });

  assert.equal(result.ok, true, JSON.stringify(result));
  f.cleaned();
});

test('a verify timeout preserves the verify rung and command', async (t) => {
  const f = fixture(t, { answer: () => {
    throw Object.assign(new Error('timed out after 250 ms'), { stdout: 'verify started\n' });
  } });
  const result = await f.run({ timeoutMs: 250 });
  assert.equal(result.ok, false);
  assert.deepEqual(result.rungs.map(({ id, cmd, ok, exitCode }) => ({ id, cmd, ok, exitCode })),
    [{ id: 'verify', cmd: f.verify, ok: false, exitCode: null }]);
  assert.ok(result.rungs[0].ms >= 0);
  assert.match(result.rungs[0].tail, /timed out after 250 ms$/);
  assert.equal(f.calls.length, 1);
  f.cleaned();
});

test('a thrown suite error preserves the suite-head rung and command', async (t) => {
  const f = fixture(t, { answer: ({ cmd, verify }) => {
    if (cmd !== verify) throw new Error('command output exceeded the buffer limit');
    return { stdout: 'verify passed' };
  } });
  const result = await f.run();
  assert.equal(result.ok, false);
  assert.deepEqual(result.rungs.map(({ id, cmd, ok, exitCode }) => ({ id, cmd, ok, exitCode })), [
    { id: 'verify', cmd: f.verify, ok: true, exitCode: 0 },
    { id: 'suite-head', cmd: 'npm test', ok: false, exitCode: null }
  ]);
  assert.match(result.rungs[1].tail, /command output exceeded the buffer limit$/);
  assert.equal(f.calls.length, 2);
  f.cleaned();
});

test('a merge conflict fails the merged rung and removes both worktrees', async (t) => {
  const f = fixture(t, { conflict: true });
  const result = await f.run();
  assert.equal(result.ok, false);
  const failed = result.rungs.find(({ ok }) => !ok);
  assert.equal(failed.id, 'suite-merged');
  assert.match(failed.tail, /conflicts with main/);
  assert.deepEqual(f.calls.map(({ tree }) => tree), ['head', 'head']);
  f.cleaned();
});

for (const lower of ['head', 'merged']) {
  test(`a test count drop at ${lower} fails count`, async (t) => {
    const f = fixture(t, { answer: ({ tree }) => ({ stdout: `# tests ${tree === lower ? 9 : 10}\n` }) });
    const result = await f.run();
    assert.equal(result.ok, false);
    assert.equal(result.counts.base, 10);
    assert.equal(result.counts[lower], 9);
    assert.equal(result.rungs.at(-1).id, 'count');
    assert.match(result.rungs.at(-1).tail, new RegExp(`${lower} count 9 is below base count 10`));
    f.cleaned();
  });
}

test('a missing count is recorded as skipped', async (t) => {
  const f = fixture(t, { answer: ({ tree }) => tree === 'base'
    ? { exitCode: 1, stderr: 'suite unavailable at base' } : { stdout: '# tests 10\n' } });
  const result = await f.run();
  assert.equal(result.ok, true);
  assert.deepEqual(result.counts, { base: null, head: 10, merged: 10 });
  assert.equal(result.rungs.at(-1).skipped, 'no count');
  f.cleaned();
});

test('a project without a suite still runs verify', async (t) => {
  const f = fixture(t);
  const result = await f.run({ config: qualityConfig() });
  assert.equal(result.ok, true);
  assert.equal(f.calls.length, 1);
  assert.deepEqual(result.rungs.map(({ skipped }) => skipped), [undefined, 'no suite', 'no suite', 'no count']);
  f.cleaned();
});

test('an invalid head ref fails setup before verify runs', async (t) => {
  const f = fixture(t);
  const result = await f.run({ head: 'missing-head-ref' });
  assert.equal(result.ok, false);
  assert.deepEqual(result.rungs.map(({ id }) => id), ['setup']);
  assert.match(result.rungs[0].tail, /missing-head-ref/);
  assert.deepEqual(f.calls, []);
  f.cleaned();
});

test('a failure creating the first worktree is recorded as setup', async (t) => {
  const f = fixture(t);
  const result = await f.run({ exec: (bin, args, options) => {
    if (bin === 'git' && args.includes('worktree') && args.includes('add')) throw new Error('worktree unavailable');
    return f.exec(bin, args, options);
  } });
  assert.equal(result.ok, false);
  assert.deepEqual(result.rungs.map(({ id, cmd, ok }) => ({ id, cmd, ok })),
    [{ id: 'setup', cmd: null, ok: false }]);
  assert.match(result.rungs[0].tail, /worktree unavailable$/);
  assert.deepEqual(f.calls, []);
  f.cleaned();
});

test('invalid suite configuration records a setup error', async (t) => {
  const f = fixture(t);
  const result = await f.run({ config: { ...qualityConfig({}, f.repoRoot), testCountPattern: '[' } });
  assert.equal(result.ok, false);
  assert.equal(result.rungs.at(-1).id, 'setup');
  assert.match(result.rungs.at(-1).tail, /Invalid regular expression/);
  f.cleaned();
});

test('worktree removal failure leaves a warning and preserves the passing result', async (t) => {
  const f = fixture(t);
  const result = await f.run({ config: qualityConfig(), exec: (bin, args, options) => {
    if (bin === 'git' && args.includes('remove')) throw new Error('worktree busy');
    return f.exec(bin, args, options);
  } });
  assert.equal(result.ok, true);
  assert.equal(result.warnings.length, 1);
  assert.match(result.warnings[0], /git worktree remove .*: worktree busy$/);
});

function supervisor(t, { taskType = 'core', qualityLadder, qualityGate, runQualityGate, f = fixture(t) } = {}) {
  const lane = { agent: 'peer', model: 'peer-model', provider: 'peer', capabilities: ['review'], ready: true, dispatchable: true };
  fs.mkdirSync(path.join(f.repoRoot, 'docs/agents'), { recursive: true });
  fs.writeFileSync(path.join(f.repoRoot, 'docs/agents/fleet.json'), JSON.stringify({ lanes: [lane], policy: { qualityLadder } }));
  const storeDir = fs.mkdtempSync(path.join(f.dir, 'assessor-'));
  const store = createAssessmentStore({ file: path.join(storeDir, 'jobs.jsonl') });
  const events = [];
  const assessor = createTestAssessor({
    store, exec: f.exec, runQualityGate, readEvents: () => [], readProviderCredits: () => null,
    readRoles: () => ({ reviewer: { provider: lane.provider, model: lane.model, reviewerPolicy: 'mandatory' } }),
    readCaps: () => ({ generatedAt: new Date().toISOString(), agents: [{ id: lane.agent, enabled: true, ready: true,
      dispatchable: true, currentModel: lane.model, models: [{ id: lane.model, available: true }], capacity: { status: 'idle' } }] }),
    record: (event) => { events.push(event); return { event }; }, inbox: () => {}, routingLog: () => {}
  });
  const { job } = assessor.submit({ id: 'Q3', project: 'fixture', projectRoot: f.repoRoot, taskType, base: 'main',
    objective: 'Example task', deliverable: 'worker.txt', files: ['worker.txt'], acceptance: ['Pass'], verify: f.verify,
    authorization: { by: 'claude', dispatch: true } });
  store.put({ ...job, state: 'verifying', steps: {
    ...(qualityGate && { qualityGate }), dispatch: { agent: 'codex', branch: 'worker' }
  } });
  return { ...f, events, job: () => store.get(job.id), reviews: () => store.list().filter(({ task }) => task.reviewOf),
    tick: () => assessor.tick({ maxRuns: 0 }) };
}

async function waitFor(predicate) {
  for (let attempt = 0; attempt < 200; attempt++) {
    if (predicate()) return;
    await delay(10);
  }
  assert.fail('quality gate did not reach the expected state');
}

test('an assessor without a gate goes straight to review', async (t) => {
  const s = supervisor(t);
  await s.tick();
  assert.equal(Object.hasOwn(s.job().steps, 'qualityGate'), false);
  assert.equal(s.job().steps.reviewGate.head, s.head);
  assert.equal(s.reviews().length, 1);
  assert.deepEqual(s.calls, []);
});

test('an assessor resumes a persisted running gate once and selects reviewers after it passes', async (t) => {
  const calls = [];
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  t.after(() => finish({ ok: true }));
  const s = supervisor(t, { qualityGate: { status: 'running', at: '2026-12-01T00:00:00.000Z' },
    runQualityGate: ({ base, head, repoRoot, config }) => {
      calls.push({ base, head, repoRoot, suite: config.suite });
      return pending;
    } });
  await s.tick();
  await waitFor(() => calls.length === 1);
  await s.tick();
  assert.equal(s.job().steps.qualityGate.status, 'running');
  assert.equal(s.job().steps.reviewGate, undefined);
  assert.equal(s.reviews().length, 0);
  assert.deepEqual(calls, [{ base: s.base, head: s.head, repoRoot: s.repoRoot, suite: 'npm test' }]);
  finish({ ok: true });
  await waitFor(() => s.job().steps.qualityGate.status === 'passed');
  s.git(s.repoRoot, 'update-ref', 'refs/heads/worker', s.base);
  await s.tick();
  assert.equal(s.job().steps.reviewGate.head, s.head);
  assert.equal(s.reviews()[0].task.reviewOf.head, s.head);
});

test('an assessor holds on a thrown gate error and records the setup reason', async (t) => {
  const s = supervisor(t, { runQualityGate: () => { throw new Error('worktree unavailable'); } });
  await s.tick();
  await waitFor(() => s.job().steps.qualityGate.status === 'failed');
  await s.tick();
  const job = s.job();
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.deepEqual(job.requires, ['orchestrator-decision']);
  assert.equal(job.steps.qualityGate.rungs[0].id, 'setup');
  assert.match(job.summary, /quality gate error: setup: worktree unavailable$/);
  assert.equal(s.reviews().length, 0);
});

test('assessors with the same job ID run their gates independently', async (t) => {
  let calls = 0;
  let finish;
  const pending = new Promise((resolve) => { finish = resolve; });
  t.after(() => finish({ ok: true }));
  const runQualityGate = () => {
    calls++;
    return pending;
  };
  const f = fixture(t);
  const first = supervisor(t, { runQualityGate, f });
  const second = supervisor(t, { runQualityGate, f });
  assert.equal(first.job().id, second.job().id);
  await first.tick();
  await waitFor(() => calls === 1);
  await second.tick();
  await waitFor(() => calls === 2);
  finish({ ok: true });
  await waitFor(() => [first, second].every((s) => s.job().steps.qualityGate.status === 'passed'));
});

test('an assessor blocks a failed gate with the first failing rung reason', async (t) => {
  const s = supervisor(t, { runQualityGate: async () => ({ ok: false,
    rungs: [{ id: 'verify', ok: false, exitCode: 1, tail: 'verification failed' }] }) });
  await s.tick();
  assert.equal(s.job().steps.reviewGate, undefined);
  await waitFor(() => s.job().steps.qualityGate.status === 'failed');
  await s.tick();
  const job = s.job();
  assert.equal(job.state, 'awaiting-orchestrator');
  assert.deepEqual(job.requires, ['orchestrator-decision']);
  assert.match(job.summary, /quality gate failed: verify: verification failed$/);
  assert.equal(s.reviews().length, 0);
  assert.deepEqual(s.events.find(({ status }) => status === 'awaiting-orchestrator').data.qualityGate, job.steps.qualityGate);
});

for (const [label, options, reviewers] of [
  ['research', { taskType: 'research' }, 1], ['review', { taskType: 'review' }, 0],
  ['disabled', { qualityLadder: { enabled: false } }, 1]
]) {
  test(`an assessor skips quality checks for ${label}`, async (t) => {
    const calls = [];
    const s = supervisor(t, { ...options, runQualityGate: (input) => { calls.push(input); } });
    await s.tick();
    assert.equal(s.job().steps.qualityGate, undefined);
    assert.equal(s.reviews().length, reviewers);
    assert.deepEqual(calls, []);
  });
}

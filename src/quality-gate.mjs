import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileAsync } from './exec-file.mjs';

const execGit = execFileAsync;
const maxBuffer = 16 * 1024 * 1024;

function projectSuite(root) {
  try {
    const scripts = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))?.scripts;
    if (typeof scripts?.test === 'string' && scripts.test.trim()) return 'npm test';
  } catch (error) {
    if (error.code !== 'ENOENT' && !(error instanceof SyntaxError)) throw error;
  }
  return existsSync(path.join(root, 'Cargo.toml')) ? 'cargo test --workspace' : null;
}

export function qualityConfig(fleet, projectRoot) {
  const {
    enabled = true, suite,
    testCountPattern = '^# tests (\\d+)$|test result: ok\\. (\\d+) passed', timeoutMs = 1_200_000
  } = fleet?.policy?.qualityLadder ?? {};
  const projectTest = projectRoot ? (suite === undefined ? projectSuite(projectRoot) : suite) : null;
  return { enabled, suite: projectTest, testCountPattern, timeoutMs };
}

function execute(file, args, options) {
  if (file !== 'bash') return execGit(file, args, options);
  // Kill the whole shell process group on timeout. Test runners can leave
  // descendants holding the pipes open after the shell itself has exited.
  return new Promise((resolve, reject) => {
    const child = spawn(file, ['-lc', `exec 2>&1\n${args[1]}`],
      { cwd: options.cwd, env: options.env, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks = [];
    let bytes = 0;
    let detail;
    const stop = (reason) => {
      detail ??= reason;
      if (child.pid) {
        try { process.kill(-child.pid, 'SIGKILL'); }
        catch (error) { if (error.code !== 'ESRCH') throw error; }
      }
    };
    const timer = setTimeout(() => stop(`timed out after ${options.timeout} ms`), options.timeout);
    const collect = (chunk) => {
      bytes += chunk.length;
      if (bytes <= options.maxBuffer) chunks.push(chunk);
      else stop('command output exceeded the buffer limit');
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', reject);
    child.on('close', (code, signal) => {
      clearTimeout(timer);
      const stdout = Buffer.concat(chunks).toString('utf8');
      if (detail || signal) reject(Object.assign(new Error(detail || `terminated by ${signal}`), { stdout }));
      else resolve({ stdout, exitCode: code });
    });
  });
}

const outputTail = (output) => output.trimEnd().split(/\r?\n/).slice(-40).join('\n');

export function tapFailures(output) {
  const failures = [];
  const subtests = [];
  const lines = output.split(/\r?\n/);
  for (let index = 0; index < lines.length && failures.length < 20; index++) {
    const match = /^([ \t]*)(# Subtest:|(?:not )?ok \d+ -) (.+)$/.exec(lines[index]);
    if (!match) continue;
    const [, padding, kind, label] = match;
    const indent = padding.length;
    const name = label.trim();
    while (subtests.at(-1)?.indent > indent) subtests.pop();
    const subtest = subtests.at(-1)?.indent === indent ? subtests.pop() : null;
    if (kind === '# Subtest:') {
      subtests.push({ indent, name, failedChild: false });
      continue;
    }

    const parent = subtests.at(-1);
    const failed = kind.startsWith('not ok') && !/(?:^|\s)#\s*(?:TODO|SKIP)(?:\s|$)/i.test(label);
    if (failed && parent) parent.failedChild = true;
    // Node emits a parent's result after its children. Keep the leaf diagnostics.
    const record = failed && !subtest?.failedChild;
    const detail = [];
    const block = /^([ \t]+)---[ \t]*$/.exec(lines[index + 1]);
    if (block && block[1].length > indent) {
      const blockPadding = block[1];
      index++;
      while (index + 1 < lines.length) {
        const line = lines[index + 1];
        const trimmed = line.trim();
        if (trimmed && !line.startsWith(blockPadding)) break;
        index++;
        if (line.trimEnd() === blockPadding + '...') break;
        if (record && trimmed && detail.length < 12) detail.push(trimmed.slice(0, 300));
      }
    }
    if (record) failures.push({ name: parent ? parent.name + ' > ' + name : name, detail: detail.join('\n') });
  }
  return failures;
}

export function gateTmpDir(home = os.homedir()) {
  return process.env.A2M_GATE_TMPDIR || path.join(home, '.cache', 'agent2mind', 'gates');
}

export function gateCargoDir(repoRoot, home = os.homedir()) {
  const root = process.env.A2M_GATE_CARGO_DIR || path.join(home, '.cache', 'agent2mind', 'cargo-target');
  const id = createHash('sha256').update(path.resolve(repoRoot)).digest('hex').slice(0, 8);
  return path.join(root, `${path.basename(path.resolve(repoRoot))}-${id}`);
}

export const GATE_CARGO_MAX_BYTES_DEFAULT = 20 * 1024 ** 3;
export const RUSTC_TMP_PATTERN = /^[A-Za-z0-9_]+(?:-[0-9a-f]{16})?\.tmp[0-9a-z]{6,}$/;
export const RUSTC_TMP_MIN_AGE_MS = 60 * 60 * 1000;
export const CARGO_CACHEDIR_TAG = 'Signature: 8a477f597d28d172789f06886806bc55\n'
  + '# This file is a cache directory tag created by cargo.\n'
  + '# For information about cache directory tags see https://bford.info/cachedir/\n';

export function gateCargoMaxBytes() {
  const gb = Number(process.env.A2M_GATE_CARGO_MAX_GB);
  return Number.isFinite(gb) && gb > 0 ? gb * 1024 ** 3 : GATE_CARGO_MAX_BYTES_DEFAULT;
}

export async function sweepRustcTmp(dir, { now = Date.now(), minAgeMs = RUSTC_TMP_MIN_AGE_MS } = {}) {
  const result = { files: 0, bytes: 0 };
  let entries;
  try {
    if (!(await fs.lstat(dir)).isDirectory()) return result;
    entries = await fs.readdir(dir);
  } catch (error) {
    if (error.code === 'ENOENT') return result;
    throw error;
  }
  for (const entry of entries) {
    const file = path.join(dir, entry);
    let stat;
    try { stat = await fs.lstat(file); }
    catch (error) { if (error.code === 'ENOENT') continue; throw error; }
    if (stat.isDirectory()) {
      // eslint-disable-next-line no-await-in-loop
      const nested = await sweepRustcTmp(file, { now, minAgeMs });
      result.files += nested.files;
      result.bytes += nested.bytes;
    } else if (stat.isFile() && RUSTC_TMP_PATTERN.test(entry) && stat.mtimeMs <= now - minAgeMs) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await fs.rm(file);
        result.files++;
        result.bytes += stat.blocks * 512;
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
  }
  return result;
}

export async function dirSizeBytes(dir, limit = Infinity, inodes = new Set()) {
  let stat;
  try { stat = await fs.lstat(dir); }
  catch (error) { if (error.code === 'ENOENT') return 0; throw error; }
  if (stat.isFile()) {
    const inode = `${stat.dev}:${stat.ino}`;
    if (inodes.has(inode)) return 0;
    inodes.add(inode);
    return stat.blocks * 512;
  }
  if (!stat.isDirectory()) return 0;
  let sum = 0;
  const entries = await fs.readdir(dir);
  for (const entry of entries) {
    // eslint-disable-next-line no-await-in-loop
    sum += await dirSizeBytes(path.join(dir, entry), limit - sum, inodes);
    if (sum > limit) return sum;
  }
  return sum;
}

export async function runQualityGate({ repoRoot, base, head, target, verify, config,
  exec = execute, tmpDir = gateTmpDir(), cargoDir = gateCargoDir(repoRoot), timeoutMs }) {
  const rungs = [];
  const warnings = [];
  const counts = { base: null, head: null, merged: null };
  const worktrees = [];
  let dir;
  let currentRung;
  const git = (cwd, ...args) => exec('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args],
    { cwd, encoding: 'utf8', timeout: 30_000, maxBuffer });
  const ensureGateDir = async () => {
    if (!dir) {
      await fs.mkdir(tmpDir, { recursive: true, mode: 0o700 });
      dir = await fs.mkdtemp(path.resolve(tmpDir, 'agent2mind-quality-'));
      await fs.writeFile(path.join(dir, '.owner'), JSON.stringify({
        pid: process.pid, host: os.hostname(), startedAt: new Date().toISOString(), repoRoot
      }), { mode: 0o600, flag: 'wx' });
    }
    return dir;
  };
  const worktree = async (name, ref) => {
    const tree = path.join(await ensureGateDir(), name);
    try { await git(repoRoot, 'worktree', 'add', '--detach', '--', tree, ref); }
    catch (error) {
      if (existsSync(path.join(tree, '.git'))) worktrees.push(tree);
      throw error;
    }
    worktrees.push(tree);
    return tree;
  };
  const add = (id, cmd, ms, { exitCode = null, output = '', skipped, ok = exitCode === 0 || !!skipped } = {}) => {
    const failures = tapFailures(output);
    const rung = { id, ok, cmd, exitCode, ms, tail: outputTail(output),
      ...(failures.length && { failures }),
      ...(skipped && { skipped }) };
    rungs.push(rung);
    return rung.ok;
  };
  const failure = (error) => ({ exitCode: Number.isInteger(error?.code) ? error.code : null,
    output: [error?.stdout, error?.stderr, error?.message ?? String(error)].filter(Boolean).join('\n') });
  const startRung = (id, cmd) => {
    currentRung = { id, cmd, started: Date.now() };
  };

  const runRungs = async () => {
    const { suite, testCountPattern } = config;
    const countPattern = suite ? new RegExp(testCountPattern, 'm') : null;
    const run = async (cwd, count) => {
      const { id, cmd, started } = currentRung;
      const env = { ...process.env, CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR ?? cargoDir,
        CARGO_PROFILE_DEV_DEBUG: process.env.CARGO_PROFILE_DEV_DEBUG ?? '0',
        CARGO_PROFILE_TEST_DEBUG: process.env.CARGO_PROFILE_TEST_DEBUG ?? '0',
        CARGO_INCREMENTAL: process.env.CARGO_INCREMENTAL ?? '0' };
      const { stdout, stderr, exitCode = 0 } = await exec('bash', ['-lc', cmd],
        { cwd, encoding: 'utf8', timeout: timeoutMs, maxBuffer, env });
      const output = [stdout, stderr].filter(Boolean).join('\n');
      if (count) {
        const match = countPattern.exec(output);
        const value = match?.slice(1).find((group) => group !== undefined);
        if (value !== undefined) counts[count] = Number(value);
      }
      // The base suite supplies a count, even when the change fixes a failing base test.
      return add(id, cmd, Date.now() - started, { exitCode, output, ok: count === 'base' || exitCode === 0 });
    };

    const headTree = await worktree('head', head);

    if (!process.env.CARGO_TARGET_DIR && existsSync(path.join(headTree, 'Cargo.toml'))) {
      await fs.mkdir(cargoDir, { recursive: true, mode: 0o700 });
      try {
        await fs.writeFile(path.join(cargoDir, 'CACHEDIR.TAG'), CARGO_CACHEDIR_TAG, { flag: 'wx', mode: 0o644 });
      } catch (error) {
        if (error.code !== 'EEXIST') throw error;
      }
      try {
        const { files, bytes } = await sweepRustcTmp(cargoDir);
        if (files > 0) warnings.push(`removed ${files} stale rustc temp files (${(bytes / 1024 ** 3).toFixed(1)} GB) from ${cargoDir}`);
      } catch (error) {
        warnings.push(`sweep stale rustc temp files from ${cargoDir}: ${error.message}`);
      }
      const cap = gateCargoMaxBytes();
      const bytes = await dirSizeBytes(cargoDir, cap);
      if (bytes > cap) {
        try {
          const { stdout, stderr, exitCode = 0 } = await exec('bash', ['-lc', 'cargo clean --target-dir "$A2M_CARGO_DIR"'],
            { cwd: headTree, encoding: 'utf8', timeout: timeoutMs, maxBuffer,
              env: { ...process.env, A2M_CARGO_DIR: cargoDir } });
          if (exitCode !== 0) {
            const output = [stdout, stderr, `exit code ${exitCode}`].filter(Boolean).join('\n');
            warnings.push(`cargo clean --target-dir ${cargoDir}: ${outputTail(output)}`);
          } else {
            warnings.push(`pruned Cargo target ${cargoDir} (over the ${cap / 1024 ** 3} GB cap)`);
          }
        } catch (error) {
          warnings.push(`cargo clean --target-dir ${cargoDir}: ${failure(error).output}`);
        }
      }
    }
    const { stdout } = await git(headTree, 'rev-parse', '--verify', 'HEAD');
    const pinnedHead = stdout.trim();
    startRung('verify', verify);
    if (!await run(headTree)) return;
    if (!suite) {
      add('suite-head', null, 0, { skipped: 'no suite' });
      add('suite-merged', null, 0, { skipped: 'no suite' });
      add('count', null, 0, { skipped: 'no count' });
      return;
    }
    startRung('suite-head', suite);
    // A verify command may edit files or leave generated tests behind.
    await git(headTree, 'switch', '--detach', '--discard-changes', '--', pinnedHead);
    await git(headTree, 'clean', '-ffdx');
    if (!await run(headTree, 'head')) return;

    startRung('suite-merged', suite);
    const mergedTree = await worktree('merged', target);
    const mergeStarted = Date.now();
    try {
      await git(mergedTree, '-c', 'user.name=agent2mind', '-c', 'user.email=agent2mind@localhost',
        '-c', 'rerere.enabled=false', 'merge', '--no-ff', '--no-commit', '--', pinnedHead);
    } catch (error) {
      const { stdout } = await git(mergedTree, 'ls-files', '--unmerged');
      if (!stdout.trim()) throw error;
      error.message = `conflicts with ${target}`;
      add('suite-merged', suite, Date.now() - mergeStarted, failure(error));
      return;
    }
    if (!await run(mergedTree, 'merged')) return;
    startRung('count', suite);
    const baseTree = await worktree('base', base);
    if (!await run(baseTree, 'base')) return;

    const count = rungs.at(-1);
    const drops = ['head', 'merged'].filter((key) => counts.base !== null && counts[key] !== null && counts[key] < counts.base);
    if (drops.length) {
      count.ok = false;
      const reason = drops.map((key) => `${key} count ${counts[key]} is below base count ${counts.base}`).join('; ');
      count.tail = outputTail(`${count.tail}\n${reason}`);
    } else if (Object.values(counts).includes(null)) {
      count.skipped = 'no count';
    }
  };

  const started = Date.now();
  try {
    config ??= qualityConfig(null, repoRoot);
    timeoutMs ??= config.timeoutMs;
    await runRungs();
  } catch (error) {
    const { id, cmd, started: rungStarted } = currentRung ?? { id: 'setup', cmd: null, started };
    const { output, exitCode } = failure(error);
    add(id, cmd, Date.now() - rungStarted, { ok: false, exitCode: currentRung ? null : exitCode, output });
  } finally {
    for (const tree of worktrees.reverse()) {
      try { await git(repoRoot, 'worktree', 'remove', '--force', '--', tree); }
      catch (error) { warnings.push(`git worktree remove ${tree}: ${failure(error).output}`); }
    }
    if (dir) {
      try { await fs.rm(dir, { recursive: true, force: true }); }
      catch (error) { warnings.push(`remove temporary directory ${dir}: ${failure(error).output}`); }
    }
  }
  return { ok: rungs.every((rung) => rung.ok), rungs, counts, ...(warnings.length && { warnings }) };
}

function gateOwnerIsAlive(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) {
    if (error.code === 'EPERM') return true;
    if (error.code === 'ESRCH') return false;
    throw error;
  }
}

const statGatePath = (file) => fs.lstat(file).catch((error) => {
  if (error.code === 'ENOENT') return null;
  throw error;
});

async function readGateFile(file) {
  if (!(await statGatePath(file))?.isFile()) return null;
  const { O_RDONLY, O_NOFOLLOW, O_NONBLOCK } = fs.constants;
  const handle = await fs.open(file, O_RDONLY | O_NOFOLLOW | O_NONBLOCK);
  try { return (await handle.stat()).isFile() ? await handle.readFile('utf8') : null; }
  finally { await handle.close(); }
}

function worktreeRepo(tree, gitFile) {
  const gitdir = /^gitdir: (.+)\r?$/m.exec(gitFile)?.[1];
  if (!gitdir) return null;
  const worktrees = path.dirname(path.resolve(tree, gitdir));
  const git = path.dirname(worktrees);
  return path.basename(worktrees) === 'worktrees' && path.basename(git) === '.git' ? path.dirname(git) : null;
}

export async function sweepStaleGateDirs({ tmpDir = os.tmpdir(), exec = execute, isAlive = gateOwnerIsAlive,
  now = Date.now, minAgeMs = 3_600_000 } = {}) {
  const result = { removed: [], kept: [], warnings: [] };
  const root = path.resolve(tmpDir);
  const cutoff = (typeof now === 'function' ? now() : now) - minAgeMs;
  const git = async (repo, ...args) => {
    const { exitCode, stderr } = await exec('git', ['-C', repo, 'worktree', ...args],
      { encoding: 'utf8', timeout: 30_000, maxBuffer });
    if (exitCode) throw new Error(stderr?.trim() || `git worktree ${args[0]} exited ${exitCode}`);
  };
  let entries;
  try {
    if (!(await fs.lstat(root)).isDirectory()) throw new Error('expected a real directory');
    entries = await fs.readdir(root);
  } catch (error) {
    result.warnings.push(`${root}: ${error.message}`);
    return result;
  }

  for (const entry of entries) {
    if (!entry.startsWith('agent2mind-quality-')) continue;
    const dir = path.join(root, entry);
    try {
      const stat = await statGatePath(dir);
      if (!stat?.isDirectory()) continue;
      // mkdtemp creates a private directory. In a shared temp root, other users
      // must not be able to replace a candidate or its worktree paths during cleanup.
      if ((process.getuid && stat.uid !== process.getuid()) || (stat.mode & 0o022)) {
        throw new Error('gate directory is writable by another user');
      }
      let owner;
      try { owner = JSON.parse(await readGateFile(path.join(dir, '.owner'))); }
      catch { /* A missing, invalid, or unreadable marker uses the directory age. */ }
      const hasOwner = typeof owner?.host === 'string' && owner.host.length > 0 &&
        Number.isInteger(owner.pid) && owner.pid > 0 && owner.pid <= 0x7fffffff;
      if (hasOwner && owner.host === os.hostname() && await isAlive(owner.pid)) {
        result.kept.push({ dir, reason: 'live owner' });
        continue;
      }
      if (!hasOwner && stat.mtimeMs > cutoff) {
        result.kept.push({ dir, reason: 'young directory without a readable owner' });
        continue;
      }

      const repos = new Set();
      for (const child of await fs.readdir(dir)) {
        const tree = path.join(dir, child);
        if (!(await statGatePath(tree))?.isDirectory()) continue;
        const gitFile = await readGateFile(path.join(tree, '.git'));
        if (gitFile === null) continue;
        const repo = typeof owner?.repoRoot === 'string' && owner.repoRoot || worktreeRepo(tree, gitFile);
        if (!repo) throw new Error(`cannot identify repository for ${tree}`);
        await git(repo, 'remove', '--force', '--', tree);
        repos.add(repo);
      }
      for (const repo of repos) await git(repo, 'prune');
      await fs.rm(dir, { recursive: true, force: true });
      result.removed.push(dir);
    } catch (error) {
      result.warnings.push(`${dir}: ${error.message}`);
    }
  }
  return result;
}

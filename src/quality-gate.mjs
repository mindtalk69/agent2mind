import { execFile, spawn } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const execGit = promisify(execFile);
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
      { cwd: options.cwd, detached: true, stdio: ['ignore', 'pipe', 'pipe'] });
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

export async function runQualityGate({ repoRoot, base, head, target, verify, config,
  exec = execute, tmpDir = os.tmpdir(), timeoutMs }) {
  const rungs = [];
  const warnings = [];
  const counts = { base: null, head: null, merged: null };
  const worktrees = [];
  let dir;
  let currentRung;
  const git = (cwd, ...args) => exec('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args],
    { cwd, encoding: 'utf8', timeout: 30_000, maxBuffer });
  const worktree = async (name, ref) => {
    if (!dir) {
      dir = await fs.mkdtemp(path.join(tmpDir, 'agent2mind-quality-'));
      await fs.writeFile(path.join(dir, '.owner'), JSON.stringify({
        pid: process.pid, host: os.hostname(), startedAt: new Date().toISOString(), repoRoot
      }), { mode: 0o600, flag: 'wx' });
    }
    const tree = path.join(dir, name);
    try { await git(repoRoot, 'worktree', 'add', '--detach', '--', tree, ref); }
    catch (error) {
      if (existsSync(path.join(tree, '.git'))) worktrees.push(tree);
      throw error;
    }
    worktrees.push(tree);
    return tree;
  };
  const add = (id, cmd, ms, { exitCode = null, output = '', skipped, ok = exitCode === 0 || !!skipped } = {}) => {
    const rung = { id, ok, cmd, exitCode, ms, tail: outputTail(output),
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
      const { stdout, stderr, exitCode = 0 } = await exec('bash', ['-lc', cmd],
        { cwd, encoding: 'utf8', timeout: timeoutMs, maxBuffer });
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

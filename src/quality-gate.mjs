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

export function qualityConfig(fleet) {
  const {
    enabled = true, suite = projectSuite(fleet?.root ?? process.cwd()),
    testCountPattern = '^# tests (\\d+)$|test result: ok\\. (\\d+) passed', timeoutMs = 1_200_000
  } = fleet?.policy?.qualityLadder ?? {};
  return { enabled, suite, testCountPattern, timeoutMs };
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

export async function runQualityGate({ repoRoot, base, head, target, verify, config = qualityConfig({ root: repoRoot }),
  exec = execute, tmpDir = os.tmpdir(), timeoutMs = config.timeoutMs }) {
  const rungs = [];
  const counts = { base: null, head: null, merged: null };
  const worktrees = [];
  let dir;
  const git = (cwd, ...args) => exec('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', ...args],
    { cwd, encoding: 'utf8', timeout: 30_000, maxBuffer });
  const worktree = async (name, ref) => {
    dir ??= await fs.mkdtemp(path.join(tmpDir, 'agent2mind-quality-'));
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
  const run = async (id, cmd, prepare, count) => {
    const started = Date.now();
    try {
      const cwd = await prepare();
      const { stdout, stderr, exitCode = 0 } = await Promise.resolve().then(() => exec('bash', ['-lc', cmd],
        { cwd, encoding: 'utf8', timeout: timeoutMs, maxBuffer })).catch((error) => {
        if (!Number.isInteger(error?.code)) throw error;
        return { stdout: error.stdout, stderr: error.stderr, exitCode: error.code };
      });
      const output = [stdout, stderr].filter(Boolean).join('\n');
      if (count) {
        const match = new RegExp(config.testCountPattern, 'm').exec(output);
        const value = match?.slice(1).find((group) => group !== undefined);
        if (value !== undefined) counts[count] = Number(value);
      }
      // The base suite supplies a count, even when the change fixes a failing base test.
      return add(id, cmd, Date.now() - started, { exitCode, output, ok: count === 'base' || exitCode === 0 });
    } catch (error) {
      return add(id, cmd, Date.now() - started, failure(error));
    }
  };

  const runRungs = async () => {
    let headTree;
    let pinnedHead;
    const verified = await run('verify', verify, async () => {
      headTree = await worktree('head', head);
      const { stdout } = await git(headTree, 'rev-parse', '--verify', 'HEAD');
      pinnedHead = stdout.trim();
      return headTree;
    });
    if (!verified) return;
    const { suite } = config;
    if (!suite) {
      add('suite-head', null, 0, { skipped: 'no suite' });
      add('suite-merged', null, 0, { skipped: 'no suite' });
      add('count', null, 0, { skipped: 'no count' });
      return;
    }
    const headPassed = await run('suite-head', suite, async () => {
      // A verify command may edit files or leave generated tests behind.
      await git(headTree, 'switch', '--detach', '--discard-changes', '--', pinnedHead);
      await git(headTree, 'clean', '-ffdx');
      return headTree;
    }, 'head');
    if (!headPassed) return;
    const mergedPassed = await run('suite-merged', suite, async () => {
      const tree = await worktree('merged', target);
      try {
        await git(tree, '-c', 'user.name=agent2mind', '-c', 'user.email=agent2mind@localhost',
          '-c', 'rerere.enabled=false', 'merge', '--no-ff', '--no-commit', '--', pinnedHead);
      } catch (error) {
        const { stdout } = await git(tree, 'ls-files', '--unmerged');
        if (stdout.trim()) error.message = `conflicts with ${target}`;
        throw error;
      }
      return tree;
    }, 'merged');
    if (!mergedPassed || !await run('count', suite, () => worktree('base', base), 'base')) return;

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

  try {
    await runRungs();
  } finally {
    for (const tree of worktrees.reverse()) {
      try { await git(repoRoot, 'worktree', 'remove', '--force', '--', tree); }
      catch (error) { add('cleanup', 'git worktree remove', 0, failure(error)); }
    }
    if (dir) await fs.rm(dir, { recursive: true, force: true });
  }
  return { ok: rungs.every((rung) => rung.ok), rungs, counts };
}

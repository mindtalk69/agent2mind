import fs from 'node:fs/promises';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';

const execGit = promisify(execFile);

function parseStatus(raw) {
  const fields = Object.fromEntries(raw.trim().split(/\s+/).map((field) => field.split('=')));
  if (!['running', 'done', 'failed', 'setup-failed', 'timeout'].includes(fields.state)) return null;
  const number = (value) => value == null ? null : /^\d+$/.test(value) && Number.isSafeInteger(Number(value)) ? Number(value) : NaN;
  const exit = number(fields.exit);
  const commits = number(fields.commits);
  if (Number.isNaN(exit) || Number.isNaN(commits)) return null;
  if (fields.state === 'done' && (exit == null || commits == null)) return null;
  return { state: fields.state, exit, commits, finished: fields.finished || null };
}

async function logTail(file) {
  let handle;
  try {
    handle = await fs.open(file, 'r');
    const { size } = await handle.stat();
    const buffer = Buffer.alloc(Math.min(size, 16384));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, Math.max(0, size - buffer.length));
    return buffer.toString('utf8', 0, bytesRead).trimEnd().split('\n').slice(-100).join('\n');
  } catch { return ''; }
  finally { await handle?.close(); }
}

export async function readLogTail(worktree) {
  return worktree ? logTail(path.join(worktree, '.agent.log')) : '';
}

// agent-dispatch owns these files. Locate the exact branch via Git rather
// than guessing the dispatcher's worktree path. No shell or synchronous exec.
export async function readRunStatus(projectRoot, branch, { exec = execGit } = {}) {
  if (!projectRoot || !branch) return null;
  try {
    const { stdout } = await exec('git', ['-C', projectRoot, 'worktree', 'list', '--porcelain', '-z'], {
      encoding: 'utf8', timeout: 5000, maxBuffer: 1024 * 1024
    });
    const record = stdout.split('\0\0').map((entry) => entry.split('\0'))
      .find((fields) => fields.includes(`branch refs/heads/${branch}`));
    const worktree = record?.find((field) => field.startsWith('worktree '))?.slice(9);
    if (!worktree) return null;
    const status = parseStatus(await fs.readFile(path.join(worktree, '.agent-status'), 'utf8'));
    if (!status) return null;
    const result = { ...status, logTail: status.state === 'running' ? '' : await readLogTail(worktree) };
    // The runtime adapter forwards this result. Keep the local path out of its status payload.
    return Object.defineProperty(result, 'worktree', { value: worktree });
  } catch { return null; }
}

import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import { dispatchArgErrors } from './mcp-guard.mjs';
import { worktreeBase } from './runs.mjs';

const execGit = promisify(execFile);
const MiB = 1024 * 1024;
const fail = (error, detail) => ({ ok: false, error, detail });
const statIfPresent = (file) => fs.lstat(file).catch((error) => {
  if (error.code !== 'ENOENT') throw error;
  return null;
});

function validArtifactPath(file) {
  if (typeof file !== 'string' || file.includes('\0') || file.includes('\\')
    || path.isAbsolute(file) || /^[A-Za-z]:/.test(file)) return false;
  const parts = file.split('/');
  // Git metadata and the supervisor's status file are never worker output.
  return parts[0].toLowerCase() !== '.agent-status'
    && parts.every((part) => part && part !== '.' && part !== '..' && part.toLowerCase() !== '.git');
}

async function writableTarget(root, file) {
  const parts = file.split('/');
  let dir = root;
  for (const part of parts.slice(0, -1)) {
    dir = path.join(dir, part);
    const stat = await statIfPresent(dir);
    if (!stat) return true; // The remaining parents will be new directories.
    if (!stat.isDirectory()) return false; // Includes symlinks, even within the worktree.
    const relative = path.relative(root, await fs.realpath(dir));
    if (path.isAbsolute(relative) || relative.split(path.sep)[0] === '..') return false;
  }
  const stat = await statIfPresent(path.join(dir, parts.at(-1)));
  return !stat || stat.isFile();
}

export async function materializeArtifacts({ projectRoot, base = 'HEAD', branch, allowedFiles, artifacts, author, exec = execGit }) {
  if (!Array.isArray(artifacts) || !artifacts.length) return fail('artifact_not_text', 'expected a nonempty array of text files');
  if (artifacts.length > 32) return fail('artifact_too_large', 'more than 32 files');
  const allowed = new Set(Array.isArray(allowedFiles) ? allowedFiles : []);
  const files = new Map();
  let total = 0;
  for (const artifact of artifacts) {
    if (typeof artifact?.text !== 'string') return fail('artifact_not_text', 'expected artifact text');
    const { path: file, text } = artifact;
    if (!allowed.has(file) || !validArtifactPath(file) || files.has(file)) {
      return fail('artifact_path_not_allowed', typeof file === 'string' ? file : 'expected a relative path');
    }
    const bytes = Buffer.byteLength(text);
    total += bytes;
    if (bytes > MiB || total > 4 * MiB) return fail('artifact_too_large', file);
    files.set(file, text);
  }
  if (typeof projectRoot !== 'string' || !path.isAbsolute(projectRoot)
    || typeof branch !== 'string' || branch.startsWith('-') || !branch
    || typeof author !== 'string' || !/^[A-Za-z0-9._-]+$/.test(author)
    || typeof base !== 'string' || !base || dispatchArgErrors({ base }).length) {
    return fail('artifact_invalid_git_input', 'invalid project root, branch, base, or author');
  }

  // Suppress hooks for checkout as well as commit. Use literal file pathspecs.
  const git = (cwd, ...args) => exec('git', ['-C', cwd, '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false',
    '--literal-pathspecs', ...args], {
    encoding: 'utf8', timeout: 30_000
  });
  const worktree = path.join(worktreeBase(projectRoot), branch.replace(/[^A-Za-z0-9._-]/g, '-'));
  let created = false;
  let result;
  try {
    await git(projectRoot, 'check-ref-format', `refs/heads/${branch}`);
    const exists = async () => {
      try {
        await git(projectRoot, 'show-ref', '--verify', '--quiet', `refs/heads/${branch}`);
        return true;
      } catch (error) {
        if (error.code !== 1) throw error;
        return false;
      }
    };
    if (await exists()) return fail('artifact_branch_exists', branch);
    if (await statIfPresent(worktree)) return fail('artifact_worktree_exists', worktree);
    try {
      await git(projectRoot, 'worktree', 'add', '-b', branch, '--', worktree, base);
    } catch (error) {
      if (await exists()) return fail('artifact_branch_exists', branch);
      throw error;
    }
    created = true;

    const root = await fs.realpath(worktree);
    const statusFile = path.join(root, '.agent-status');
    const paths = [...files.keys()];
    for (const file of [...paths, '.agent-status']) {
      if (!await writableTarget(root, file) || (file === '.agent-status' && await statIfPresent(statusFile))) {
        result = fail('artifact_path_not_allowed', file);
        break;
      }
    }
    if (!result) {
      for (const [file, text] of files) {
        const target = path.join(root, file);
        await fs.mkdir(path.dirname(target), { recursive: true });
        await fs.writeFile(target, text, { flag: constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW });
      }
      await git(root, 'add', '-f', '--', ...paths);
      await git(root, 'commit', '--no-gpg-sign', '--author', `${author} <${author}@agent2mind.local>`, '-m', `agent(${author}): ${branch}`);
      await fs.writeFile(statusFile, `state=done agent=${author} base=${base} finished=${new Date().toISOString()} exit=0 commits=1\n`, { flag: 'wx' });
      return { ok: true, worktree, commits: 1, files: paths };
    }
  } catch (error) {
    result = fail('artifact_materialize_failed', error.message);
  }
  if (created) {
    try {
      await git(projectRoot, 'worktree', 'remove', '--force', '--', worktree);
      await git(projectRoot, 'branch', '-D', '--', branch);
    } catch (error) {
      return fail('artifact_cleanup_failed', `${result.error}: ${error.message}`);
    }
  }
  return result;
}

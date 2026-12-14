import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { execFileAsync } from './exec-file.mjs';
import { FILE_RULES } from './task-type-lint.mjs';

const testPatterns = FILE_RULES.find(({ type }) => type === 'tests').patterns;
const isTest = (file) => testPatterns.some((pattern) => pattern.test(file));
const sourceExtensions = ['.mjs', '.js', '.cjs', '.ts', '.tsx', '.jsx'];
const maxTestBytes = 1024 * 1024;
const maxTestCandidates = 2000;
const gitTimeoutMs = 5000;

/**
 * Verify that a dispatch brief is available from the commit used to create the
 * worker worktree. Paths are resolved through realpath so a symlink cannot
 * escape the project root.
 */
export async function briefCommitted({ projectRoot, brief, base = null, exec = execFileAsync } = {}) {
  if (!projectRoot || !brief) return { ok: false, reason: 'brief path is required' };
  try {
    const root = await fs.promises.realpath(projectRoot);
    const candidate = path.resolve(root, brief);
    const requested = path.relative(root, candidate);
    if (!requested || requested.startsWith(`..${path.sep}`) || requested === '..' || path.isAbsolute(requested)) {
      return { ok: false, reason: 'brief is outside projectRoot' };
    }
    let target;
    try { target = await fs.promises.realpath(candidate); }
    catch (error) { return { ok: false, reason: error.code === 'ENOENT' ? 'brief does not exist' : error.message }; }
    const relative = path.relative(root, target);
    if (!relative || relative.startsWith(`..${path.sep}`) || relative === '..' || path.isAbsolute(relative)) {
      return { ok: false, reason: 'brief is outside projectRoot' };
    }
    const relpath = relative.split(path.sep).join('/');
    const options = { timeout: gitTimeoutMs, maxBuffer: 1024 * 1024 };
    if (base) {
      await exec('git', ['-C', root, 'cat-file', '-e', `${base}:${relpath}`], options);
    } else {
      await exec('git', ['-C', root, 'ls-files', '--error-unmatch', '--', relpath], options);
      await exec('git', ['-C', root, 'diff', '--quiet', 'HEAD', '--', relpath], options);
    }
    return { ok: true };
  } catch (error) {
    const detail = String(error?.stderr || error?.message || error).trim().replace(/\s+/g, ' ');
    return { ok: false, reason: detail || 'git check failed' };
  }
}

// Consume comments and strings before looking for imports in code. Capture only
// quoted specifiers in static imports, dynamic imports and require calls.
const comment = /\/\/[^\r\n]*(?=[\r\n]|$)|\/\*(?:[^*]|\*(?!\/))*\*\//.source;
const quotedText = /"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|`(?:\\[\s\S]|[^`\\])*`/.source;
const gap = String.raw`(?:\s|${comment})*`;
const defaultBinding = String.raw`[\w$]+${gap}(?:,${gap})?`;
const namedOrNamespace = String.raw`(?:\{[^}]*\}|\*${gap}as\b${gap}[\w$]+)${gap}`;
const staticImport = String.raw`import\b${gap}(?:type\b${gap})?(?:${defaultBinding})?(?:${namedOrNamespace})?from\b${gap}`;
const call = String.raw`(?:import|require)${gap}\(${gap}`;
const importSpecifiers = new RegExp(
  String.raw`${comment}|${quotedText}|(?<![\w$.])(?:${staticImport}|${call})(['"])(.*?)\1`, 'g'
);

function readText(file, { maxBytes = Infinity, followSymlinks = true } = {}) {
  try {
    // The working copy can replace a tracked file or directory with a symlink.
    if (!followSymlinks && fs.realpathSync(file) !== file) return '';
    const stat = fs.statSync(file);
    if (stat.isFile() && stat.size <= maxBytes) return fs.readFileSync(file, 'utf8');
  } catch { /* A missing or unreadable file provides no evidence. */ }
  return '';
}

export function relatedTests(options = {}) {
  try {
    const { projectRoot, files, brief = null } = options;
    const tracked = execFileSync('git', ['-C', projectRoot, 'ls-files', '-z', '--deduplicate'], {
      encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 16 * 1024 * 1024
    });
    const included = new Set(files.map((file) => path.posix.normalize(file)));
    const sources = new Set([...included].filter((file) =>
      !isTest(file) && sourceExtensions.includes(path.posix.extname(file))));
    if (!sources.size) return { ok: true, tests: [], outside: [] };

    const root = fs.realpathSync(projectRoot);
    const briefText = brief ? readText(path.resolve(root, brief)) : '';
    const tests = [];
    const candidates = tracked.split('\0').filter(isTest).slice(0, maxTestCandidates);
    for (const file of candidates) {
      const target = path.join(root, file);
      const text = readText(target, { maxBytes: maxTestBytes, followSymlinks: false });
      const imports = new Set();
      for (const [, , specifier] of text.matchAll(importSpecifiers)) {
        if (!specifier || !/^\.\.?\//.test(specifier)) continue;
        const resolved = path.posix.join(path.posix.dirname(file), specifier);
        if (path.posix.extname(resolved)) {
          if (sources.has(resolved)) imports.add(resolved);
        } else {
          for (const ext of sourceExtensions) {
            if (sources.has(resolved + ext)) imports.add(resolved + ext);
          }
        }
      }
      if (imports.size) tests.push({
        file, imports: [...imports], inFiles: included.has(file), mentionedInBrief: briefText.includes(file)
      });
    }
    const outside = tests.filter((test) => !test.inFiles && !test.mentionedInBrief).map((test) => test.file).sort();
    return { ok: true, tests, outside };
  } catch (error) {
    return { ok: false, error: error.message };
  }
}

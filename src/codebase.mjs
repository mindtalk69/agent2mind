import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

const IGNORE = /(^|\/)(node_modules|\.git|dist|build|out|coverage|\.venv|venv|vendor|\.next|target|\.cache)(\/|$)/;
const MANIFESTS = ['package.json', 'pyproject.toml', 'requirements.txt', 'pubspec.yaml', 'go.mod', 'Cargo.toml', 'pom.xml', 'build.gradle', 'composer.json', 'Gemfile'];
const SOURCE = /\.(mjs|js|jsx|ts|tsx|py|dart|go|rs|java|kt|swift|rb|php|cs|c|cc|cpp|h|hpp|vue|svelte|sql|sh|yml|yaml|toml)$/;
const REDACT = [
  [/sk-[A-Za-z0-9_-]{16,}/g, 'sk-…redacted'],
  [/((?:api[_-]?key|token|secret|password)\s*[:=]\s*["'])[^"']{8,}(["'])/gi, '$1…redacted$2'],
  [/-----BEGIN [A-Z ]+PRIVATE KEY-----[\s\S]*?-----END [A-Z ]+PRIVATE KEY-----/g, '…private key redacted…']
];

const redact = (s) => REDACT.reduce((acc, [re, to]) => String(acc).replace(re, to), s);
const read = (p, max = 5000) => {
  try {
    const raw = fs.readFileSync(p, 'utf8');
    return redact(raw.length > max ? raw.slice(0, max) + '\n…truncated…' : raw);
  } catch { return ''; }
};

function gitFiles(dir) {
  // Include untracked, non-ignored files: a plan generated before the first
  // commit must still see the work that exists on disk.
  const r = spawnSync('git', ['-C', dir, 'ls-files', '--cached', '--others', '--exclude-standard'], { encoding: 'utf8', timeout: 8000 });
  return r.status === 0 && r.stdout ? [...new Set(r.stdout.split('\n').filter(Boolean))] : [];
}

function walk(dir, base = dir, out = []) {
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    const rel = path.relative(base, full);
    if (IGNORE.test(rel)) continue;
    if (e.isDirectory()) walk(full, base, out);
    else out.push(rel);
  }
  return out;
}

// A bounded, whole-repo reading: file inventory, manifests, README and the
// first lines of the largest source files. It is deliberately capped so a
// generated plan cannot blow the controller's context window.
export function codebaseDigest(dir, maxChars = 30000) {
  const fromGit = gitFiles(dir);
  const files = (fromGit.length ? fromGit : walk(dir)).filter((f) => !IGNORE.test(f));
  const parts = [`Repository: ${path.basename(dir)}`, `Files: ${files.length}`, '', 'File inventory:', files.slice(0, 320).join('\n')];
  for (const name of ['README.md', 'README', ...MANIFESTS]) {
    const body = read(path.join(dir, name), 4500);
    if (body) parts.push('', `### ${name}`, body);
  }
  const ranked = files
    .filter((f) => SOURCE.test(f))
    .map((f) => {
      const full = path.join(dir, f);
      try { return { f, size: fs.statSync(full).size }; } catch { return { f, size: 0 }; }
    })
    .sort((a, b) => b.size - a.size)
    .slice(0, 24);
  for (const { f } of ranked) {
    const full = path.join(dir, f);
    const body = read(full, 1800);
    if (body) parts.push('', `### ${f}`, body);
  }
  const text = parts.join('\n');
  return text.length > maxChars ? text.slice(0, maxChars) + '\n…digest truncated…' : text;
}

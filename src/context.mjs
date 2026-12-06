import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { detectStack } from './stack.mjs';
import { docPresence } from './docs.mjs';
import { orchestratorBlock } from './orchestrator.mjs';

// The project half of agent2mind: read a repo once and write down what an agent
// would otherwise rediscover on every dispatch — what it is, how to run it, where
// things live, and which words mean what.
//
// The LLM-wiki pattern (docs/LLM-WIKI.md) has four keys here:
//   schema  — CLAUDE.md for the lead, AGENTS.md for the worker
//   index   — docs/agents/LADDER.md, the compiled order per task type
//   log     — tasks/ROUTING-LOG.md, append-only dispatch history
//   glossary— CONTEXT.md, the project's own language (a scan can seed, not fill)
// Everything generated here is derived and cited to its source.

export { detectStack };

const IGNORE = /(^|\/)(node_modules|\.git|dist|build|out|coverage|\.venv|venv|vendor|\.next|target|\.dart_tool)(\/|$)/;
const LANG = {
  '.mjs': 'JavaScript', '.cjs': 'JavaScript', '.js': 'JavaScript', '.jsx': 'JavaScript',
  '.ts': 'TypeScript', '.tsx': 'TypeScript', '.py': 'Python', '.dart': 'Dart', '.go': 'Go',
  '.rs': 'Rust', '.java': 'Java', '.kt': 'Kotlin', '.swift': 'Swift', '.rb': 'Ruby',
  '.php': 'PHP', '.cs': 'C#', '.vue': 'Vue', '.svelte': 'Svelte'
};
const MANIFESTS = ['package.json', 'pyproject.toml', 'requirements.txt', 'pubspec.yaml', 'go.mod', 'Cargo.toml', 'pom.xml', 'build.gradle'];

const read = (file, max = 20000) => {
  try { const raw = fs.readFileSync(file, 'utf8'); return raw.length > max ? raw.slice(0, max) : raw; } catch { return null; }
};
const exists = (dir, file) => { try { return fs.statSync(path.join(dir, file)); } catch { return null; } };

function walk(dir, base = dir, out = [], cap = 6000) {
  if (out.length >= cap) return out;
  let entries = [];
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return out; }
  for (const e of entries) {
    const full = path.join(dir, e.name);
    const rel = path.relative(base, full);
    if (IGNORE.test(rel)) continue;
    if (e.isDirectory()) walk(full, base, out, cap);
    else out.push(rel);
  }
  return out;
}

function filesIn(dir) {
  let fromGit = [];
  try {
    // --others --exclude-standard includes untracked, non-ignored files. Plain
    // `git ls-files` silently hides the work an agent just wrote but did not commit.
    const out = execFileSync('git', ['-C', dir, 'ls-files', '--cached', '--others', '--exclude-standard'], { timeout: 8000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    fromGit = out.split('\n').filter(Boolean);
  } catch {}
  const files = fromGit.length ? [...new Set(fromGit)] : walk(dir);
  return files.filter((f) => !IGNORE.test(f));
}

function packageManager(dir, pkg) {
  const declared = pkg && typeof pkg.packageManager === 'string' ? pkg.packageManager.split('@')[0] : null;
  if (declared) return declared;
  if (exists(dir, 'pnpm-lock.yaml')) return 'pnpm';
  if (exists(dir, 'yarn.lock')) return 'yarn';
  if (exists(dir, 'bun.lockb')) return 'bun';
  if (exists(dir, 'package-lock.json')) return 'npm';
  return pkg ? 'npm' : null;
}

function cleanParagraph(text) {
  return String(text || '')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')          // images / badges
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')       // links → text
    .replace(/[*_`>#]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function readmeSummary(dir) {
  const raw = read(path.join(dir, 'README.md')) || read(path.join(dir, 'README'));
  if (!raw) return null;
  const lines = raw.split('\n');
  const start = lines.findIndex((l) => /^[A-Za-z0-9]/.test(l.trim()) && !/^(!\[|\[!|<)/.test(l.trim()));
  if (start < 0) return null;
  const para = [];
  for (const line of lines.slice(start)) {
    if (!line.trim()) { if (para.length) break; else continue; }
    if (para.length && /^#{1,6}\s/.test(line)) break;
    para.push(line);
  }
  const text = cleanParagraph(para.join(' '));
  return text.length >= 40 ? text.slice(0, 600) : null;
}

function nodeCommands(dir, pkg, pm) {
  const out = [];
  const run = (s) => (pm === 'npm' ? `npm run ${s}` : `${pm} ${s}`);
  const install = exists(dir, 'pnpm-lock.yaml') ? 'pnpm install'
    : exists(dir, 'yarn.lock') ? 'yarn install'
      : exists(dir, 'bun.lockb') ? 'bun install'
        : exists(dir, 'package-lock.json') ? 'npm ci' : 'npm install';
  out.push({ id: 'install', label: 'install', cmd: install, source: install.endsWith('ci') ? 'package-lock.json' : 'lockfile / manifest' });
  const scripts = (pkg && pkg.scripts) || {};
  const add = (id, label, names) => {
    const hit = names.find((n) => typeof scripts[n] === 'string');
    if (hit) out.push({ id, label, cmd: hit === 'test' && pm === 'npm' ? 'npm test' : run(hit), source: `package.json scripts.${hit}` });
  };
  add('test', 'test', ['test', 'tests']);
  add('lint', 'lint', ['lint']);
  add('typecheck', 'typecheck', ['typecheck', 'type-check']);
  add('build', 'build', ['build']);
  add('dev', 'run locally', ['dev', 'start']);
  return out;
}

function pythonCommands(dir) {
  const out = [];
  const pyproject = read(path.join(dir, 'pyproject.toml'), 8000) || '';
  const install = exists(dir, 'pyproject.toml')
    ? 'python3 -m venv .venv && . .venv/bin/activate && pip install -e .'
    : 'python3 -m venv .venv && . .venv/bin/activate && pip install -r requirements.txt';
  out.push({ id: 'install', label: 'install', cmd: install, source: exists(dir, 'pyproject.toml') ? 'pyproject.toml' : 'requirements.txt' });
  if (exists(dir, 'tests') || /\[tool\.pytest/.test(pyproject)) out.push({ id: 'test', label: 'test', cmd: 'pytest', source: 'tests/ or [tool.pytest]' });
  if (/\[tool\.ruff/.test(pyproject)) out.push({ id: 'lint', label: 'lint', cmd: 'ruff check .', source: '[tool.ruff]' });
  return out;
}

export function scanProject(dir, { stack } = {}) {
  const name = path.basename(dir);
  const pkgRaw = read(path.join(dir, 'package.json'));
  let pkg = null;
  try { pkg = pkgRaw ? JSON.parse(pkgRaw) : null; } catch { pkg = null; }
  const st = stack || detectStack(dir);
  const pm = st === 'node' ? packageManager(dir, pkg) : null;
  const files = filesIn(dir);

  const langs = {};
  for (const f of files) {
    const ext = path.extname(f);
    if (LANG[ext]) langs[LANG[ext]] = (langs[LANG[ext]] || 0) + 1;
  }

  const groups = {};
  for (const f of files) {
    const parts = f.split('/');
    if (parts.length === 1) continue;
    const top = parts[0] + '/';
    groups[top] = (groups[top] || 0) + 1;
    if (['apps/', 'packages/', 'services/', 'libs/'].includes(top) && parts.length > 2) {
      const child = top + parts[1] + '/';
      groups[child] = (groups[child] || 0) + 1;
    }
  }
  const layout = Object.entries(groups)
    .filter(([p]) => p.split('/').length === 2 || ['apps/', 'packages/', 'services/', 'libs/'].includes(p))
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([p, n]) => ({ path: p, files: n }));

  // package.json `bin` is either a string or a map; Object.values('cli.js')
  // would turn a valid string into one-character candidates.
  const bins = pkg && pkg.bin ? (typeof pkg.bin === 'string' ? [pkg.bin] : Object.values(pkg.bin)) : [];
  const candidates = [
    pkg && pkg.main, pkg && pkg.module, ...bins,
    'src/server.mjs', 'src/index.mjs', 'src/cli.mjs', 'src/index.js', 'src/index.ts', 'src/main.ts', 'src/app.ts',
    'index.js', 'app.js', 'manage.py', 'main.py', 'app.py', 'lib/main.dart'
  ].filter((c) => typeof c === 'string' && c && !c.includes('<'));
  const entrypoints = [...new Set(candidates)].filter((c) => exists(dir, c)).slice(0, 5);

  const readme = readmeSummary(dir);
  const description = pkg && pkg.description
    ? { text: cleanParagraph(pkg.description).slice(0, 600), source: 'package.json description' }
    : readme
      ? { text: readme, source: 'README first paragraph' }
      : { text: '', source: null };

  const commands = st === 'node' ? nodeCommands(dir, pkg, pm)
    : st === 'python' ? pythonCommands(dir)
      : st === 'flutter' ? [
        { id: 'install', label: 'install', cmd: 'flutter pub get', source: 'pubspec.yaml' },
        { id: 'test', label: 'test', cmd: 'flutter test', source: 'Flutter' },
        { id: 'lint', label: 'analyze', cmd: 'flutter analyze', source: 'Flutter' }
      ]
        : st === 'go' ? [
          { id: 'install', label: 'install', cmd: 'go mod download', source: 'go.mod' },
          { id: 'test', label: 'test', cmd: 'go test ./...', source: 'Go' },
          { id: 'lint', label: 'vet', cmd: 'go vet ./...', source: 'Go' }
        ] : [];

  const docs = docPresence(dir);

  return {
    dir, name, stack: st, packageManager: pm,
    files: files.length,
    languages: Object.entries(langs).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([name, count]) => ({ name, count })),
    layout, entrypoints, description, commands,
    manifests: MANIFESTS.filter((f) => exists(dir, f)),
    scripts: (pkg && pkg.scripts) || {},
    docs
  };
}

function commandTable(facts) {
  if (!facts.commands.length) {
    return ['No commands detected for this stack. Add them to the manifest so a worker does not guess.', ''];
  }
  const rows = facts.commands.map((c) => `| ${c.label} | \`${c.cmd}\` | ${c.source} |`);
  return ['| what | command | source |', '|---|---|---|', ...rows, ''];
}

function layoutList(facts) {
  if (!facts.layout.length) return ['_No directories yet._', ''];
  return [...facts.layout.map((l) => `- \`${l.path}\` — ${l.files} file${l.files === 1 ? '' : 's'}`), ''];
}

function descriptionOr(facts, fallback) {
  return facts.description.text || fallback;
}

const DATE = () => new Date().toISOString().slice(0, 10);

// The LLM-wiki keys, in the exact shape an agent should look for. This is a
// compact map, not a copy of the gist: source URL plus the local key -> file
// contract and the parseable log prefix.
function wikiKeys() {
  return [
    '## Knowledge base keys (LLM Wiki)',
    '',
    'This project follows the [LLM Wiki pattern](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f):',
    'raw sources → schema → index → log. Start here, then follow the key you need.',
    '',
    '| key | file | job |',
    '|---|---|---|',
    '| `schema` | `CLAUDE.md` / `AGENTS.md` | how to work; update when the workflow changes |',
    '| `index` | `docs/agents/LADDER.md` | worker order per task type, with evidence |',
    '| `log` | `tasks/ROUTING-LOG.md` | append-only history |',
    '| `glossary` | `CONTEXT.md` | the project\'s own words |',
    '',
    'The codebase is the raw source: read it, never rewrite it to fit the wiki. Wiki log entries use',
    'the key pattern `## [YYYY-MM-DD] <ingest|query|lint> | <title>`; dispatch rows keep',
    '`YYYY-MM-DD | agent | lane | files | result | note`.',
    ''
  ];
}

export function renderClaude(facts, { lanes = '', date = DATE(), owner } = {}) {
  const L = [];
  L.push(`# CLAUDE.md — ${facts.name}`, '');
  L.push(`_Generated by agent2mind on ${date} from the repo (${facts.files} files, ${facts.stack}). ` +
    'Commands were detected, not guessed. Edit freely — agent2mind only creates this file when it is missing._', '');
  L.push('## What this is', '', descriptionOr(facts, '_Fill this in: what the project does, for whom, and what "done" means._'), '');
  L.push(orchestratorBlock(owner), '');
  L.push('**Lane resolution**: follow the orchestrator contract above for `capabilities` / `generalist: true`,');
  L.push('`policy.coordinators`, and pinned-model reconciliation with `Apply` and `verifiedAt`.', '');
  L.push('## Commands', '', 'Run from the repo root.', '', ...commandTable(facts));
  L.push('## Where things live', '', ...layoutList(facts));
  if (facts.entrypoints.length) L.push('Entry points:', '', ...facts.entrypoints.map((e) => `- \`${e}\``), '');
  L.push('## Read before you act', '');
  L.push('- `AGENTS.md` — worker protocol, scope rule, quality gate.');
  L.push('- `CONTEXT.md` — the project\'s language. Use its terms exactly.');
  L.push('- `docs/orchestration-policy.md` — plan-first preparation, decision ownership, assignment verification, failure return and stopping policy.');
  L.push('- `tasks/ROUTING-LOG.md` — what the fleet has already tried here.');
  L.push('- `docs/agents/LADDER.md` — worker order per task type; it appears after the project has its own dispatches.');
  L.push('');
  L.push(...wikiKeys());
  L.push('## Plan first', '');
  L.push('For nontrivial work, prepare a reviewable plan before dispatch: objective and evidence, scope,');
  L.push('task breakdown, explicit `Files:` allowlists, acceptance criteria, verification commands and');
  L.push('dependencies. Submit it to Hermes for executability checks; JEV reviews decisions the policy');
  L.push('requires. The Orchestrator authorizes one plan revision; Hermes dispatches only from it. Draft');
  L.push('plans and obsolete revisions cannot dispatch. Production code changes remain delegation-first;');
  L.push('preparing the plan does not need an implementation exception.');
  L.push('');
  L.push('## Dispatch', '');
  L.push('This project is dispatcher-agnostic: `agent-dispatch`, an Orca handoff, or a human lead can run it.');
  L.push('The lead reviews every branch against the gate in `AGENTS.md`; a worker stays inside the `Files:`');
  L.push('list of its brief in `tasks/`.', '');
  if (lanes) L.push('## Lanes', '', lanes, '');
  return L.join('\n');
}

export function renderAgents(facts, { lanes = '', date = DATE(), owner } = {}) {
  const L = [];
  L.push(`# AGENTS.md — ${facts.name}`, '');
  L.push('A lead session (the coordinator) dispatches each worker onto exactly one task, then reviews the');
  L.push('result before it counts. This file is what a worker reads; the fleet config is in **agent2mind**.', '');
  L.push('## What this is', '', descriptionOr(facts, '_Fill this in._'), '');
  L.push(orchestratorBlock(owner), '');
  L.push('**Lane resolution**: follow the orchestrator contract above for `capabilities` / `generalist: true`,');
  L.push('`policy.coordinators`, and pinned-model reconciliation with `Apply` and `verifiedAt`.', '');
  L.push('## Commands', '', 'Run these yourself and report the real output; do not claim a check you did not run.', '', ...commandTable(facts));
  L.push('## Where things live', '');
  L.push('- **Briefs**: `tasks/<branch>.md`, written from `tasks/TEMPLATE.md`. Every brief has a `Files:`');
  L.push('  list and a `## How to verify` command; both are enforced.');
  L.push('- **History**: `tasks/ROUTING-LOG.md` — one line per dispatch. Read it before routing.');
  L.push('- **Lane map**: `docs/agents/fleet.json` (generated by agent2mind).');
  L.push('- **Orchestration policy**: `docs/orchestration-policy.md` — plan-first preparation, decision ownership, assignment verification, completion, failure return, escalation and stopping conditions.');
  L.push('- **Plan before dispatch**: for nontrivial work the lead records a versioned plan with each task\'s');
  L.push('  objective, `Files:` allowlist, acceptance criteria, verification command, dependencies and required');
  L.push('  capabilities. Draft plans and stale revisions cannot dispatch; the plan is not authorization to');
  L.push('  widen your brief.');
  L.push('- **Glossary**: `CONTEXT.md` — the words this project uses; follow them.');
  L.push('');
  L.push(...wikiKeys());
  if (facts.layout.length) {
    L.push('## Layout', '');
    L.push(...layoutList(facts));
  }
  L.push('## Worker protocol', '');
  L.push('1. Work only inside the files named in your brief.');
  L.push('2. Run the brief\'s verify commands yourself; report their real output.');
  L.push('3. If something is ambiguous, pick the simplest option and say so at the end — do not widen scope.');
  L.push('4. Report back: what changed, the verify output, anything you surfaced for the lead.');
  L.push('');
  L.push('## Quality gate', '');
  L.push('The lead reviews every branch: `git diff <base>...<branch>`, in-scope only, no secrets, no deleted');
  L.push('or skipped tests, verify commands green. Then rebase → merge, or send back to the **same** worker.', '');
  if (lanes) L.push('## Lanes', '', lanes, '');
  return L.join('\n');
}

export function renderGemini(facts, { owner } = {}) {
  return [
    `# GEMINI.md — ${facts.name}`, '',
    'agy reads AGENTS.md and GEMINI.md; this file mirrors the orchestrator contract so they never conflict. Everything else lives in AGENTS.md.', '',
    orchestratorBlock(owner), ''
  ].join('\n');
}

export function renderContext(facts, { date = DATE() } = {}) {
  const L = [];
  L.push(`# ${facts.name} — context`, '');
  L.push(`_Seeded by agent2mind on ${date}${facts.description.source ? ` from the ${facts.description.source}` : ''}. ` +
    'The glossary is the one part a scan cannot write: fill it as you go, and correct it when a term drifts._', '');
  L.push('## What this is', '', descriptionOr(facts, '_Fill this in: what the project does, for whom, and the words it uses for those things._'), '');
  L.push('This is the `glossary` key in the LLM Wiki pattern: the project\'s own words. A scan seeds it;');
  L.push('a human or lead fills it incrementally.', '');
  L.push('## Ubiquitous language', '');
  L.push('Terms the code, the briefs and the reviews must share exactly. Add a term the first time two');
  L.push('people could reasonably name the same thing differently.', '');
  L.push('**Term (English)**:');
  L.push('Definition: what it is, and what it is not.');
  L.push('_Avoid_: synonyms that must not appear', '');
  L.push('<!-- agent2mind: no terms captured yet. Ask the lead to fill these from the code and the domain. -->', '');
  L.push('## Decisions', '');
  L.push('Run-level decisions belong in decisions.md, newest first (create it when the first one lands).');
  L.push('Standing product decisions belong wherever the team already reads them, so there is exactly one copy.', '');
  return L.join('\n');
}

// The gist's "lint" pass, applied to the project's own documents: do the paths they
// promise still exist, is the glossary still empty, is the compiled ladder older than
// the log it was built from.
export function lintDocs(facts) {
  const findings = [];
  const add = (level, file, message) => findings.push({ level, file, message });
  const docFiles = ['CLAUDE.md', 'AGENTS.md', 'CONTEXT.md'].filter((f) => exists(facts.dir, f));

  for (const file of docFiles) {
    const raw = read(path.join(facts.dir, file)) || '';
    const refs = [...raw.matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim());
    for (const ref of new Set(refs)) {
      if (!ref || ref.length > 120) continue;
      if (/^(https?:|~|\/|\$|\*|\.\.\.|#)/.test(ref)) continue;
      if (/[\s<>|]/.test(ref)) continue;
      if (/[*?{[]/.test(ref)) continue; // a glob, not a path anyone can verify
      if (!ref.endsWith('/') && !/\.(md|json|jsonl|ts|tsx|js|mjs|cjs|py|go|dart|yaml|yml|toml|sh|sql|css|html|txt|png|jpe?g|svg|lock)$/.test(ref)) continue;
      // A bare filename (or extension) is a name, not a path this repo can prove.
      // Only check refs with a directory component or an explicit ./ / ../ prefix.
      if (!ref.includes('/') && !ref.startsWith('./') && !ref.startsWith('../')) continue;
      const target = ref.replace(/[),.;:]+$/, '');
      // The ladder is derived and intentionally absent until local evidence exists.
      // The generated schema documents may still name it as a future key.
      if (target === 'docs/agents/LADDER.md' && !facts.docs.ladder) continue;
      if (!exists(facts.dir, target)) add('warn', file, `references \`${ref}\`, which does not exist`);
    }
  }

  const has = (file) => !!exists(facts.dir, file);
  const context = read(path.join(facts.dir, 'CONTEXT.md'));
  // The seed template contains a `**Term (English)**:` example; that is not a captured term.
  const terms = (context || '').match(/^\*\*[^*]+\*\*:/gm) || [];
  const realTerms = terms.filter((t) => !/^\*\*Term \(English\)\*\*:/.test(t));
  if (has('CONTEXT.md') && context && !realTerms.length) {
    add('warn', 'CONTEXT.md', 'glossary has no terms yet');
  }
  if (!has('CONTEXT.md')) add('warn', 'CONTEXT.md', 'missing — the project has no shared language');
  if (!has('AGENTS.md')) add('warn', 'AGENTS.md', 'missing — a worker has no protocol');
  if (!has('CLAUDE.md')) add('warn', 'CLAUDE.md', 'missing — a lead has no commands or map');
  if (!has('docs/agents/fleet.json')) add('warn', 'docs/agents/fleet.json', 'missing — run `node src/cli.mjs bootstrap <project> --yes`');
  if (!has('docs/orchestration-policy.md')) add('warn', 'docs/orchestration-policy.md', 'missing — run `node src/cli.mjs bootstrap <project> --yes`');

  const log = exists(facts.dir, 'tasks/ROUTING-LOG.md');
  // LADDER is derived and intentionally absent until there is local evidence;
  // a missing index is not a defect. Once it exists, it must not lag the log.
  if (log && has('docs/agents/LADDER.md')) {
    try {
      const logAt = fs.statSync(path.join(facts.dir, 'tasks/ROUTING-LOG.md')).mtimeMs;
      const ladderAt = fs.statSync(path.join(facts.dir, 'docs/agents/LADDER.md')).mtimeMs;
      if (logAt > ladderAt + 1000) add('warn', 'docs/agents/LADDER.md', 'older than the routing log — regenerate it');
    } catch {}
  }
  if (!facts.commands.some((c) => c.id === 'test')) add('warn', 'commands', 'no test command detected');

  const order = { error: 0, warn: 1, info: 2 };
  findings.sort((a, b) => (order[a.level] ?? 9) - (order[b.level] ?? 9) || a.file.localeCompare(b.file));
  return { ok: findings.length === 0, findings };
}

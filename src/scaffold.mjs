import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import * as P from './paths.mjs';
import { compose, laneBlock, fleetJson, mergeFleet, projectLaneBlock } from './strategy.mjs';
import { AGENTS } from './agents.mjs';
import { scanProject, renderClaude, renderAgents, renderGemini, renderContext } from './context.mjs';
import { docsOwner, ORCHESTRATOR_START, upsertOrchestrator } from './orchestrator.mjs';
import { collectRows, buildLadder, renderMarkdown } from './ladder.mjs';
import { loadRoutingPolicy } from './routing.mjs';
import { backupFile, stamp } from './backup.mjs';
import { renderPolicy, upsertPolicyPointer, upsertPolicyDoc } from './policy.mjs';

const STACKS = {
  node:    { setup: 'node',    hint: 'package.json detected' },
  python:  { setup: 'python',  hint: 'pyproject/requirements' },
  flutter: { setup: 'flutter', hint: 'pubspec.yaml' },
  go:      { setup: 'go',      hint: 'go.mod' },
  other:   { setup: 'other',   hint: 'no dependency step' }
};

// The Projects → Rescan docs button is deliberately narrower than bootstrap:
// it refreshes the documents and the machine-readable lane map, never the setup
// hook, brief template or gitignore. Hand-written prose stays outside the
// marker-delimited lane block.
const LANE_RE = /<!-- agent2mind:lanes:start -->[\s\S]*?<!-- agent2mind:lanes:end -->/;

const DOCS_ONLY = new Set([
  'AGENTS.md', 'CLAUDE.md', 'GEMINI.md', 'CONTEXT.md',
  'tasks/ROUTING-LOG.md', 'docs/agents/LADDER.md', 'docs/agents/fleet.json',
  'docs/orchestration-policy.md'
]);

const BRIEF_TEMPLATE = `# Task: <one-line title>

Type: <ui | api | core | perf | tail | migration | research | tests | review | docs | integration>

## Goal
What must be true when this is done, in 2-4 sentences, and why it matters.

<!-- gate-push reads the bullets under "Files:" to prove the diff stayed in scope.
     The label must sit at column 0, and no comment may sit between it and the bullets. -->
Files:
- path/to/file.ts
- path/to/file.test.ts

## Classification and review
- Required capabilities, tools, permissions and environment: ...
- Complexity and ambiguity: ...
- Incorrect-result impact: <low | moderate | high + concrete impact>
- Review depth: <routine | moderate | high-impact + rationale>
- Independent reviewer: <agent/model in a separate session and task, or pending + reason>
- Base: <exact base revision>
- Head or immutable artifact: <fill at review handoff>

## Scope
- In scope:
  - ...
- Out of scope - do NOT touch:
  - ...

## Acceptance criteria
- [ ] ...
- [ ] Existing tests and lint still pass

## How to verify
\`\`\`bash
# the exact commands that must pass
npm test
\`\`\`

## Review evidence
- Actual test results: ...
- Dependencies, assumptions and known limitations: ...
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files.

## Recovery
- Budget: <project default from docs/agents/fleet.json policy.recovery | maxAttempts 0-2 for this task>
- Unknown cause with no commits: <reassign (project default) | orchestrator>
- On a token, payment, quota, rate-limit, network, timeout or unknown failure, Hermes moves the task to
  another idle eligible lane within this budget and reports it to the Orchestrator's inbox and
  tasks/ROUTING-LOG.md. Task failures, killed runs, partial work, high-impact tasks and an exhausted
  budget return to the Orchestrator.

## Constraints
- No new dependencies unless listed here
- Do not change public APIs or function signatures unless stated above
- Match existing style; no unrelated refactors, renames or reformatting
- If something is ambiguous, choose the simplest option and note it at the end

<!-- agent2mind: agent=<id> branch=agent/<id>/<slug> base=<ref> -->
`;

const SETUP = {
  node: `#!/usr/bin/env bash
# the dispatcher runs this instead of a guessed package-manager install.
set -euo pipefail
if [ -f pnpm-lock.yaml ] && command -v pnpm >/dev/null; then pnpm install --frozen-lockfile
elif [ -f yarn.lock ] && command -v yarn >/dev/null; then yarn install --frozen-lockfile
elif [ -f package-lock.json ]; then npm ci
else npm install
fi
`,
  python: `#!/usr/bin/env bash
# the dispatcher runs this instead of a guessed package-manager install.
set -euo pipefail
python3 -m venv .venv
. .venv/bin/activate
if [ -f requirements.txt ]; then pip install -q -r requirements.txt
elif [ -f pyproject.toml ]; then pip install -q -e .
fi
`,
  flutter: `#!/usr/bin/env bash
# the dispatcher runs this instead of a guessed package-manager install.
set -euo pipefail
command -v flutter >/dev/null || { echo "flutter not on PATH" >&2; exit 1; }
flutter pub get
`,
  go: `#!/usr/bin/env bash
set -euo pipefail
command -v go >/dev/null || { echo "go not on PATH" >&2; exit 1; }
go mod download
`,
  other: `#!/usr/bin/env bash
# No dependency step for this stack. Replace with your own.
set -euo pipefail
echo "no setup step"
`
};

const ROUTING_LOG = `# Routing log

Dispatch rows (one per finished dispatch):
\`date | agent | lane | files | result (merged / fixed / dropped) | note\`

Wiki log entries (LLM Wiki pattern; ignored by parseRoutingLog):
\`## [YYYY-MM-DD] <ingest|query|lint> | <title>\`

Backfilled from the agent2mind bootstrap on ${new Date().toISOString().slice(0, 10)}.
This file is the chronological evidence of which agent works here and what changed the docs.
`;

function lanesFor(strategy, ids) {
  // An explicit list is the project's assignment. An empty list means none:
  // selecting no worker must not scaffold the whole enabled roster.
  const use = Array.isArray(ids) ? ids : strategy.agents.filter((a) => a.enabled).map((a) => a.id);
  return use.filter((id) => AGENTS.some((a) => a.id === id)).map((id) => {
    const a = strategy.agents.find((x) => x.id === id) || {};
    return { agent: id, lane: a.lane, model: a.model || null, flags: compose(a) || null, verified: null };
  });
}

export function scaffold({ name, stack = 'node', root, git = true, lanes = [], strategy, register = true }) {
  if (!/^[a-z][a-z0-9-]{1,38}$/.test(String(name || ''))) throw new Error('name must be 2-39 chars: lowercase letters, digits, hyphen');
  const st = STACKS[stack] ? stack : 'other';
  const base = root || P.PROJECT_ROOTS[0];
  const dir = path.join(base, name);
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) throw new Error('directory already exists and is not empty: ' + dir);

  const created = [];
  const put = (rel, content, mode) => {
    const f = path.join(dir, rel);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, content);
    if (mode) fs.chmodSync(f, mode);
    created.push(rel);
  };

  const laneList = lanesFor(strategy, lanes);
  // A new project starts with the lanes the operator selected. They are declared,
  // not yet scanned. There is no ceiling by default; a numeric strategy cap is
  // applied as a throttle when one is set.
  const rawCeiling = strategy.policy && strategy.policy.maxConcurrent;
  const n = Number(rawCeiling);
  const ceiling = rawCeiling == null || rawCeiling === 'auto' || !Number.isFinite(n) || n < 0 ? null : Math.floor(n);
  const policy = {
    ...strategy.policy,
    maxConcurrent: ceiling == null ? laneList.length : Math.min(ceiling, laneList.length),
    maxConcurrentCeiling: ceiling
  };

  put('README.md', `# ${name}\n\nFleet-managed project. Briefs live in \`tasks/\`, the lane map in \`docs/agents/fleet.json\`.\n\n## Dispatch\n\n\`\`\`bash\nagent-dispatch run codex agent/codex/first-task tasks/agent-codex-first-task.md --bg\n\`\`\`\n`);
  put('tasks/TEMPLATE.md', BRIEF_TEMPLATE);
  put('tasks/ROUTING-LOG.md', ROUTING_LOG);
  put('docs/agents/fleet.json', JSON.stringify({
    schema: 1, source: 'agent2mind', project: name, stack: st,
    updated: new Date().toISOString(), reviewed: new Date().toISOString().slice(0, 10),
    policy,
    lanes: laneList
  }, null, 2) + '\n');
  put('.agent-setup.sh', SETUP[st], 0o755);
  put('.gitignore', stack === 'node'
    ? 'node_modules/\ndist/\n.env\n.env.*\n!.env.example\n'
    : stack === 'python'
      ? '__pycache__/\n.venv/\n*.pyc\n.env\n.env.*\n!.env.example\n'
      : stack === 'flutter' ? 'build/\n.dart_tool/\n.env\n' : '.env\n.env.*\n!.env.example\n');
  // briefs are tracked on purpose: the gate scores a diff against the brief, so the brief must survive
  put('docs/agents/.gitkeep', '');

  // Generate the schema/glossary from the same scan bootstrap uses. The only
  // difference is scope: a brand-new repo has no manifest yet, so claiming a
  // package-manager command would be a guess rather than a detection.
  const facts = scanProject(dir, { stack: st });
  if (!facts.manifests.length) facts.commands = [];
  const block = laneBlock(strategy, laneList.map((l) => l.agent));
  const owner = docsOwner(policy);
  put('AGENTS.md', renderAgents(facts, { lanes: block, owner }));
  put('CLAUDE.md', renderClaude(facts, { lanes: block, owner }));
  if (owner?.agent === 'agy') put('GEMINI.md', renderGemini(facts, { owner }));
  put('CONTEXT.md', renderContext(facts));
  put('docs/orchestration-policy.md', renderPolicy(facts));

  if (git) {
    try {
      execFileSync('git', ['init', '-q', '-b', 'main'], { cwd: dir, timeout: 10000 });
      execFileSync('git', ['add', '-A'], { cwd: dir, timeout: 10000 });
      execFileSync('git', ['-c', 'user.name=agent2mind', '-c', 'user.email=agent2mind@local', 'commit', '-q', '-m', 'chore: bootstrap fleet-managed project'], { cwd: dir, timeout: 10000 });
      created.push('(git) initialised + first commit');
    } catch (e) { created.push('(git) skipped: ' + String(e.message).slice(0, 120)); }
  }
  if (register && strategy) {
    strategy.projects[name] = { apply: true, agents: laneList.map((l) => l.agent) };
    created.push('(strategy) registered, apply=true');
  }
  return { dir, stack: st, created, lanes: laneList };
}

export const scaffoldStacks = Object.keys(STACKS);

const PY_HOOK = [
'#!/usr/bin/env bash',
'# the dispatcher runs this in a fresh worktree instead of its npm ladder.',
'# Generated by agent2mind — edit freely; it is yours.',
'set -euo pipefail',
'REQ=""',
'for f in requirements.txt requirements-dev.txt requirements-web.txt requirements-worker.txt requirements-fastapi.txt; do',
'  if [ -f "$f" ]; then REQ="$f"; break; fi',
'done',
'export PIP_CACHE_DIR="${PIP_CACHE_DIR:-$HOME/.cache/pip}"',
'python3 -m venv .venv',
'. .venv/bin/activate',
'if [ -n "$REQ" ]; then',
'  if command -v uv >/dev/null 2>&1; then uv pip install -q -r "$REQ"; else pip install -q -r "$REQ"; fi',
'  echo "installed from $REQ"',
'elif [ -f pyproject.toml ]; then pip install -q -e .',
'else echo "no python manifest found; nothing to install" >&2',
'fi',
''].join(String.fromCharCode(10));

function pythonHook(dir) {
  const found = ['requirements.txt','requirements-dev.txt','requirements-web.txt','requirements-worker.txt','requirements-fastapi.txt','pyproject.toml'].filter((f) => fs.existsSync(path.join(dir, f)));
  const note = found.length ? '# found today: ' + found.join(', ') : '# no manifest found; add one or edit this hook';
  return PY_HOOK.replace('# Generated by agent2mind — edit freely; it is yours.', '# Generated by agent2mind — edit freely; it is yours.' + String.fromCharCode(10) + note);
}

// Backfill an EXISTING project: create only what is missing, append the lane block,
// never git init / add / push.
export function bootstrapPlan({ project, strategy, scan, docsOnly = false, roles }) {
  const p = (scan.projects || []).find((x) => x.name === project);
  if (!p) throw new Error('unknown project: ' + project);
  const dir = p.dir;
  const entries = [];
  const rel = (f) => path.join(dir, f);
  const exists = (f) => fs.existsSync(rel(f));
  const add = (file, content, note) => entries.push({ file, action: exists(file) ? 'skip' : 'create', content: exists(file) ? null : content, note });

  add('tasks/TEMPLATE.md', BRIEF_TEMPLATE, 'the brief, incl. the Files: contract');
  add('tasks/ROUTING-LOG.md', ROUTING_LOG, 'where dispatch history lands');
  const fleetRel = 'docs/agents/fleet.json';
  const fleetNext = { ...fleetJson(strategy, project, scan), stack: p.stack };
  const cfgProject = (strategy.projects && strategy.projects[project]) || {};
  // The fleet this plan leaves on disk; the lane tables below are built from it (codex review r2 B2).
  let fleetFinal = fleetNext;
  if (docsOnly && exists(fleetRel)) {
    // A rescan must keep the machine-readable lane map current without losing
    // hand-written caveats. Ignore generated timestamps when deciding to write.
    const raw = fs.readFileSync(rel(fleetRel), 'utf8');
    // Removals are carried out only by Apply, which also clears their markers (codex/dsh review r3 B1/B4):
    // a rescan keeps every lane fleet.json has.
    fleetFinal = mergeFleet(raw, fleetNext, { scan });
    const merged = JSON.stringify(fleetFinal, null, 2) + String.fromCharCode(10);
    const normalize = (t) => {
      try {
        const j = JSON.parse(t);
        delete j.updated;
        delete j.reviewed;
        for (const lane of j.lanes || []) delete lane.verified;
        return JSON.stringify(j);
      } catch { return t; }
    };
    const same = normalize(raw) === normalize(merged);
    entries.push({ file: fleetRel, action: same ? 'skip' : 'replace', content: same ? null : merged, note: same ? 'lane map up to date' : 'lane map merged from the strategy' });
  } else {
    add(fleetRel, JSON.stringify(fleetNext, null, 2) + String.fromCharCode(10), 'lane map');
    // An existing fleet.json that this plan skips stays the assignment source.
    if (exists(fleetRel)) { try { fleetFinal = JSON.parse(fs.readFileSync(rel(fleetRel), 'utf8')); } catch { /* fall back to the generated map */ } }
  }
  add('.agent-setup.sh', p.stack === 'python' ? pythonHook(dir) : SETUP[p.stack] || SETUP.other, 'dependency step for ' + p.stack);

  // python repos: keep the per-worktree venv out of git status
  if (p.stack === 'python') {
    const gi = rel('.gitignore');
    const raw = fs.existsSync(gi) ? fs.readFileSync(gi, 'utf8') : null;
    if (raw === null || !/^\.venv\/?$/m.test(raw)) entries.push({ file: '.gitignore', action: raw === null ? 'create' : 'append', content: raw === null ? '.venv/\n' : null, append: '.venv/\n', note: 'ignore the worktree venv' });
  }

  const facts = scanProject(dir, { stack: p.stack });
  const policyRel = 'docs/orchestration-policy.md';
  if (exists(policyRel)) {
    const raw = fs.readFileSync(rel(policyRel), 'utf8');
    const refreshed = upsertPolicyDoc(raw, facts);
    entries.push({
      file: policyRel,
      action: refreshed.changed ? 'replace' : 'skip',
      content: refreshed.changed ? refreshed.content : null,
      note: refreshed.reason
    });
  } else {
    entries.push({ file: policyRel, action: 'create', content: renderPolicy(facts), note: 'canonical coordination policy' });
  }
  const finalPolicy = (fleetFinal && fleetFinal.policy) || {};
  const owner = docsOwner(finalPolicy, roles);
  const block = fleetFinal && Array.isArray(fleetFinal.lanes)
    ? laneBlock(strategy, cfgProject.agents || [], {
      lanes: fleetFinal.lanes,
      maxConcurrent: finalPolicy.maxConcurrent ?? null,
      ceiling: finalPolicy.maxConcurrentCeiling === undefined ? null : finalPolicy.maxConcurrentCeiling
    })
    : projectLaneBlock(strategy, project, dir);

  // Root instructions: upsert the orchestration-policy pointer (or the full
  // orchestrator block when it already exists), then keep the lane table in
  // sync. The full file is rewritten only from the text we just read, so
  // hand-written prose survives; bootstrapApply backs it up first.
  for (const f of ['AGENTS.md', 'CLAUDE.md']) {
    const raw = exists(f) ? fs.readFileSync(rel(f), 'utf8') : null;
    if (raw) {
      let next = raw.includes(ORCHESTRATOR_START) ? upsertOrchestrator(raw, owner) : upsertPolicyPointer(raw);
      next = LANE_RE.test(next)
        ? next.replace(LANE_RE, block)
        : `${next.replace(/\s+$/, '')}\n\n${block}\n`;
      if (next === raw) entries.push({ file: f, action: 'skip', note: 'policy pointer and lane table up to date' });
      else entries.push({ file: f, action: 'replace', content: next, note: 'policy pointer + lane table (hand-written text kept)' });
    } else {
      entries.push({
        file: f, action: 'create',
        content: f === 'AGENTS.md' ? renderAgents(facts, { lanes: block, owner }) : renderClaude(facts, { lanes: block, owner }),
        note: 'missing; scanned from the repo (commands, layout, protocol)'
      });
    }
  }
  if (owner?.agent === 'agy' && !exists('GEMINI.md')) {
    add('GEMINI.md', renderGemini(facts, { owner }), 'orchestrator contract for agy');
  }

  // CONTEXT.md is the glossary. Seed it only when there is something to anchor to,
  // and never overwrite one that exists — the language is the part a scan cannot own.
  if (exists('CONTEXT.md')) entries.push({ file: 'CONTEXT.md', action: 'skip', note: 'glossary exists; left alone' });
  else if (facts.description.text) entries.push({ file: 'CONTEXT.md', action: 'create', content: renderContext(facts), note: `glossary seed from ${facts.description.source}` });
  else entries.push({ file: 'CONTEXT.md', action: 'skip', note: 'no README or description to seed a glossary; write it by hand' });

  // The ladder is derived, so it is replaced — but only when this project has its own
  // history. Writing another project's evidence into a fresh repo is worse than no page.
  try {
    const rows = collectRows(scan.projects);
    const own = rows.filter((r) => r.project === project);
    if (!own.length) {
      entries.push({ file: 'docs/agents/LADDER.md', action: 'skip', note: 'no dispatches here yet — the ladder appears after evidence' });
    } else {
      const ladder = buildLadder({ project, rows, scan, strategy, policy: loadRoutingPolicy() });
      const md = renderMarkdown(ladder);
      const current = exists('docs/agents/LADDER.md') ? fs.readFileSync(rel('docs/agents/LADDER.md'), 'utf8') : null;
      entries.push({
        file: 'docs/agents/LADDER.md',
        action: current === null ? 'create' : current === md ? 'skip' : 'replace',
        content: current === md ? null : md,
        note: current === md ? 'up to date' : `derived from ${own.length} here / ${rows.length} fleet log lines; re-run ladder --write`
      });
    }
  } catch (e) {
    entries.push({ file: 'docs/agents/LADDER.md', action: 'skip', note: 'ladder skipped: ' + String(e.message || e).slice(0, 80) });
  }
  return { project, dir, stack: p.stack, entries: docsOnly ? entries.filter((e) => DOCS_ONLY.has(e.file)) : entries };
}

export function bootstrapApply(plan) {
  const done = [];
  const stampValue = stamp();
  for (const e of plan.entries) {
    const f = path.join(plan.dir, e.file);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    if (e.action === 'create') { fs.writeFileSync(f, e.content); if (e.file === '.agent-setup.sh') fs.chmodSync(f, 0o755); }
    else if (e.action === 'append') { backupFile(f, stampValue); const raw = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; fs.writeFileSync(f, raw + e.append); }
    else if (e.action === 'update') { backupFile(f, stampValue); const raw = fs.readFileSync(f, 'utf8'); fs.writeFileSync(f, raw.replace(/<!-- agent2mind:lanes:start -->[\s\S]*?<!-- agent2mind:lanes:end -->/, e.content)); }
    else if (e.action === 'replace') { backupFile(f, stampValue); fs.writeFileSync(f, e.content); }
    else continue;
    done.push(e.file);
  }
  return { applied: true, written: done };
}

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { scanProject, renderClaude, renderAgents, renderContext, lintDocs } from '../src/context.mjs';
import { bootstrapPlan, bootstrapApply } from '../src/scaffold.mjs';
import { orchestratorBlock, upsertOrchestrator, ORCHESTRATOR_START, ORCHESTRATOR_END } from '../src/orchestrator.mjs';
import { policyPointer, upsertPolicyPointer, upsertPolicyDoc, renderPolicy, POLICY_BODY_START, PROJECT_SPECIFIC_START, PROJECT_SPECIFIC_END } from '../src/policy.mjs';

function fixture(files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-context-'));
  for (const [rel, body] of Object.entries(files)) {
    const full = path.join(dir, rel);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, body);
  }
  return dir;
}

const nodeFixture = (extra = {}) => fixture({
  'package.json': JSON.stringify({
    name: 'demo', description: 'Demo service that tracks widgets for the warehouse team.',
    packageManager: 'pnpm@9.1.0',
    scripts: { test: 'vitest run', lint: 'eslint .', build: 'tsc' }
  }),
  'pnpm-lock.yaml': 'lockfileVersion: 9\n',
  'src/index.ts': 'export const x = 1;\n',
  'src/lib/thing.ts': 'export const y = 2;\n',
  ...extra
});

test('scan reads the real commands, layout and description', () => {
  const dir = nodeFixture();
  const facts = scanProject(dir);
  assert.equal(facts.stack, 'node');
  assert.equal(facts.packageManager, 'pnpm');
  assert.equal(facts.description.source, 'package.json description');
  assert.match(facts.description.text, /tracks widgets/);
  assert.deepEqual(facts.commands.map((c) => c.id), ['install', 'test', 'lint', 'build']);
  assert.equal(facts.commands[1].cmd, 'pnpm test');
  assert.ok(facts.layout.some((l) => l.path === 'src/'));
  assert.ok(facts.entrypoints.includes('src/index.ts'));
  assert.equal(facts.docs.readme, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('renderClaude carries detected commands and points at the rest of the set', () => {
  const dir = nodeFixture();
  const facts = scanProject(dir);
  const md = renderClaude(facts, { lanes: '<!-- lanes -->', date: '2026-11-04' });
  assert.match(md, /^# CLAUDE\.md — /m);
  assert.match(md, /`pnpm test`/);
  assert.match(md, /`pnpm lint`/);
  assert.match(md, /AGENTS\.md/);
  assert.match(md, /CONTEXT\.md/);
  assert.match(md, /docs\/orchestration-policy\.md/);
  assert.match(md, /dispatcher-agnostic/);
  assert.match(md, /Delegate first/);
  assert.match(md, /## Plan first/);
  assert.match(md, /Do not dispatch a draft or obsolete revision/);
  assert.match(md, /<!-- lanes -->/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('renderAgents keeps the scope rule and does not invent a command', () => {
  const dir = fixture({ 'package.json': JSON.stringify({ name: 'demo', scripts: { test: 'jest' } }) });
  const facts = scanProject(dir);
  const md = renderAgents(facts, { date: '2026-11-04' });
  assert.match(md, /Work only inside the files named in your brief/);
  assert.match(md, /docs\/orchestration-policy\.md/);
  assert.match(md, /Delegate first/);
  assert.match(md, /Plan before dispatch/);
  assert.match(md, /`npm test`/);
  assert.doesNotMatch(md, /pnpm/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the policy pointer carries the delegation-first rule and is idempotent', () => {
  const pointer = policyPointer();
  assert.match(pointer, /Delegation-first/);
  assert.match(pointer, /exception-only/);
  const once = upsertPolicyPointer('# Project\n');
  assert.match(once, /Delegation-first/);
  assert.equal((once.match(/agent2mind:policy:start/g) || []).length, 1);
  assert.equal(upsertPolicyPointer(once), once);
});

test('renderContext seeds a glossary but never invents terms', () => {
  const dir = nodeFixture();
  const facts = scanProject(dir);
  const md = renderContext(facts, { date: '2026-11-04' });
  assert.match(md, /## Ubiquitous language/);
  assert.match(md, /no terms captured yet/);
  assert.doesNotMatch(md, /Laporan|Pengaduan/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a generated policy copy refreshes its managed body and preserves project-specific constraints', () => {
  const dir = nodeFixture();
  const facts = scanProject(dir);
  const first = renderPolicy(facts, { date: '2026-11-01' });
  assert.match(first, /## Project-specific constraints/);
  assert.ok(first.includes(POLICY_BODY_START));
  const custom = first.replace(
    new RegExp(`${PROJECT_SPECIFIC_START}[\\s\\S]*?${PROJECT_SPECIFIC_END}`),
    `${PROJECT_SPECIFIC_START}\nFlutter 3.47.0 is pinned; Rive probes require Windows.\n${PROJECT_SPECIFIC_END}`
  );
  const refreshed = upsertPolicyDoc(custom, facts, { date: '2026-11-14' });
  assert.equal(refreshed.managed, true);
  assert.equal(refreshed.changed, true);
  assert.match(refreshed.content, /Flutter 3\.47\.0 is pinned; Rive probes require Windows\./);
  assert.match(refreshed.content, /Plan-first preparation and dispatch/);
  assert.match(refreshed.content, /policy-body:start/);
  assert.doesNotMatch(refreshed.content, /2026-11-01/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a hand-written policy is never overwritten by the generator', () => {
  const dir = nodeFixture();
  const facts = scanProject(dir);
  const hand = '# Orchestration policy — demo\n\nHand-written rule.\n';
  const result = upsertPolicyDoc(hand, facts);
  assert.equal(result.managed, false);
  assert.equal(result.changed, false);
  assert.match(result.content, /Hand-written rule/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the seeded glossary is still empty to the lint', () => {
  const dir = nodeFixture();
  const facts = scanProject(dir);
  fs.writeFileSync(path.join(dir, 'CONTEXT.md'), renderContext(facts));
  const { findings } = lintDocs(facts);
  assert.ok(findings.some((f) => f.file === 'CONTEXT.md' && /no terms/.test(f.message)));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('python commands are only the ones the repo actually configures', () => {
  const plain = fixture({ 'pyproject.toml': '[project]\nname = "demo"\n', 'tests/test_a.py': 'def test_a(): pass\n' });
  const facts = scanProject(plain);
  assert.equal(facts.stack, 'python');
  assert.deepEqual(facts.commands.map((c) => c.id), ['install', 'test']);
  assert.equal(facts.commands[1].cmd, 'pytest');
  fs.rmSync(plain, { recursive: true, force: true });

  const withRuff = fixture({ 'pyproject.toml': '[project]\nname = "demo"\n[tool.ruff]\nline-length = 100\n', 'tests/test_a.py': '' });
  assert.ok(scanProject(withRuff).commands.some((c) => c.id === 'lint'));
  fs.rmSync(withRuff, { recursive: true, force: true });
});

test('lint flags broken paths and an empty glossary, and ignores slugs and globs', () => {
  const dir = nodeFixture({
    'CLAUDE.md': 'See `src/missing.ts`, `apps/*`, and `mindtalk69/demo`.\n',
    'CONTEXT.md': '# demo — context\n\n## Ubiquitous language\n\nNothing yet.\n',
    'tasks/ROUTING-LOG.md': '2026-10-30 | codex | core | a.ts | merged | clean\n'
  });
  const { findings } = lintDocs(scanProject(dir));
  const text = findings.map((f) => `${f.file}: ${f.message}`).join('\n');
  assert.match(text, /src\/missing\.ts/);
  assert.doesNotMatch(text, /apps\/\*/);
  assert.doesNotMatch(text, /mindtalk69\/demo/);
  assert.match(text, /glossary has no terms yet/);
  assert.match(text, /AGENTS\.md/);
  // LADDER is derived and optional until local evidence exists; its absence is
  // not a lint failure (bootstrap deliberately skips it on a fresh project).
  assert.doesNotMatch(text, /LADDER\.md/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('lint is clean when the docs match the repo', () => {
  const dir = nodeFixture({
    'CLAUDE.md': 'Commands: `pnpm test`. See `src/index.ts`.\n',
    'AGENTS.md': 'Worker protocol. History: `tasks/ROUTING-LOG.md`.\n',
    'CONTEXT.md': '# demo\n\n**Widget**: a stock item.\n_Avoid_: product\n',
    'tasks/ROUTING-LOG.md': '2026-10-30 | codex | core | a.ts | merged | clean\n',
    'docs/agents/LADDER.md': '# ladder\n',
    'docs/agents/fleet.json': '{"lanes":[]}\n',
    'docs/orchestration-policy.md': '# policy\n'
  });
  const ladder = path.join(dir, 'docs/agents/LADDER.md');
  const future = new Date(Date.now() + 5000);
  fs.utimesSync(ladder, future, future);
  const lint = lintDocs(scanProject(dir));
  assert.deepEqual(lint.findings, []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('bootstrap fills the missing documents from the scan and skips what exists', () => {  const dir = nodeFixture({ 'CLAUDE.md': '# CLAUDE.md — demo\n\nHand-written lead notes.\n' });
  const scan = { projects: [{ name: 'demo', dir, stack: 'node' }], agents: [] };
  const strategy = { agents: [], projects: {}, policy: { maxConcurrent: 3 } };
  const plan = bootstrapPlan({ project: 'demo', strategy, scan });
  const byFile = Object.fromEntries(plan.entries.map((e) => [e.file, e]));

  assert.equal(byFile['AGENTS.md'].action, 'create');
  assert.match(byFile['AGENTS.md'].content, /pnpm test/);
  assert.equal(byFile['CONTEXT.md'].action, 'create');
  assert.match(byFile['CONTEXT.md'].content, /tracks widgets/);
  assert.equal(byFile['CLAUDE.md'].action, 'replace', 'hand-written CLAUDE.md is rewritten only from the text just read, with a backup');
  assert.match(byFile['CLAUDE.md'].content, /Hand-written lead notes/);
  assert.match(byFile['CLAUDE.md'].content, /docs\/orchestration-policy\.md/);
  assert.equal(byFile['docs/orchestration-policy.md'].action, 'create');
  assert.match(byFile['docs/orchestration-policy.md'].content, /Where the lasting rules live/);

  bootstrapApply(plan);
  assert.match(fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8'), /Hand-written lead notes/);
  assert.ok(fs.existsSync(path.join(dir, 'AGENTS.md')));
  assert.ok(fs.existsSync(path.join(dir, 'CONTEXT.md')));

  const again = bootstrapPlan({ project: 'demo', strategy, scan });
  assert.equal(again.entries.find((e) => e.file === 'CONTEXT.md').action, 'skip');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('docs-only rescan refreshes documents but not setup or brief files', () => {
  const dir = nodeFixture();
  const scan = { projects: [{ name: 'demo', dir, stack: 'node' }], agents: [] };
  const strategy = { agents: [], projects: {}, policy: { maxConcurrent: 3 } };
  const plan = bootstrapPlan({ project: 'demo', strategy, scan, docsOnly: true });
  const files = plan.entries.map((e) => e.file);
  for (const f of ['AGENTS.md', 'CLAUDE.md', 'CONTEXT.md', 'tasks/ROUTING-LOG.md', 'docs/agents/fleet.json', 'docs/orchestration-policy.md']) {
    assert.ok(files.includes(f), `docs rescan should include ${f}`);
  }
  assert.ok(!files.includes('.agent-setup.sh'), 'docs rescan must not create the setup hook');
  assert.ok(!files.includes('tasks/TEMPLATE.md'), 'docs rescan must not create the brief template');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('docs-only rescan merges fleet.json and preserves lane caveats', () => {
  const fleet = {
    schema: 1, source: 'agent2mind', updated: '2020-01-01T00:00:00.000Z', reviewed: '2020-01-01',
    policy: { maxConcurrent: 3 },
    lanes: [{ agent: 'codex', caveats: ['keep this hand-written note'] }]
  };
  const dir = nodeFixture({ 'docs/agents/fleet.json': JSON.stringify(fleet, null, 2) + '\n' });
  const strategy = {
    agents: [{ id: 'codex', enabled: true, lane: 'core', model: 'new-model', modelFlag: '--model', baseFlags: '' }],
    projects: { demo: { apply: true, agents: ['codex'] } },
    policy: { maxConcurrent: 3 }
  };
  const scan = { projects: [{ name: 'demo', dir, stack: 'node' }], agents: [] };
  const plan = bootstrapPlan({ project: 'demo', strategy, scan, docsOnly: true });
  const entry = plan.entries.find((e) => e.file === 'docs/agents/fleet.json');
  assert.equal(entry.action, 'replace');
  assert.match(entry.content, /new-model/);
  assert.match(entry.content, /keep this hand-written note/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the context facts expose the log key the docs modal reads', () => {
  const dir = fixture({
    'package.json': JSON.stringify({ name: 'demo', scripts: { test: 'node --test' } }),
    'tasks/ROUTING-LOG.md': '# Routing log\n'
  });
  const facts = scanProject(dir);
  assert.equal(facts.docs.log, true);
  assert.equal(facts.docs.ladder, false);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('scanProject includes untracked, non-ignored files in a git repo', () => {
  const dir = fixture({
    'package.json': JSON.stringify({ name: 'demo', scripts: { test: 'node --test' } }),
    'tracked.js': 'export const a = 1;\n'
  });
  execFileSync('git', ['init', '-q'], { cwd: dir });
  execFileSync('git', ['add', 'package.json', 'tracked.js'], { cwd: dir });
  fs.writeFileSync(path.join(dir, 'untracked.js'), 'export const b = 2;\n');

  const facts = scanProject(dir);
  assert.equal(facts.files, 3);
  assert.ok(facts.languages.some((l) => l.name === 'JavaScript' && l.count === 2));
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a string package.json bin is one entrypoint, not its characters', () => {
  const dir = fixture({
    'package.json': JSON.stringify({ name: 'demo', bin: 'cli.js' }),
    'cli.js': '#!/usr/bin/env node\n'
  });
  assert.deepEqual(scanProject(dir).entrypoints, ['cli.js']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('renderClaude carries the LLM Wiki key map and log pattern', () => {
  const dir = nodeFixture();
  const md = renderClaude(scanProject(dir), { lanes: '', date: '2026-11-04' });
  assert.match(md, /Knowledge base keys \(LLM Wiki\)/);
  assert.match(md, /`schema`.*`CLAUDE\.md`/);
  assert.match(md, /`index`.*`docs\/agents\/LADDER\.md`/);
  assert.match(md, /## \[YYYY-MM-DD\] <ingest\|query\|lint> \| <title>/);
  assert.match(md, /gist\.github\.com\/karpathy\/442a6bf555914893e9891c11519de94f/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('bootstrap appends a lane block with a 600 backup', () => {
  const dir = nodeFixture({ 'AGENTS.md': '# Hand-written worker notes\n' });
  const scan = { projects: [{ name: 'demo', dir, stack: 'node' }], agents: [] };
  const strategy = {
    agents: [{ id: 'codex', enabled: true, lane: 'core', model: 'gpt-x', modelFlag: '--model', baseFlags: '' }],
    projects: { demo: { agents: ['codex'] } },
    policy: { maxConcurrent: 3 }
  };
  const plan = bootstrapPlan({ project: 'demo', strategy, scan });
  bootstrapApply(plan);

  const backups = fs.readdirSync(dir).filter((f) => f.startsWith('AGENTS.md.agent2mind.bak.'));
  assert.equal(backups.length, 1);
  assert.equal(fs.statSync(path.join(dir, backups[0])).mode & 0o777, 0o600);
  const agents = fs.readFileSync(path.join(dir, 'AGENTS.md'), 'utf8');
  assert.match(agents, /Hand-written worker notes/);
  assert.match(agents, /\| `codex` \|/);
  const lint = lintDocs(scanProject(dir));
  assert.ok(!lint.findings.some((f) => /LADDER\.md/.test(f.message)), 'a missing optional ladder must not be a lint finding');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('lint reports findings honestly instead of a permanent ok flag', () => {
  const dir = nodeFixture({ 'CLAUDE.md': 'See `src/missing.ts`.\n' });
  const lint = lintDocs(scanProject(dir));
  assert.equal(lint.ok, false);
  assert.ok(lint.findings.length > 0);
  fs.rmSync(dir, { recursive: true, force: true });
});

function assertLaneRules(md) {
  assert.match(md, /`capabilities`.*array/);
  assert.match(md, /`generalist: true`/);
  assert.match(md, /undeclared non-generalist lane is ineligible for typed tasks/);
  assert.match(md, /`policy\.coordinators`.*default.*\['claude', 'hermes', 'jev'\]/);
  assert.match(md, /removes `claude` from `policy\.coordinators` may assign `claude` a worker lane/);
  assert.match(md, /`hermes` and `jev` are never eligible workers/);
  assert.match(md, /pinned `model`.*live agent model and `verifiedAt`/);
  assert.match(md, /`Apply`.*marks affected lanes stale/);
  assert.match(md, /node src\/cli\.mjs lane <project> --lane <name> \[--agent <id>\] --reverify/);
  assert.match(md, /blocking high-impact assignments while allowing routine work with an advisory/);
}

function managedBlock(md) {
  const start = md.indexOf(ORCHESTRATOR_START);
  const end = md.indexOf(ORCHESTRATOR_END, start);
  assert.ok(start >= 0 && end > start, 'orchestrator markers must exist');
  assert.equal(md.split(ORCHESTRATOR_START).length, 2, 'exactly one managed block');
  return md.slice(start, end + ORCHESTRATOR_END.length);
}

test('both schema generators produce the lane resolution rules', () => {
  const dir = nodeFixture();
  try {
    const facts = scanProject(dir);
    for (const render of [renderAgents, renderClaude]) {
      const md = render(facts);
      assertLaneRules(md);
      assert.equal(managedBlock(md), orchestratorBlock());
      assert.match(md, /Lane resolution.*orchestrator contract/);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('refresh replaces an old contract and preserves project notes in both documents', () => {
  const dir = nodeFixture({
    'AGENTS.md': `# Worker notes\n\n${ORCHESTRATOR_START}\nObsolete rules\n${ORCHESTRATOR_END}\n\nKeep worker constraints.\n`,
    'CLAUDE.md': `# Lead notes\n\n${ORCHESTRATOR_START}\nObsolete rules\n${ORCHESTRATOR_END}\n\nKeep lead constraints.\n`
  });
  try {
    const scan = { projects: [{ name: 'demo', dir, stack: 'node' }], agents: [] };
    const strategy = { agents: [], projects: {}, policy: { maxConcurrent: 3 } };
    bootstrapApply(bootstrapPlan({ project: 'demo', strategy, scan, docsOnly: true }));
    for (const file of ['AGENTS.md', 'CLAUDE.md']) {
      const md = fs.readFileSync(path.join(dir, file), 'utf8');
      assertLaneRules(md);
      assert.equal(managedBlock(md), orchestratorBlock());
      assert.match(md, /Keep (worker|lead) constraints/);
      assert.doesNotMatch(md, /Obsolete rules/);
      assert.equal(upsertOrchestrator(md), md, 'refresh must be idempotent');
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('root AGENTS.md and CLAUDE.md carry the exact generated orchestrator block', () => {
  assertLaneRules(orchestratorBlock());
  for (const file of ['AGENTS.md', 'CLAUDE.md']) {
    const md = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.equal(managedBlock(md), orchestratorBlock(), `${file} must be regenerated`);
  }
});

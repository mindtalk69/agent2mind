import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

// paths.mjs reads HOME/STATE at import time, so set them before importing the app.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'agent2mind-test-'));
const HOME = path.join(TMP, 'home');
const STATE = path.join(HOME, '.config', 'agent2mind');
fs.mkdirSync(STATE, { recursive: true });
process.env.AGENT2MIND_AGENT_HOME = HOME;
process.env.AGENT2MIND_STATE = STATE;

const { ORCHESTRATOR_START } = await import('../src/orchestrator.mjs');
const { DATA_FILE } = await import('../src/paths.mjs');
const S = await import('../src/strategy.mjs');
const { which, probeBin } = await import('../src/scan.mjs');
const { trimClaudePolicy } = await import('../src/tooling.mjs');

const ENV_FILE = path.join(STATE, 'env.sh');
const KEY = 'sk-test-0123456789abcdef';

after(() => fs.rmSync(TMP, { recursive: true, force: true }));

test('compose qualifies a bare Pi model with the configured provider', () => {
  const agent = { id: 'pi', modelFlag: '--model', model: 'grok-4.7' };
  const piSettings = { provider: 'azure', model: 'grok-4.7' };
  assert.equal(S.compose(agent, { piSettings }), '--model azure/grok-4.7');
});

test('compose preserves a Pi model that already contains a slash', () => {
  const agent = { id: 'pi', modelFlag: '--model', model: 'azure/grok-4.7' };
  const piSettings = { provider: 'azure', model: 'grok-4.7' };
  assert.equal(S.compose(agent, { piSettings }), '--model azure/grok-4.7');
});

test('compose keeps a bare Pi model when settings are absent', () => {
  const agent = { id: 'pi', modelFlag: '--model', model: 'grok-4.7' };
  assert.equal(S.compose(agent), '--model grok-4.7');
});

test('env.sh uses the Pi provider from settings in its default flags', (t) => {
  const settings = path.join(HOME, '.pi', 'agent', 'settings.json');
  fs.mkdirSync(path.dirname(settings), { recursive: true });
  t.after(() => fs.rmSync(settings, { force: true }));
  fs.writeFileSync(settings, JSON.stringify({ defaultProvider: 'azure', defaultModel: 'grok-4.7' }));
  const agent = { id: 'pi', enabled: true, modelFlag: '--model', model: 'grok-4.7' };
  assert.ok(S.envFileContent({ agents: [agent] }).split('\n').includes('export PI_FLAGS="${PI_FLAGS---model azure/grok-4.7}"'));
});

test('trimClaudePolicy replaces the appended full policy with a pointer', () => {
  const dir = path.join(TMP, 'trim');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# CLAUDE\n\nNotes.\n\n## Code Exploration Policy\n\njCodeMunch-MCP indexes this repository.\nMore text.\n');
  const res = trimClaudePolicy(dir);
  assert.ok(res);
  const out = fs.readFileSync(path.join(dir, 'CLAUDE.md'), 'utf8');
  assert.match(out, /only this\s+pointer/);
  assert.doesNotMatch(out, /More text/);
  assert.equal(trimClaudePolicy(dir), null);
  assert.equal(fs.statSync(res.backup).mode & 0o777, 0o600);
});

test('redacts API keys and private keys, but not references or flags', () => {
  assert.equal(S.redactSecrets(`export DEEPSEEK_API_KEY=${KEY}`).includes(KEY), false);
  assert.match(S.redactSecrets(`export DEEPSEEK_API_KEY=${KEY}`), /sk-…cdef/);
  assert.match(S.redactSecrets('{"token":"abcdefghijklmnop"}'), /…mnop/);
  assert.match(S.redactSecrets('PASSWORD=hunter2hunter2'), /…ter2/);
  assert.match(S.redactSecrets(`-----BEGIN RSA PRIVATE KEY-----\nMIIE${KEY}\n-----END RSA PRIVATE KEY-----`), /redacted/);

  const reference = 'export OPENROUTER_API_KEY="$(cat "$HOME/.config/agent2mind/openrouter.key" 2>/dev/null)"';
  assert.equal(S.redactSecrets(reference), reference);
  const flags = 'export MUSE_FLAGS="--disable-approval --trust-workspace --model Muse"';
  assert.equal(S.redactSecrets(flags), flags);
});

test('redactPlan masks the copy without touching the raw plan', () => {
  const plan = { changes: [{ before: `K=${KEY}`, after: `K=${KEY}` }] };
  const safe = S.redactPlan(plan);
  assert.equal(plan.changes[0].before.includes(KEY), true);
  assert.equal(safe.changes[0].before.includes(KEY), false);
  assert.equal(safe.changes[0].after.includes(KEY), false);
});

test('strategy validation rejects whitespace in a model id and newlines in flags', () => {
  assert.deepEqual(S.validateStrategy({ agents: [{ id: 'muse', model: 'Muse', baseFlags: '--disable-sandbox' }] }), []);
  assert.deepEqual(S.validateStrategy({ agents: [{ id: 'muse', model: 'muse-wonder-1.0', baseFlags: '--disable-sandbox' }] }), []);
  assert.match(S.validateStrategy({ agents: [{ id: 'muse', model: 'Muse Wonder' }] }).join(' '), /one token/);
  assert.match(S.validateStrategy({ agents: [{ id: 'muse', baseFlags: 'a\nb' }] }).join(' '), /single line/);
  assert.deepEqual(S.validateStrategy({ agents: [], policy: { maxConcurrent: null } }), []);
  assert.deepEqual(S.validateStrategy({ agents: [], policy: { maxConcurrent: 6 } }), []);
  assert.match(S.validateStrategy({ agents: [], policy: { maxConcurrent: 'lots' } }).join(' '), /maxConcurrent/);
  assert.throws(
    () => S.saveStrategy({ agents: [{ id: 'muse', model: 'Muse Wonder' }], projects: {}, policy: {} }),
    /invalid strategy/
  );
});

test('strategy validation accepts flag options and rejects a model id as modelFlag', () => {
  const validate = (modelFlag) => S.validateStrategy({ agents: [{ id: 'aider', model: 'azure/gpt-5.5', modelFlag }] });
  for (const flag of ['--model', '-m', '']) assert.deepEqual(validate(flag), []);
  assert.match(validate('gpt-5.5').join(' '), /aider: modelFlag must start with -/);
});

test('compose replaces an existing model option in baseFlags', () => {
  const agent = { id: 'aider', modelFlag: '--model', model: 'azure/gpt-5.5' };
  for (const flag of ['--model', '-m']) {
    assert.equal(S.compose({ ...agent, baseFlags: `--no-stream ${flag} 'old/model'` }),
      '--no-stream --model azure/gpt-5.5');
  }
});

test('plan ignores timestamp-only env.sh drift, but catches a real edit', () => {
  fs.writeFileSync(ENV_FILE, '# generated by agent2mind — edit in the dashboard, not by hand\n# 2020-01-01T00:00:00.000Z\n');
  const strategy = { agents: [], projects: {}, policy: { maxConcurrent: 3 }, updated: '2020-02-02T00:00:00.000Z' };
  const scan = { agents: [], projects: [] };
  assert.deepEqual(S.buildPlan(strategy, scan, {}).changes, []);

  fs.appendFileSync(ENV_FILE, 'export FOO="bar"\n');
  const kinds = S.buildPlan(strategy, scan, {}).changes.map((c) => c.kind);
  assert.deepEqual(kinds, ['env.sh']);
});

test('plan ignores fleet.json timestamp drift, but catches a real edit', () => {
  // reset the env fixture so this test only sees the fleet diff
  fs.writeFileSync(ENV_FILE, '# generated by agent2mind — edit in the dashboard, not by hand\n# 2020-01-01T00:00:00.000Z\n');
  const dir = path.join(HOME, 'projects', 'p');
  fs.mkdirSync(path.join(dir, 'docs', 'agents'), { recursive: true });
  const file = path.join(dir, 'docs', 'agents', 'fleet.json');
  const fleet = {
    schema: 1, source: 'agent2mind', updated: '2019-01-01T00:00:00.000Z',
    reviewed: new Date().toISOString().slice(0, 10),
    policy: { maxConcurrent: 0, recovery: { maxAttempts: 2, unknown: 'reassign' }, maxConcurrentCeiling: 3 }, lanes: []
  };
  fs.writeFileSync(file, JSON.stringify(fleet, null, 2) + '\n');

  const strategy = { agents: [], projects: { p: { apply: true, agents: [] } }, policy: { maxConcurrent: 3 }, updated: '2020-02-02T00:00:00.000Z' };
  const scan = { agents: [], projects: [{ name: 'p', dir }] };
  assert.deepEqual(S.buildPlan(strategy, scan, {}).changes, []);

  fs.writeFileSync(file, JSON.stringify({ ...fleet, policy: { maxConcurrent: 99 } }, null, 2) + '\n');
  const kinds = S.buildPlan(strategy, scan, {}).changes.map((c) => c.kind);
  assert.deepEqual(kinds, ['fleet.json']);
});

test('apply keeps a 600 backup and writes the new content', () => {
  const target = path.join(TMP, 'dotfile');
  fs.writeFileSync(target, 'old\n');
  const res = S.applyPlan({ changes: [{ file: target, before: 'old\n', after: 'new\n' }] }, { confirm: true });
  assert.equal(fs.readFileSync(target, 'utf8'), 'new\n');
  const backup = res.written[0].backup;
  assert.ok(backup);
  assert.equal(fs.readFileSync(backup, 'utf8'), 'old\n');
  assert.equal(fs.statSync(backup).mode & 0o777, 0o600);
});

test('Apply selects, preserves, and clears a project owner and its lane opt-in', (t) => {
  const dir = fs.mkdtempSync(path.join(TMP, 'owner-apply-'));
  const roles = path.join(dir, 'roles.json');
  const previousRoles = process.env.AGENT2MIND_ROLES;
  process.env.AGENT2MIND_ROLES = roles;
  t.after(() => {
    if (previousRoles === undefined) delete process.env.AGENT2MIND_ROLES;
    else process.env.AGENT2MIND_ROLES = previousRoles;
  });
  const profile = { agent: 'claude', provider: 'anthropic', model: 'opus', reasoningEffort: 'high', fallback: ['sonnet'] };
  const saveProfile = () => fs.writeFileSync(roles, JSON.stringify({ orchestratorProfiles: { lead: profile } }));
  saveProfile();

  const readFile = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...args) => file === DATA_FILE ? '{}' : readFile(file, ...args));

  const cfg = { apply: true, agents: [] };
  const strategy = { agents: [], projects: { demo: cfg }, policy: {} };
  const scan = { agents: [], projects: [{ name: 'demo', dir }] };
  const fleetFile = path.join(dir, 'docs', 'agents', 'fleet.json');
  const settings = path.join(dir, '.claude', 'settings.json');
  const apply = () => {
    const res = S.applyPlan(S.buildPlan(strategy, scan, {}), { confirm: true });
    assert.equal(res.applied, true, JSON.stringify(res.errors || res.refused));
    return res;
  };
  const policy = () => JSON.parse(fs.readFileSync(fleetFile, 'utf8')).policy;

  cfg.policy = { orchestrator: 'lead', allowOwnerLane: true };
  const selected = apply();
  assert.equal(selected.projectOwners[0].ok, true);
  assert.equal(policy().orchestrator, 'lead');
  assert.equal(policy().allowOwnerLane, true);
  assert.deepEqual(JSON.parse(fs.readFileSync(settings, 'utf8')), {
    model: 'opus', effortLevel: 'high', fallbackModel: ['sonnet']
  });
  assert.deepEqual(S.buildPlan(strategy, scan, {}).changes, []);

  delete cfg.policy;
  const fleetBefore = fs.readFileSync(fleetFile, 'utf8');
  profile.model = 'claude-opus-4-6';
  saveProfile();
  assert.deepEqual(S.buildPlan(strategy, scan, {}).changes.map((c) => c.kind), ['project owner']);
  apply();
  assert.equal(fs.readFileSync(fleetFile, 'utf8'), fleetBefore);
  assert.equal(JSON.parse(fs.readFileSync(settings, 'utf8')).model, profile.model);
  assert.deepEqual(S.buildPlan(strategy, scan, {}).changes, []);

  // Hand edits leave no profile-owned values to remove when this owner is cleared.
  const handEdited = '{"model":"sonnet","effortLevel":"low","fallbackModel":["haiku"]}\n';
  fs.writeFileSync(settings, handEdited);
  cfg.policy = { orchestrator: null, allowOwnerLane: false };
  const cleared = apply();
  assert.equal(cleared.projectOwners, undefined);
  assert.equal(Object.hasOwn(policy(), 'orchestrator'), false);
  assert.equal(Object.hasOwn(policy(), 'allowOwnerLane'), false);
  const backup = cleared.written.find((w) => w.file === fleetFile).backup;
  assert.equal(fs.readFileSync(backup, 'utf8'), fleetBefore);
  assert.equal(fs.statSync(backup).mode & 0o777, 0o600);

  const fleetAfterClear = fs.readFileSync(fleetFile, 'utf8');
  const settingsAfterClear = fs.readFileSync(settings, 'utf8');
  assert.equal(settingsAfterClear, handEdited);
  apply();
  assert.equal(fs.readFileSync(fleetFile, 'utf8'), fleetAfterClear);
  assert.equal(fs.readFileSync(settings, 'utf8'), settingsAfterClear);

  cfg.policy = { orchestrator: 'missing' };
  const unresolved = S.applyPlan(S.buildPlan(strategy, scan, {}), { confirm: true });
  assert.equal(unresolved.applied, false);
  assert.match(unresolved.projectOwners[0].error, /unknown orchestrator profile "missing"/);
  assert.equal(fs.readFileSync(settings, 'utf8'), settingsAfterClear);
});

test('Apply clears matching Claude owner settings and backs up the previous bytes', (t) => {
  const dir = fs.mkdtempSync(path.join(TMP, 'owner-clear-'));
  const roles = path.join(dir, 'roles.json');
  const previousRoles = process.env.AGENT2MIND_ROLES;
  process.env.AGENT2MIND_ROLES = roles;
  t.after(() => {
    if (previousRoles === undefined) delete process.env.AGENT2MIND_ROLES;
    else process.env.AGENT2MIND_ROLES = previousRoles;
  });
  fs.writeFileSync(roles, JSON.stringify({ orchestratorProfiles: {
    'claude-x': { agent: 'claude', provider: 'anthropic', model: 'opus', reasoningEffort: 'high',
      fallback: [{ provider: 'anthropic', model: 'sonnet' }] },
    'codex-x': { agent: 'codex', model: 'opus', reasoningEffort: 'high', fallback: ['sonnet'] }
  } }));
  const readFile = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...args) => file === DATA_FILE ? '{}' : readFile(file, ...args));

  const cfg = { apply: true, agents: [], policy: { orchestrator: 'claude-x' } };
  const strategy = { agents: [], projects: { demo: cfg }, policy: {} };
  const scan = { agents: [], projects: [{ name: 'demo', dir }] };
  const fleetFile = path.join(dir, 'docs', 'agents', 'fleet.json');
  const settingsDir = path.join(dir, '.claude');
  const settings = path.join(settingsDir, 'settings.json');
  const plan = () => S.buildPlan(strategy, scan, {});
  const apply = (preview = plan()) => S.applyPlan(preview, { confirm: true });

  assert.equal(apply().applied, true);
  const before = fs.readFileSync(settings, 'utf8');
  cfg.policy.orchestrator = null;
  const preview = plan();
  const clear = preview.changes.find((c) => c.kind === 'project owner clear');
  assert.equal(clear?.oldProfile, 'claude-x');
  assert.equal(clear.projectDir, dir);
  const fleetBefore = fs.readFileSync(fleetFile, 'utf8');
  fs.writeFileSync(fleetFile, fleetBefore + '\n');
  assert.equal(apply(preview).applied, false);
  assert.equal(fs.readFileSync(settings, 'utf8'), before);

  const retryFleet = fs.readFileSync(fleetFile, 'utf8');
  const copyFile = fs.copyFileSync;
  const copy = t.mock.method(fs, 'copyFileSync', (file, ...args) => {
    if (file === settings) throw new Error('settings backup failed');
    return copyFile(file, ...args);
  });
  const failed = apply();
  copy.mock.restore();
  assert.equal(failed.applied, false);
  assert.equal(failed.projectOwners[0].error, 'settings backup failed');
  assert.equal(fs.readFileSync(fleetFile, 'utf8'), retryFleet);
  assert.equal(fs.readFileSync(settings, 'utf8'), before);

  const cleared = apply();
  assert.equal(cleared.applied, true);
  assert.equal(cleared.projectOwners[0].cleared, true);
  assert.deepEqual(cleared.projectOwners[0].removed, ['model', 'effortLevel', 'fallbackModel']);
  assert.deepEqual(JSON.parse(fs.readFileSync(settings, 'utf8')), {});
  const backup = fs.readdirSync(settingsDir).find((name) => name.startsWith('settings.json.agent2mind.bak.'));
  assert.ok(backup);
  assert.equal(fs.readFileSync(path.join(settingsDir, backup), 'utf8'), before);
  assert.equal(fs.statSync(path.join(settingsDir, backup)).mode & 0o777, 0o600);
  assert.deepEqual(plan().changes, []);

  cfg.policy.orchestrator = 'claude-x';
  assert.equal(apply().applied, true);
  fs.unlinkSync(settings);
  cfg.policy.orchestrator = null;
  assert.deepEqual(plan().changes.map((c) => c.kind), ['fleet.json']);
  assert.equal(apply().applied, true);
  assert.equal(fs.existsSync(settings), false);

  const codexDir = path.join(dir, 'codex-project');
  scan.projects[0].dir = codexDir;
  const codexSettings = path.join(codexDir, '.claude', 'settings.json');
  fs.mkdirSync(path.dirname(codexSettings), { recursive: true });
  fs.writeFileSync(codexSettings, before);
  cfg.policy.orchestrator = 'codex-x';
  assert.equal(apply().applied, true);
  cfg.policy.orchestrator = null;
  assert.deepEqual(plan().changes.map((c) => c.kind), ['fleet.json']);
  assert.equal(apply().applied, true);
  assert.equal(fs.readFileSync(codexSettings, 'utf8'), before);
  assert.deepEqual(fs.readdirSync(path.dirname(codexSettings)), ['settings.json']);
});

test('an unchanged fleet with a launch-flag owner needs no reconciliation', (t) => {
  const dir = fs.mkdtempSync(path.join(TMP, 'owner-launch-flag-'));
  const roles = path.join(dir, 'roles.json');
  const previousRoles = process.env.AGENT2MIND_ROLES;
  process.env.AGENT2MIND_ROLES = roles;
  t.after(() => {
    if (previousRoles === undefined) delete process.env.AGENT2MIND_ROLES;
    else process.env.AGENT2MIND_ROLES = previousRoles;
  });
  const readFile = fs.readFileSync;
  t.mock.method(fs, 'readFileSync', (file, ...args) => file === DATA_FILE ? '{}' : readFile(file, ...args));

  const strategy = { agents: [], projects: { demo: { apply: true, agents: [], policy: { orchestrator: 'lead' } } }, policy: {} };
  const scan = { agents: [], projects: [{ name: 'demo', dir }] };
  for (const agent of ['codex', 'agy']) {
    fs.writeFileSync(roles, JSON.stringify({ orchestratorProfiles: { lead: { agent, model: 'fixture-model' } } }));
    const result = S.applyPlan(S.buildPlan(strategy, scan, {}), { confirm: true });
    assert.equal(result.applied, true, JSON.stringify(result.errors || result.refused));
    assert.deepEqual(S.buildPlan(strategy, scan, {}).changes, [], agent);
  }
});

test('plan refreshes a generated CLAUDE.md lane table and Apply backs it up', () => {
  fs.writeFileSync(ENV_FILE, '# generated by agent2mind — edit in the dashboard, not by hand\n# 2020-01-01T00:00:00.000Z\n');
  const dir = path.join(HOME, 'projects', 'doc-sync');
  fs.mkdirSync(dir, { recursive: true });
  const claude = path.join(dir, 'CLAUDE.md');
  const old = {
    agents: [{ id: 'codex', enabled: true, lane: 'core', model: 'old-model', modelFlag: '--model', baseFlags: '' }],
    policy: { maxConcurrent: 3 }
  };
  fs.writeFileSync(claude, '# CLAUDE.md — doc-sync\n\n' + S.laneBlock(old) + '\n');

  const strategy = {
    agents: [{ id: 'codex', enabled: true, lane: 'core', model: 'new-model', modelFlag: '--model', baseFlags: '' }],
    projects: { 'doc-sync': { apply: true, agents: ['codex'] } },
    policy: { maxConcurrent: 3 }
  };
  const scan = { agents: [], projects: [{ name: 'doc-sync', dir }] };
  const plan = S.buildPlan(strategy, scan, {});
  const change = plan.changes.find((c) => c.file === claude);
  assert.ok(change, 'expected a CLAUDE.md lane-table change');
  assert.match(change.after, /new-model/);

  S.applyPlan(plan, { confirm: true });
  assert.match(fs.readFileSync(claude, 'utf8'), /new-model/);
  const backup = fs.readdirSync(dir).find((f) => f.startsWith('CLAUDE.md.agent2mind.bak.'));
  assert.ok(backup, 'expected a CLAUDE.md backup');
  assert.equal(fs.statSync(path.join(dir, backup)).mode & 0o777, 0o600);
});

test('which refuses paths and accepts bare command names', () => {
  assert.ok(which('sh'));
  assert.equal(which('../../../../bin/sh'), null);
  assert.equal(which('/bin/sh'), null);
  assert.equal(which(''), null);
  assert.equal(probeBin('../../../../bin/sh').found, false);
});

test('hyphenated agent ids become valid shell env names', () => {
  const file = S.envFileContent({
    agents: [{
      id: 'minimax-code', enabled: true, model: 'minimax/MiniMax-M3.1-Flash',
      modelFlag: '--model', baseFlags: '', extraFlags: ''
    }],
    policy: { maxConcurrent: 3 }
  });
  assert.match(file, /export MINIMAX_CODE_FLAGS="\$\{MINIMAX_CODE_FLAGS---model minimax\/MiniMax-M3\.1-Flash\}"/);
  assert.doesNotMatch(file, /MINIMAX-CODE_FLAGS/);
  const check = path.join(TMP, 'env-syntax-check.sh');
  fs.writeFileSync(check, file);
  execFileSync('bash', ['-n', check]);
});

test('buildPlan inserts the orchestrator contract into project CLAUDE.md and AGENTS.md', () => {
  const dir = fs.mkdtempSync(path.join(TMP, 'orchestrator-'));
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# CLAUDE\n\nlead notes\n');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# AGENTS\n\nworker notes\n');
  const strategy = {
    agents: [], projects: { orch: { apply: true, agents: [] } },
    policy: { maxConcurrent: 3, onlyCoordinatorDispatches: true, exclude: ['claude'] }
  };
  const scan = { agents: [], projects: [{ name: 'orch', dir }] };
  const plan = S.buildPlan(strategy, scan, {});
  const docChanges = plan.changes.filter((c) => c.file.endsWith('CLAUDE.md') || c.file.endsWith('AGENTS.md'));
  assert.equal(docChanges.length, 2);
  for (const c of docChanges) assert.ok(c.after.includes(ORCHESTRATOR_START));
  S.applyPlan(plan, { confirm: true });
  for (const name of ['CLAUDE.md', 'AGENTS.md']) {
    assert.ok(fs.readFileSync(path.join(dir, name), 'utf8').includes(ORCHESTRATOR_START));
  }
  fs.rmSync(dir, { recursive: true, force: true });
});

test('buildPlan appends the lane table to a project doc that has none, once', () => {
  // Regression: a new project (bais-malware) had the orchestrator block but no
  // lanes markers, so Apply never wrote the strategy's lane table into it.
  const dir = fs.mkdtempSync(path.join(TMP, 'lanes-missing-'));
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# CLAUDE\n\nlead notes\n');
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# AGENTS\n\nworker notes\n');
  const strategy = {
    agents: [{ id: 'codex', enabled: true, lane: 'core', model: 'fresh-model', modelFlag: '--model', baseFlags: '' }],
    projects: { fresh: { apply: true, agents: ['codex'] } },
    policy: { maxConcurrent: 3 }
  };
  const scan = { agents: [], projects: [{ name: 'fresh', dir }] };
  S.applyPlan(S.buildPlan(strategy, scan, {}), { confirm: true });
  for (const name of ['CLAUDE.md', 'AGENTS.md']) {
    const text = fs.readFileSync(path.join(dir, name), 'utf8');
    assert.equal(text.match(/agent2mind:lanes:start/g).length, 1);
    assert.match(text, /fresh-model/);
    assert.ok(text.indexOf(ORCHESTRATOR_START) < text.indexOf('agent2mind:lanes:start'));
  }
  const again = S.buildPlan(strategy, scan, {}).changes.filter((c) => c.file.startsWith(dir) && c.file.endsWith('.md'));
  assert.deepEqual(again, []);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('project lane table uses the per-project model pin, like fleet.json', () => {
  // Regression: bais-malware pinned qwen to qwen4-max; fleet.json said qwen4-max but
  // the CLAUDE.md/AGENTS.md table still showed the global qwen3.8-flash.
  const dir = fs.mkdtempSync(path.join(TMP, 'lanes-pin-'));
  fs.writeFileSync(path.join(dir, 'CLAUDE.md'), '# CLAUDE\n');
  const strategy = {
    agents: [{ id: 'qwen', enabled: true, lane: 'core', model: 'global-model', modelFlag: '--model', baseFlags: '' }],
    projects: { pin: { apply: true, agents: ['qwen'], lanes: { qwen: { model: 'pinned-model' } } } },
    policy: { maxConcurrent: 3 }
  };
  const scan = { agents: [], projects: [{ name: 'pin', dir }] };
  const plan = S.buildPlan(strategy, scan, {});
  const doc = plan.changes.find((c) => c.file === path.join(dir, 'CLAUDE.md'));
  const fleet = plan.changes.find((c) => c.kind === 'fleet.json' && c.file.startsWith(dir));
  assert.match(doc.after, /\| `qwen` \| pinned-model \| core \| `--model pinned-model` \|/);
  assert.doesNotMatch(doc.after, /global-model/);
  assert.equal(JSON.parse(fleet.after).lanes[0].model, 'pinned-model');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('fleet.json carries the recovery policy: global default, per-project override', () => {
  const strategy = {
    agents: [{ id: 'qwen', enabled: true, lane: 'core', model: 'm', modelFlag: '--model', baseFlags: '' }],
    projects: { a: { apply: true, agents: ['qwen'] }, b: { apply: true, agents: ['qwen'], policy: { recovery: { maxAttempts: 0 } } } },
    policy: { maxConcurrent: 3 }
  };
  const scan = { agents: [], projects: [] };
  assert.deepEqual(S.fleetJson(strategy, 'a', scan).policy.recovery, { maxAttempts: 2, unknown: 'reassign' });
  assert.deepEqual(S.fleetJson(strategy, 'b', scan).policy.recovery, { maxAttempts: 0, unknown: 'reassign' });
  strategy.policy.recovery = { maxAttempts: 1, unknown: 'orchestrator' };
  assert.deepEqual(S.fleetJson(strategy, 'a', scan).policy.recovery, { maxAttempts: 1, unknown: 'orchestrator' });
});

test('dsh never receives a --model flag', () => {
  const file = S.envFileContent({
    agents: [{
      id: 'dsh', enabled: true, model: 'deepseek-flash', modelFlag: '',
      baseFlags: '--profile headless', extraFlags: ''
    }],
    policy: { maxConcurrent: 3 }
  });
  assert.match(file, /export DSH_FLAGS="\$\{DSH_FLAGS---profile headless\}"/);
  assert.doesNotMatch(file, /--model/);
  const check = path.join(TMP, 'dsh-env-syntax-check.sh');
  fs.writeFileSync(check, file);
  execFileSync('bash', ['-n', check]);
});

test('fleet lanes separate machine support from project history', () => {
  const s = {
    updated: '2026-01-01T00:00:00.000Z',
    policy: { maxConcurrent: 3 },
    agents: [{ id: 'codex', enabled: true, lane: 'core implementation', model: 'gpt-5' }],
    projects: { demo: { apply: true, agents: ['codex'] } }
  };
  const scan = {
    agents: [{ id: 'codex', lane: 'core implementation', ready: true, dispatchable: true }],
    projects: [{ name: 'demo', agentsUsed: [] }]
  };
  const fj = S.fleetJson(s, 'demo', scan);
  assert.equal(fj.runtime.defaultLane, 'core implementation');
  const lane = fj.lanes[0];
  assert.equal(lane.dispatchable, true);
  assert.equal(lane.usedHere, false);
  assert.equal('dispatches' in lane, false);

  const merged = S.mergeFleet(JSON.stringify({
    lanes: [{ agent: 'codex', dispatches: true, caveats: ['keep me'] }]
  }), fj);
  assert.equal(merged.lanes[0].usedHere, false);
  assert.equal('dispatches' in merged.lanes[0], false);
  assert.deepEqual(merged.lanes[0].caveats, ['keep me']);
});

test('a project dispatcher is carried into fleet.json and preserved on merge', () => {
  const s = {
    policy: { maxConcurrent: 3 },
    agents: [{ id: 'codex', enabled: true, lane: 'core implementation', model: 'gpt-5' }],
    projects: { demo: { apply: true, agents: ['codex'], dispatcher: '/home/orca/bin/agent-dispatch' } }
  };
  const scan = {
    agents: [{ id: 'codex', lane: 'core implementation', ready: true, dispatchable: true }],
    projects: [{ name: 'demo', agentsUsed: [] }]
  };
  const fj = S.fleetJson(s, 'demo', scan);
  assert.equal(fj.runtime.dispatcher, '/home/orca/bin/agent-dispatch');
  assert.equal(fj.runtime.defaultLane, 'core implementation');
  const merged = S.mergeFleet(JSON.stringify({ runtime: { dispatcher: '/private/dispatch' }, lanes: [] }), fj);
  assert.equal(merged.runtime.dispatcher, '/home/orca/bin/agent-dispatch');
  const preserved = S.mergeFleet(JSON.stringify({ runtime: { dispatcher: '/private/dispatch' }, lanes: [] }), { ...fj, runtime: { defaultLane: 'core implementation' } });
  assert.equal(preserved.runtime.dispatcher, '/private/dispatch');
});

test('an empty project assignment has no lanes and no concurrency', () => {
  const s = {
    policy: { maxConcurrent: 8 },
    agents: [
      { id: 'codex', enabled: true, lane: 'core implementation', model: 'gpt-5' },
      { id: 'dsh', enabled: true, lane: 'long-tail fixes', model: 'deepseek-v4-pro' }
    ],
    projects: { demo: { apply: true, agents: [] } }
  };
  const scan = {
    agents: [
      { id: 'codex', lane: 'core implementation', ready: true, dispatchable: true },
      { id: 'dsh', lane: 'long-tail fixes', ready: true, dispatchable: true }
    ],
    projects: [{ name: 'demo', agentsUsed: ['codex'] }]
  };
  const fj = S.fleetJson(s, 'demo', scan);
  assert.deepEqual(fj.lanes, []);
  assert.equal(fj.policy.maxConcurrent, 0);
  assert.equal(fj.policy.maxConcurrentCeiling, 8);

  const block = S.laneBlock(s, [], { maxConcurrent: 0, ceiling: 8 });
  assert.match(block, /No lanes assigned \(0 concurrent\)/);
  assert.doesNotMatch(block, /`codex`/);
  assert.doesNotMatch(block, /`dsh`/);

  // The fleet-wide roster block (no project ids) still lists every enabled worker.
  const global = S.laneBlock(s);
  assert.match(global, /`codex`/);
  assert.match(global, /Max 8 concurrent/);
});

test('effective maxConcurrent is the ceiling capped by ready, dispatchable assigned lanes', () => {
  const ids = Array.from({ length: 10 }, (_, i) => `a${i}`);
  const base = {
    policy: { maxConcurrent: 8 },
    agents: ids.map((id) => ({ id, enabled: true, lane: 'core', model: 'm' })),
    projects: { demo: { apply: true, agents: ids } }
  };
  // 0..7 ready, but a7 has no dispatcher branch → 7 eligible, under the 8 ceiling.
  const scan = {
    agents: ids.map((id, i) => ({ id, ready: i < 8, dispatchable: i !== 7 })),
    projects: [{ name: 'demo', agentsUsed: [] }]
  };
  const fj = S.fleetJson(base, 'demo', scan);
  assert.equal(fj.lanes.length, 10);
  assert.equal(fj.policy.maxConcurrent, 7);
  assert.equal(fj.policy.maxConcurrentCeiling, 8);

  const low = S.fleetJson({ ...base, policy: { maxConcurrent: 3 } }, 'demo', scan);
  assert.equal(low.policy.maxConcurrent, 3);
  assert.equal(low.policy.maxConcurrentCeiling, 3);

  // No ceiling: the project's runnable assigned lanes are the limit.
  const auto = S.fleetJson({ ...base, policy: { maxConcurrent: null } }, 'demo', scan);
  assert.equal(auto.policy.maxConcurrent, 7);
  assert.equal(auto.policy.maxConcurrentCeiling, null);
  assert.match(S.laneBlock(base, ids, { maxConcurrent: auto.policy.maxConcurrent, ceiling: null }),
    /Max 7 concurrent \(no ceiling\)/);

  const none = S.fleetJson({ ...base, policy: { maxConcurrent: 8 } }, 'demo', {
    agents: ids.map((id) => ({ id, ready: false, dispatchable: true })),
    projects: []
  });
  assert.equal(none.policy.maxConcurrent, 0);
});

// PRD T12: fleet.json is the assignment source. A strategy that lists one agent must not shrink a
// 10-lane fleet.json on Apply; only an explicit removal drops a lane.
test('T12: Apply keeps fleet.json lanes the strategy does not list; only removals drop them', () => {
  const ids = ['codex', 'muse', 'agy', 'dsh', 'kimi', 'grok', 'opencode', 'qwen', 'codebuddy', 'copilot'];
  const s = {
    policy: { maxConcurrent: null },
    agents: ids.map((id) => ({ id, enabled: true, lane: 'core implementation', model: `${id}-m` })),
    projects: { demo: { apply: true, agents: ['opencode'] } }
  };
  const scan = {
    agents: ids.map((id) => ({ id, lane: 'core implementation', ready: id !== 'kimi', dispatchable: true })),
    projects: [{ name: 'demo', agentsUsed: [] }]
  };
  const existing = JSON.stringify({
    policy: { maxConcurrent: 3 },
    lanes: ids.map((id) => ({ agent: id, lane: 'core implementation', model: `${id}-pin`, flags: `--model ${id}-pin`, capabilities: ['core'], verifiedAt: '2026-11-28T00:00:00.000Z' }))
  });
  const merged = S.mergeFleet(existing, S.fleetJson(s, 'demo', scan), { scan });
  assert.deepEqual(merged.lanes.map((l) => l.agent).sort(), [...ids].sort());
  const qwen = merged.lanes.find((l) => l.agent === 'qwen');
  assert.equal(qwen.model, 'qwen-pin');
  assert.equal(qwen.flags, '--model qwen-pin');
  assert.equal(qwen.verifiedAt, '2026-11-28T00:00:00.000Z');
  assert.equal(merged.lanes.find((l) => l.agent === 'kimi').ready, false);
  assert.equal(merged.policy.maxConcurrent, 9, 'maxConcurrent counts the kept lanes that can run now');

  const removed = S.mergeFleet(existing, S.fleetJson(s, 'demo', scan), { removed: ['grok', 'copilot'], scan });
  assert.equal(removed.lanes.length, 8);
  assert.ok(!removed.lanes.some((l) => l.agent === 'grok' || l.agent === 'copilot'));

  const block = S.laneBlock(s, ['opencode'], { maxConcurrent: merged.policy.maxConcurrent, ceiling: null, lanes: merged.lanes });
  for (const id of ids) assert.match(block, new RegExp('\\| `' + id + '` \\|'));
  assert.match(block, /\| `qwen` \| qwen-pin \| core implementation \| `--model qwen-pin` \|/);
  const empty = S.laneBlock(s, [], { maxConcurrent: 0, ceiling: null, lanes: [] });
  assert.match(empty, /no lanes assigned in this project/);
});

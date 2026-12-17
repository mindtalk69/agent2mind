import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// paths.mjs freezes HOME/STATE_DIR at import time, so point it at a scratch
// account before any src module loads (same pattern as env-preserve.test.mjs);
// envFileContent below reads env.sh from there.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-apply-home-'));
const HOME = path.join(TMP, 'home');
const STATE = path.join(HOME, '.config', 'agent2mind');
fs.mkdirSync(STATE, { recursive: true });
process.env.AGENT2MIND_AGENT_HOME = HOME;
process.env.AGENT2MIND_STATE = STATE;

const { plan, apply, verify } = await import('../src/provider-apply.mjs');
const { providerEnvExportInfo } = await import('../src/provider-registry.mjs');
const { providerEnv } = await import('../src/provider-adapters.mjs');
const { providerKeyFile } = await import('../src/provider-vault.mjs');
const { envFileContent, buildPlan, redactPlan, applyPlan } = await import('../src/strategy.mjs');

test.after(() => fs.rmSync(TMP, { recursive: true, force: true }));

function fixture(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-apply-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, 'providers.json');
  const target = { id: 'local', home, account: os.userInfo().username, appliesItself: true,
    providersPath: file, statePath: path.join(home, 'state') };
  fs.writeFileSync(file, JSON.stringify({ providers: [{ id: 'test-provider', kind: 'custom-openai', endpoint: 'http://127.0.0.1:1/v1' }],
    models: [{ id: 'model', providerId: 'test-provider', deployment: 'model', wireApi: 'responses' }],
    bindings: [{ agent: 'codex', target: 'local', mode: 'provider', providerId: 'test-provider', modelId: 'model' }] }));
  return { home, file, target, options: { targets: [target], agents: ['codex'], file } };
}

const snapshot = (dir) => fs.readdirSync(dir, { recursive: true }).sort().map((name) => {
  const file = path.join(dir, name);
  const stat = fs.statSync(file);
  return [name, stat.mode, stat.isFile() ? fs.readFileSync(file, 'hex') : null];
});

test('planning is read-only; apply backs up actual existing contents with mode 600', (t) => {
  const f = fixture(t);
  const initial = plan(f.options);
  const file = initial.targets[0].changes[0].file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'old content');
  const before = snapshot(f.home);
  const preview = plan(f.options);
  assert.deepEqual(snapshot(f.home), before);
  assert.equal(preview.findings.length, 0);
  assert.equal(apply(preview).written.length, 0);
  const result = apply(preview, { yes: true });
  assert.equal(result.errors.length, 0);
  assert.equal(result.written.length, 1);
  assert.equal(result.written[0].backup, result.backups[0]);
  assert.equal(fs.readFileSync(result.backups[0], 'utf8'), 'old content');
  assert.equal(fs.statSync(result.backups[0]).mode & 0o777, 0o600);
});

for (const keepOverrides of [false, true]) {
  test(`Apply ${keepOverrides ? 'preserves Azure overrides and masks a literal key' : 'retires legacy shared Azure exports by name'}`, (t) => {
    const file = path.join(STATE, 'azure-providers.json');
    const previous = process.env.AGENT2MIND_PROVIDERS;
    process.env.AGENT2MIND_PROVIDERS = file;
    t.after(() => {
      if (previous === undefined) delete process.env.AGENT2MIND_PROVIDERS;
      else process.env.AGENT2MIND_PROVIDERS = previous;
    });
    const provider = {
      id: 'azure-main', kind: 'azure-foundry', endpoint: 'https://resource.openai.azure.com/openai/v1',
      auth: { mode: 'api-key' }, models: [{ id: 'gpt-test' }]
    };
    fs.writeFileSync(file, JSON.stringify({ providers: [provider] }));
    const strategy = { agents: [{ id: 'pi', enabled: true, provider: provider.id, model: 'gpt-test' }], projects: {} };
    const scan = { agents: [], projects: [] };
    const env = path.join(STATE, 'env.sh');
    const url = keepOverrides ? 'https://operator.example' : 'https://resource.openai.azure.com';
    const literal = 'key x';
    const ref = '$(cat "$HOME/.config/agent2mind/providers/azure-main.key" 2>/dev/null)';
    const before = `export AZURE_OPENAI_BASE_URL="${url}"\nexport AZURE_OPENAI_API_KEY="${keepOverrides ? literal : ref}"\n`;
    fs.writeFileSync(env, before);

    const internalPlan = buildPlan(strategy, scan);
    const preview = redactPlan(internalPlan);
    const change = preview.changes.find((c) => c.file === env);
    assert.ok(change);
    if (keepOverrides) {
      const redacted = /^export AZURE_OPENAI_API_KEY=<redacted>$/m;
      assert.ok(redacted.test(change.before), 'preview masks the previous key');
      assert.ok(redacted.test(change.after), 'preview masks the preserved key');
      assert.ok(!JSON.stringify(internalPlan).includes(literal));
      assert.ok(!JSON.stringify(preview).includes(literal));
      assert.equal(change.dropped, undefined);
    } else {
      assert.deepEqual(change.dropped, ['AZURE_OPENAI_BASE_URL', 'AZURE_OPENAI_API_KEY']);
      assert.ok(!change.before.includes(url));
      assert.ok(!change.before.includes(ref));
      assert.match(preview.warnings.join('\n'), /AZURE_OPENAI_BASE_URL, AZURE_OPENAI_API_KEY/);
    }
    const displayOnly = applyPlan({ changes: [change] }, { confirm: true, force: true });
    assert.deepEqual(displayOnly.refused, [{ file: env, reason: 'preview only' }]);
    assert.ok(fs.readFileSync(env, 'utf8') === before, 'the display copy cannot be written');
    const result = applyPlan(internalPlan, { confirm: true });
    assert.equal(result.applied, true);
    assert.ok(!JSON.stringify(result).includes(literal));
    const write = result.written.find((w) => w.file === env);
    assert.deepEqual(write.dropped, change.dropped);
    assert.match(write.backup, /env\.sh\.agent2mind\.bak\./);
    assert.equal(fs.statSync(write.backup).mode & 0o777, 0o600);
    assert.ok(fs.readFileSync(write.backup, 'utf8') === before, 'backup holds the original contents');
    const after = fs.readFileSync(env, 'utf8');
    assert.equal(after.includes(before), keepOverrides, 'operator exports survive intact');
    assert.equal(after.includes('export AZURE_OPENAI_BASE_URL='), keepOverrides);
    assert.equal(after.includes('export AZURE_OPENAI_API_KEY='), keepOverrides);
    assert.ok(after.includes('export AZURE_OPENAI_API_KEY_RESOURCE='));
    assert.deepEqual(buildPlan(strategy, scan).changes, []);
  });
}

test('Apply masks a generated shared Azure key default and writes the original env.sh payload', (t) => {
  const file = path.join(STATE, 'azure-legacy-providers.json');
  const previous = process.env.AGENT2MIND_PROVIDERS;
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => {
    if (previous === undefined) delete process.env.AGENT2MIND_PROVIDERS;
    else process.env.AGENT2MIND_PROVIDERS = previous;
  });
  const provider = { id: 'azure-legacy', kind: 'azure-foundry', endpoint: 'https://proxy.example/v1',
    auth: { mode: 'api-key' }, models: [{ id: 'gpt-test' }] };
  fs.writeFileSync(file, JSON.stringify({ providers: [provider] }));
  const strategy = { agents: [{ id: 'pi', enabled: true, provider: provider.id, model: 'gpt-test' }], projects: {} };
  const env = path.join(STATE, 'env.sh');
  const reference = '$(cat "$HOME/.config/agent2mind/providers/azure-legacy.key" 2>/dev/null)';
  const before = 'export AZURE_OPENAI_API_KEY="fixture-old-key"\n';
  fs.writeFileSync(env, before);

  const expected = envFileContent(strategy);
  assert.ok(expected.includes('export AZURE_OPENAI_API_KEY="${AZURE_OPENAI_API_KEY-' + reference + '}"\n'));
  const internalPlan = buildPlan(strategy, { agents: [], projects: [] });
  const change = redactPlan(internalPlan).changes.find((c) => c.file === env);
  assert.match(change.before, /^export AZURE_OPENAI_API_KEY=<redacted>$/m);
  assert.match(change.after, /^export AZURE_OPENAI_API_KEY=<redacted>$/m);
  const result = applyPlan(internalPlan, { confirm: true });
  assert.equal(result.applied, true);
  const { backup } = result.written.find((w) => w.file === env);
  assert.equal(fs.statSync(backup).mode & 0o777, 0o600);
  const withoutStamp = (text) => text.replace(/^# \d{4}-\d{2}-\d{2}T[^\n]*$/m, '# <generated>');
  assert.equal(withoutStamp(fs.readFileSync(env, 'utf8')), withoutStamp(expected));
});

test('foreign and non-self-applying targets stay pending even with force', (t) => {
  const f = fixture(t);
  for (const target of [{ ...f.target, account: f.target.account + '-other' }, { ...f.target, appliesItself: false }]) {
    const before = snapshot(f.home);
    const preview = plan({ ...f.options, targets: [target] });
    assert.equal(preview.pending.length, 1);
    const result = apply(preview, { yes: true, force: true });
    assert.equal(result.pending.length, 1);
    assert.equal(result.written.length, 0);
    assert.deepEqual(snapshot(f.home), before);
  }
});

test('pre-change digest refuses drift, while force backs up the drifted content', (t) => {
  const f = fixture(t);
  const preview = plan(f.options);
  const file = preview.targets[0].changes[0].file;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'external edit');
  const refused = apply(preview, { yes: true });
  assert.equal(refused.refused.length, 1);
  assert.equal(fs.readFileSync(file, 'utf8'), 'external edit');
  const forced = apply(preview, { yes: true, force: true });
  assert.equal(forced.written.length, 1);
  assert.equal(fs.readFileSync(forced.backups[0], 'utf8'), 'external edit');
});

test('unmanaged adapter reason survives JSON serialization', (t) => {
  const f = fixture(t);
  const registry = JSON.parse(fs.readFileSync(f.file));
  registry.bindings[0].agent = 'qwen';
  fs.writeFileSync(f.file, JSON.stringify(registry));
  const result = JSON.parse(JSON.stringify(plan({ ...f.options, agents: ['qwen'] })));
  assert.match(result.targets[0].skipped[0].reason, /app-managed/);
  assert.equal(result.targets[0].changes.length, 0);
});

test('planning a dsh→deepseek binding writes no file change; the env-only adapter is skipped', (t) => {
  const f = fixture(t);
  const registry = JSON.parse(fs.readFileSync(f.file));
  registry.providers[0] = { id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } };
  registry.models[0] = { id: 'model', providerId: 'deepseek-main', deployment: 'deepseek-v4-pro', wireApi: 'chat' };
  registry.bindings[0] = { agent: 'dsh', target: 'local', mode: 'provider', providerId: 'deepseek-main', modelId: 'model' };
  fs.writeFileSync(f.file, JSON.stringify(registry));
  const result = JSON.parse(JSON.stringify(plan({ ...f.options, agents: ['dsh'] })));
  assert.equal(result.targets[0].changes.length, 0);
  assert.match(result.targets[0].skipped[0].reason, /app-managed/);
});

test('a dsh→deepseek binding renders env.sh exports that reference the vault, never the key', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-dsh-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  const strategy = { agents: [{ id: 'dsh', enabled: true, model: 'deepseek-v4-pro', provider: 'deepseek-main', providerFallback: [], providerModels: {} }] };
  const keyFile = providerKeyFile('deepseek-main', { stateDir });
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  fs.writeFileSync(keyFile, 'sentinel-deepseek-key-value\n');
  // Without an endpoint: only the key line, referencing the vault file.
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [{ id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }] }));
  let lines = providerEnvExportInfo(strategy, { file, stateDir }).lines;
  let text = lines.join('\n');
  assert.ok(lines.some((l) => /^export DEEPSEEK_API_KEY="\$\{DEEPSEEK_API_KEY-\$\(cat ".*providers\/deepseek-main\.key" 2>\/dev\/null\)\}"$/.test(l)), text);
  assert.ok(!lines.some((l) => l.startsWith('export DEEPSEEK_BASE_URL=')), 'no endpoint set -> dsh keeps its built-in endpoint');
  assert.ok(!text.includes('sentinel-deepseek-key-value'), 'the key value never appears in the rendered text');
  // With the kind default as the endpoint (the Settings form prefill): still
  // no override line — dsh's built-in route already points there.
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [{ id: 'deepseek-main', kind: 'deepseek', endpoint: 'https://api.deepseek.com', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }] }));
  lines = providerEnvExportInfo(strategy, { file, stateDir }).lines;
  text = lines.join('\n');
  assert.ok(lines.some((l) => /^export DEEPSEEK_API_KEY="\$\{DEEPSEEK_API_KEY-\$\(cat ".*providers\/deepseek-main\.key" 2>\/dev\/null\)\}"$/.test(l)), text);
  assert.ok(!lines.some((l) => l.startsWith('export DEEPSEEK_BASE_URL=')), 'the kind default is not an override');
  assert.ok(!text.includes('sentinel-deepseek-key-value'), 'the key value never appears in the rendered text');
  // A custom endpoint still overrides.
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [{ id: 'deepseek-main', kind: 'deepseek', endpoint: 'https://proxy.example/v1', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }] }));
  lines = providerEnvExportInfo(strategy, { file, stateDir }).lines;
  text = lines.join('\n');
  assert.ok(lines.some((l) => /^export DEEPSEEK_API_KEY="\$\{DEEPSEEK_API_KEY-\$\(cat ".*providers\/deepseek-main\.key" 2>\/dev\/null\)\}"$/.test(l)), text);
  assert.equal(lines.filter((l) => /^export DEEPSEEK_BASE_URL=/.test(l)).length, 1, text);
  assert.ok(!text.includes('sentinel-deepseek-key-value'), 'the key value never appears in the rendered text');
});

// DSH1b: Apply once wrote DEEPSEEK_BASE_URL for the form prefill; after the
// endpoint was cleared the preserved export kept overriding dsh's built-in
// endpoint and every request failed HTTP_404. The owned variable is
// regenerated on every Apply, so a stale line is dropped — while unrelated
// operator lines survive.
test('env.sh loses a stale DEEPSEEK_BASE_URL line when the dsh binding exports none', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [{ id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }] }));
  const keyFile = providerKeyFile('deepseek-main', { stateDir });
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  fs.writeFileSync(keyFile, 'sentinel-deepseek-key-value\n');
  fs.writeFileSync(path.join(STATE, 'env.sh'), [
    '# generated by agent2mind — edit in the dashboard, not by hand',
    'export DEEPSEEK_BASE_URL="https://api.deepseek.com"',
    'export FOO="bar"'
  ].join('\n') + '\n');
  const strategy = { agents: [{ id: 'dsh', enabled: true, model: 'deepseek-v4-pro', provider: 'deepseek-main', providerFallback: [], providerModels: {} }] };
  const out = envFileContent(strategy);
  assert.doesNotMatch(out, /DEEPSEEK_BASE_URL/, 'the stale default-endpoint line is gone, not preserved');
  assert.match(out, /^export FOO="bar"$/m, 'an unrelated operator line is still preserved');
  assert.match(out, /^export DEEPSEEK_API_KEY="\$\{DEEPSEEK_API_KEY-\$\(cat "/m, 'the key line is regenerated from the vault');
  assert.ok(!out.includes('sentinel-deepseek-key-value'), 'the key value never appears in the rendered text');
});

// DSH1b-fix: ownership follows what the bound adapter can write, not the
// kind's names. Qwen Code consumes the OpenAI-compatible triple, so a
// sumopod binding writes OPENAI_* and never SUMOPOD_BASE_URL — an operator
// line with that name must survive the rewrite.
test('a qwen→sumopod binding keeps an operator SUMOPOD_BASE_URL line and still regenerates the OPENAI_* names', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [{ id: 'sumopod-main', kind: 'sumopod', endpoint: '', models: [{ id: 'model' }], auth: { mode: 'api-key' } }] }));
  const keyFile = providerKeyFile('sumopod-main', { stateDir });
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  fs.writeFileSync(keyFile, 'sentinel-sumopod-key-value\n');
  fs.writeFileSync(path.join(STATE, 'env.sh'), [
    '# generated by agent2mind — edit in the dashboard, not by hand',
    'export SUMOPOD_BASE_URL="x"'
  ].join('\n') + '\n');
  const strategy = { agents: [{ id: 'qwen', enabled: true, model: 'model', provider: 'sumopod-main', providerFallback: [], providerModels: {} }] };
  const out = envFileContent(strategy);
  assert.match(out, /^export SUMOPOD_BASE_URL="x"$/m, 'a name the qwen adapter never writes is preserved, not deleted');
  assert.match(out, /^export OPENAI_BASE_URL="\$\{OPENAI_BASE_URL-/m, 'the OPENAI_* names qwen writes are regenerated');
  assert.match(out, /^export OPENAI_API_KEY="\$\{OPENAI_API_KEY-\$\(cat "/m, 'the key line is regenerated from the vault');
  assert.ok(!out.includes('sentinel-sumopod-key-value'), 'the key value never appears in the rendered text');
});

// An azure-cli binding writes no key (the registry passes keyFile: ''), so its
// kind's AZURE_OPENAI_API_KEY is not an owned name: the operator's line must
// survive while the endpoint variable is still regenerated.
test('an azure-cli binding keeps an operator AZURE_OPENAI_API_KEY line and still regenerates the endpoint', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [{ id: 'azure-main', kind: 'azure-openai', endpoint: 'https://res.openai.azure.com/openai/v1', models: [{ id: 'model' }], auth: { mode: 'azure-cli' } }] }));
  fs.writeFileSync(path.join(STATE, 'env.sh'), [
    '# generated by agent2mind — edit in the dashboard, not by hand',
    'export AZURE_OPENAI_API_KEY="x"'
  ].join('\n') + '\n');
  const strategy = { agents: [{ id: 'codex', enabled: true, model: 'model', provider: 'azure-main', providerFallback: [], providerModels: {} }] };
  const out = envFileContent(strategy);
  assert.match(out, /^export AZURE_OPENAI_API_KEY="x"$/m, 'azure-cli writes no key, so the operator line is preserved');
  assert.match(out, /^export AZURE_OPENAI_ENDPOINT="\$\{AZURE_OPENAI_ENDPOINT-/m, 'the endpoint variable the adapter does write is regenerated');
  assert.doesNotMatch(out, /^export AZURE_OPENAI_API_KEY=.*\$\(cat /m, 'no key reference is rendered for azure-cli');
});

// One broken provider entry must not silently disable ownership for the
// remaining bindings: the throwing provider is skipped on its own and the dsh
// binding still owns DEEPSEEK_BASE_URL.
test('a provider whose providerEnv throws does not stop the dsh binding from owning its names', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [
    { id: 'broken', kind: 'not-a-kind', endpoint: '', models: [], auth: { mode: 'api-key' } },
    { id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }
  ] }));
  const keyFile = providerKeyFile('deepseek-main', { stateDir });
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  fs.writeFileSync(keyFile, 'sentinel-deepseek-key-value\n');
  fs.writeFileSync(path.join(STATE, 'env.sh'), [
    '# generated by agent2mind — edit in the dashboard, not by hand',
    'export DEEPSEEK_BASE_URL="https://api.deepseek.com"',
    'export FOO="bar"'
  ].join('\n') + '\n');
  const strategy = { agents: [
    { id: 'qwen', enabled: true, model: 'model', provider: 'broken', providerFallback: [], providerModels: {} },
    { id: 'dsh', enabled: true, model: 'deepseek-v4-pro', provider: 'deepseek-main', providerFallback: [], providerModels: {} }
  ] };
  const out = envFileContent(strategy);
  assert.doesNotMatch(out, /DEEPSEEK_BASE_URL/, 'the throwing provider did not stop the dsh binding from owning its endpoint name');
  assert.match(out, /^export FOO="bar"$/m, 'an unrelated operator line is still preserved');
  assert.ok(!out.includes('sentinel-deepseek-key-value'), 'the key value never appears in the rendered text');
});

// DSH1b-fix2 / kimi B1: the override-only endpoint variable of a binding with
// no endpoint set (Tencent/CodeBuddy) is not owned by Apply — nothing writes
// it — so an operator's CODEBUDDY_BASE_URL must survive the rewrite.
test('a codebuddy→tencent binding with no endpoint keeps an operator CODEBUDDY_BASE_URL line', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [{ id: 'codebuddy-main', kind: 'tencent', endpoint: '', models: [{ id: 'hy3' }], auth: { mode: 'api-key' } }] }));
  const keyFile = providerKeyFile('codebuddy-main', { stateDir });
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  fs.writeFileSync(keyFile, 'sentinel-codebuddy-key-value\n');
  fs.writeFileSync(path.join(STATE, 'env.sh'), [
    '# generated by agent2mind — edit in the dashboard, not by hand',
    'export CODEBUDDY_BASE_URL="https://custom.example/v1"'
  ].join('\n') + '\n');
  const strategy = { agents: [{ id: 'codebuddy', enabled: true, model: 'hy3', provider: 'codebuddy-main', providerFallback: [], providerModels: {} }] };
  const out = envFileContent(strategy);
  assert.match(out, /^export CODEBUDDY_BASE_URL="https:\/\/custom\.example\/v1"$/m, 'nothing writes CODEBUDDY_BASE_URL for an endpoint-less binding, so the operator line is preserved');
  assert.match(out, /^export CODEBUDDY_API_KEY="\$\{CODEBUDDY_API_KEY-\$\(cat "/m, 'the key line is regenerated from the vault');
  assert.ok(!out.includes('sentinel-codebuddy-key-value'), 'the key value never appears in the rendered text');
});

// DSH1b-fix2 / kimi B2: a binding that throws is skipped on its own inside the
// same pass that renders the exports, so the dsh binding still renders its
// vault-reference key line and nothing is deleted wholesale.
test('a throwing binding still lets the dsh binding render its key line and preserves its own would-be names', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [
    { id: 'broken', kind: 'not-a-kind', endpoint: '', models: [], auth: { mode: 'api-key' } },
    { id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }
  ] }));
  const keyFile = providerKeyFile('deepseek-main', { stateDir });
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  fs.writeFileSync(keyFile, 'sentinel-deepseek-key-value\n');
  // OPENAI_API_KEY is a name only the throwing qwen binding would write; the
  // dsh binding writes no OPENAI_* name, so the operator line must survive.
  fs.writeFileSync(path.join(STATE, 'env.sh'), [
    '# generated by agent2mind — edit in the dashboard, not by hand',
    'export OPENAI_API_KEY="operator-set"',
    'export FOO="bar"'
  ].join('\n') + '\n');
  const strategy = { agents: [
    { id: 'qwen', enabled: true, model: 'model', provider: 'broken', providerFallback: [], providerModels: {} },
    { id: 'dsh', enabled: true, model: 'deepseek-v4-pro', provider: 'deepseek-main', providerFallback: [], providerModels: {} }
  ] };
  const out = envFileContent(strategy);
  assert.match(out, /^export DEEPSEEK_API_KEY="\$\{DEEPSEEK_API_KEY-\$\(cat "/m, 'the throwing binding did not stop the dsh key line from rendering');
  assert.match(out, /^export OPENAI_API_KEY="operator-set"$/m, 'a name only the throwing binding would write is preserved, not deleted');
  assert.match(out, /^export FOO="bar"$/m, 'an unrelated operator line is still preserved');
  assert.ok(!out.includes('sentinel-deepseek-key-value'), 'the key value never appears in the rendered text');
});

// DSH1b-fix2 / spec 3: a preserved endpoint line for an override-only adapter
// is dropped only when its value is the kind default. Every spelling of the
// default (trailing slash, upper-case host) is removed; any other value —
// including one that differs from the default only by a query — survives.
test('a preserved DEEPSEEK_BASE_URL line is dropped only when its value is the kind default', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [{ id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }] }));
  const keyFile = providerKeyFile('deepseek-main', { stateDir });
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  fs.writeFileSync(keyFile, 'sentinel-deepseek-key-value\n');
  fs.writeFileSync(path.join(STATE, 'env.sh'), [
    '# generated by agent2mind — edit in the dashboard, not by hand',
    'export DEEPSEEK_BASE_URL="https://api.deepseek.com/"',
    'export DEEPSEEK_BASE_URL="https://API.DEEPSEEK.COM"',
    'export DEEPSEEK_BASE_URL="https://api.deepseek.com/?x=1"',
    'export DEEPSEEK_BASE_URL="https://proxy.example/v1"',
    'export FOO="bar"'
  ].join('\n') + '\n');
  const strategy = { agents: [{ id: 'dsh', enabled: true, model: 'deepseek-v4-pro', provider: 'deepseek-main', providerFallback: [], providerModels: {} }] };
  const out = envFileContent(strategy);
  const kept = out.split('\n').filter((l) => /^export DEEPSEEK_BASE_URL=/.test(l));
  assert.deepEqual(kept.sort(), [
    'export DEEPSEEK_BASE_URL="https://api.deepseek.com/?x=1"',
    'export DEEPSEEK_BASE_URL="https://proxy.example/v1"'
  ], 'only the kind-default spellings were dropped; a query difference and a real override survive');
  assert.match(out, /^export FOO="bar"$/m, 'an unrelated operator line is still preserved');
  assert.match(out, /^export DEEPSEEK_API_KEY="\$\{DEEPSEEK_API_KEY-\$\(cat "/m, 'the key line is regenerated from the vault');
  assert.ok(!out.includes('sentinel-deepseek-key-value'), 'the key value never appears in the rendered text');
});

const deepseekDefault = 'https://api.deepseek.com';
const deepseekOverride = 'https://proxy.example/deepseek';
const endpointExport = (value) => `export DEEPSEEK_BASE_URL="${value}"\n`;
const endpointBlock = (value) => `\n# >>> agent2mind DEEPSEEK_BASE_URL >>>\n${endpointExport(value)}# <<< agent2mind DEEPSEEK_BASE_URL <<<\n`;

for (const { name, before, after = before, override = false, updateKey = false } of [
  { name: 'removes the stale default endpoint block', before: endpointBlock(deepseekDefault), after: '' },
  { name: 'removes an equivalent default endpoint block', before: endpointBlock('https://API.DEEPSEEK.COM:443/'), after: '' },
  { name: 'keeps a marked block with a non-default endpoint', before: endpointBlock(deepseekOverride) },
  { name: 'keeps a bare export of the default endpoint', before: endpointExport(deepseekDefault) },
  { name: 'updates the block when a binding exports an override', before: endpointBlock(deepseekDefault) + endpointBlock(deepseekDefault),
    after: endpointBlock(deepseekOverride) + endpointBlock(deepseekDefault), override: true },
  { name: 'plans no change when the endpoint block is absent', before: '' },
  { name: 'keeps a marked block containing an operator comment', before: endpointBlock(deepseekDefault).replace('export ', '# keep this setting\nexport ') },
  { name: 'composes removal with a credential export update', before: endpointBlock(deepseekDefault), after: '', updateKey: true }
]) {
  test(`buildPlan ${name} in login files`, (t) => {
    const file = path.join(STATE, 'login-providers.json');
    process.env.AGENT2MIND_PROVIDERS = file;
    t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
    const provider = { id: 'deepseek-main', kind: 'deepseek', endpoint: deepseekDefault,
      models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } };
    const providers = [provider];
    // The default binding still reports defaultOnly when another binding exports this name.
    if (override) providers.push({ ...provider, id: 'deepseek-proxy', endpoint: deepseekOverride });
    fs.writeFileSync(file, JSON.stringify({ providers }));
    const strategy = { agents: [{ id: 'dsh', enabled: true, model: 'deepseek-v4-pro', provider: provider.id,
      providerFallback: override ? ['deepseek-proxy'] : [], providerModels: {} }], projects: {} };
    const keyProvider = override ? 'deepseek-proxy' : provider.id;
    const key = `export DEEPSEEK_API_KEY="$(cat "$HOME/.config/agent2mind/providers/${keyProvider}.key" 2>/dev/null)"\n`;
    const header = '# Login settings\r\n# Provider credentials\n';
    const footer = '\n# Operator settings  \nexport FOO="bar"';
    const raw = header + (updateKey ? 'export DEEPSEEK_API_KEY="old-reference"\n' : key) + before + footer;
    const expected = header + key + after + footer;
    const files = ['.profile', '.bashrc'].map((name) => path.join(HOME, name));
    for (const file of files) fs.writeFileSync(file, raw);

    const plan = buildPlan(strategy, { agents: [], projects: [] });
    for (const file of files) {
      const changes = plan.changes.filter((change) => change.file === file);
      assert.deepEqual(changes.map(({ kind, before, after }) => ({ kind, before, after })),
        expected === raw ? [] : [{ kind: 'dotfile', before: raw, after: expected }]);
      assert.equal(fs.readFileSync(file, 'utf8'), raw, 'planning is read-only');
    }
  });
}

// DSH1b-fix3 / kimi B1: a name is owned only when this render wrote a line
// for it. A CR/LF providerModels value is rejected by `envLine` (injection
// safety), so it owns nothing and the operator's AZURE_FOUNDRY_MODEL line
// survives — while the injected text still never appears.
test('a CR/LF providerModels value owns nothing, so the operator AZURE_FOUNDRY_MODEL line survives', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [
    { id: 'azure-foundry', kind: 'azure-foundry', endpoint: 'https://proj.services.ai.azure.com', models: [{ id: 'm1', deployment: 'ok' }], auth: { mode: 'api-key' } }
  ] }));
  const keyFile = providerKeyFile('azure-foundry', { stateDir });
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  fs.writeFileSync(keyFile, 'sentinel-foundry-key-value\n');
  fs.writeFileSync(path.join(STATE, 'env.sh'), [
    '# generated by agent2mind — edit in the dashboard, not by hand',
    'export AZURE_FOUNDRY_MODEL="operator-model"',
    'export FOO="bar"'
  ].join('\n') + '\n');
  const strategy = { agents: [{ id: 'goose', enabled: true, model: 'm1', provider: 'azure-foundry', providerFallback: [], providerModels: { 'azure-foundry': 'ok\nexport INJECTED=1' } }] };
  const out = envFileContent(strategy);
  assert.match(out, /^export AZURE_FOUNDRY_MODEL="operator-model"$/m, 'the rejected CR/LF value owns nothing, so the operator line is preserved');
  assert.ok(!out.includes('INJECTED'), 'the injected text never appears in the rendered text');
  assert.match(out, /^export AZURE_FOUNDRY_ENDPOINT="\$\{AZURE_FOUNDRY_ENDPOINT-/m, 'the endpoint variable the render wrote is regenerated');
  assert.match(out, /^export AZURE_FOUNDRY_API_KEY="\$\{AZURE_FOUNDRY_API_KEY-\$\(cat "/m, 'the key line is regenerated from the vault');
  assert.ok(!out.includes('sentinel-foundry-key-value'), 'the key value never appears in the rendered text');
});

// DSH1b-fix3 / kimi Q2: a binding commits all of it or nothing. A placeholder
// probe that throws after a successful configured render must not leave that
// binding's lines and names committed while the catch records the binding as
// skipped; the next binding still renders and still owns its names.
test('a binding whose placeholder probe throws contributes no lines and owns nothing', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [
    { id: 'azure-foundry', kind: 'azure-foundry', endpoint: 'https://proj.services.ai.azure.com', models: [{ id: 'm1', deployment: 'm1' }], auth: { mode: 'api-key' } },
    { id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }
  ] }));
  const strategy = { agents: [
    { id: 'goose', enabled: true, model: 'm1', provider: 'azure-foundry', providerFallback: [], providerModels: {} },
    { id: 'dsh', enabled: true, model: 'deepseek-v4-pro', provider: 'deepseek-main', providerFallback: [], providerModels: {} }
  ] };
  const info = providerEnvExportInfo(strategy, { file, stateDir, probeEnv: (provider, args) => {
    if (provider.kind === 'azure-foundry') throw new Error('probe failed');
    return providerEnv(provider, args);
  } });
  assert.deepEqual(info.lines.filter((l) => l.startsWith('export AZURE_FOUNDRY_')), [], 'the probe-throwing binding contributed no lines');
  assert.ok(info.lines.some((l) => /^export DEEPSEEK_API_KEY=/.test(l)), 'the next binding still rendered its key line');
  assert.deepEqual([...info.owned].filter((n) => n.startsWith('AZURE_FOUNDRY_')), [], 'the probe-throwing binding owns nothing');
  assert.ok(info.owned.has('DEEPSEEK_API_KEY'), 'the next binding still owns its key name');
});

// DSH1c: a skipped binding is reported, not swallowed. A binding whose adapter
// throws contributes no lines but shows up in `skipped` with the strategy
// agent id and provider id, while the valid dsh binding beside it still
// renders and still owns its names.
test('providerEnvExportInfo reports a skipped binding and still renders the others', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [
    { id: 'broken-main', kind: 'no-such-kind', endpoint: '', models: [{ id: 'm1' }], auth: { mode: 'api-key', envKey: 'BROKEN_API_KEY' } },
    { id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }
  ] }));
  const strategy = { agents: [
    { id: 'goose', enabled: true, model: 'm1', provider: 'broken-main', providerFallback: [], providerModels: {} },
    { id: 'dsh', enabled: true, model: 'deepseek-v4-pro', provider: 'deepseek-main', providerFallback: [], providerModels: {} }
  ] };
  const info = providerEnvExportInfo(strategy, { file, stateDir });
  assert.equal(info.skipped.length, 1, 'the throwing binding is reported once');
  assert.equal(info.skipped[0].agent, 'goose');
  assert.equal(info.skipped[0].provider, 'broken-main');
  assert.equal(info.skipped[0].error, 'unknown-kind', 'the category is fixed, never the error message');
  assert.deepEqual(info.lines.filter((l) => /^export BROKEN_/.test(l)), [], 'the skipped binding contributed no lines');
  assert.ok(info.lines.some((l) => /^export DEEPSEEK_API_KEY=/.test(l)), 'the valid dsh binding still rendered its key line');
  assert.ok(info.owned.has('DEEPSEEK_API_KEY'), 'the valid dsh binding still owns its key name');
});

// DSH1c-fix / kimi B1: a skipped binding's `error` is a fixed category, never
// raw error text. Pattern redaction cannot be complete (a key need not look
// like one), so a probe error that embeds the probe endpoint, the per-call
// key marker and a secret leaves nothing but 'probe-failed'.
test('a skipped binding reports a fixed category, never raw error text', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [
    { id: 'azure-foundry', kind: 'azure-foundry', endpoint: 'https://proj.services.ai.azure.com', models: [{ id: 'm1', deployment: 'm1' }], auth: { mode: 'api-key' } },
    { id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }
  ] }));
  const strategy = { agents: [
    { id: 'goose', enabled: true, model: 'm1', provider: 'azure-foundry', providerFallback: [], providerModels: {} },
    { id: 'dsh', enabled: true, model: 'deepseek-v4-pro', provider: 'deepseek-main', providerFallback: [], providerModels: {} }
  ] };
  // `args.keyFile` is the per-call key marker and `provider.endpoint` is the
  // probe endpoint here, so the thrown message embeds both plus a secret.
  const info = providerEnvExportInfo(strategy, { file, stateDir, probeEnv: (provider, args) => {
    if (provider.kind === 'azure-foundry') throw new Error(`probe ${provider.endpoint} with key ${args.keyFile} credential failed: secret-xyz-123 ${'x'.repeat(250)}\nsecond line`);
    return providerEnv(provider, args);
  } });
  assert.equal(info.skipped.length, 1);
  assert.equal(info.skipped[0].agent, 'goose');
  assert.equal(info.skipped[0].provider, 'azure-foundry');
  assert.equal(info.skipped[0].error, 'probe-failed', 'the configured render succeeded, so the probe failure is its own category');
  assert.ok(!JSON.stringify(info).includes('a2m-owned-names-probe'), 'the probe URL never appears');
  assert.ok(!JSON.stringify(info).includes('a2m-key-'), 'the key marker never appears');
  assert.ok(!JSON.stringify(info).includes('secret-xyz'), 'the secret never appears');
});

// DSH1c: buildPlan surfaces skipped bindings as plan warnings, computed from
// the same providerEnvExportInfo result envFileContent rendered env.sh from —
// not from a second render with different inputs. The broken kind is spelled
// as the probe endpoint here: a fixed category is all the warning carries, so
// the URL (like any error text) cannot reach the plan.
test('buildPlan warns about skipped provider bindings and stays silent otherwise', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [
    { id: 'broken-main', kind: 'https://a2m-owned-names-probe.invalid/v1', endpoint: '', models: [{ id: 'm1' }], auth: { mode: 'api-key', envKey: 'BROKEN_API_KEY' } },
    { id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }
  ] }));
  const agents = [
    { id: 'goose', enabled: true, model: 'm1', provider: 'broken-main', providerFallback: [], providerModels: {} },
    { id: 'dsh', enabled: true, model: 'deepseek-v4-pro', provider: 'deepseek-main', providerFallback: [], providerModels: {} }
  ];
  const plan = buildPlan({ agents, projects: {} }, { agents: [], projects: [] }, {});
  assert.ok(Array.isArray(plan.warnings) && plan.warnings.length === 1, 'one warning for the skipped binding');
  assert.match(plan.warnings[0],
    /^provider binding goose -> broken-main skipped \(unknown-kind\); its env\.sh exports were not written$/);
  assert.ok(!JSON.stringify(plan).includes('a2m-owned-names-probe'), 'the probe URL spelled as the kind never reaches the plan');
  assert.ok(!JSON.stringify(redactPlan(plan)).includes('a2m-owned-names-probe'), 'redactPlan keeps it out too');

  const clean = buildPlan({ agents: [agents[1]], projects: {} }, { agents: [], projects: [] }, {});
  assert.equal(clean.warnings, undefined, 'a strategy with no skipped binding has no warnings key');
});

// DSH1c-fix / kimi B1: a hand-edited provider whose kind is a key makes
// kindMeta throw `unknown provider kind "<kind>"` with the key inside the
// message. The category is decided by checking the kind against the known
// kinds — not by parsing the message — so no part of the key reaches
// `skipped`, `warnings` or redactPlan's output.
test('a provider whose kind is a key is skipped as unknown-kind and leaks nothing into the plan', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [
    { id: 'key-kind', kind: 'sk-live-review-sentinel-0123456789abcdef', endpoint: '', models: [{ id: 'm1' }], auth: { mode: 'api-key', envKey: 'BROKEN_API_KEY' } },
    { id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }
  ] }));
  const agents = [
    { id: 'goose', enabled: true, model: 'm1', provider: 'key-kind', providerFallback: [], providerModels: {} },
    { id: 'dsh', enabled: true, model: 'deepseek-v4-pro', provider: 'deepseek-main', providerFallback: [], providerModels: {} }
  ];
  const info = providerEnvExportInfo({ agents }, { file, stateDir: path.join(dir, 'state') });
  assert.equal(info.skipped.length, 1, 'the key-kind binding is reported once');
  assert.equal(info.skipped[0].agent, 'goose');
  assert.equal(info.skipped[0].provider, 'key-kind');
  assert.equal(info.skipped[0].error, 'unknown-kind');
  assert.ok(info.lines.some((l) => /^export DEEPSEEK_API_KEY=/.test(l)), 'the valid dsh binding still rendered its key line');

  const plan = buildPlan({ agents, projects: {} }, { agents: [], projects: [] }, {});
  assert.equal(plan.warnings[0], 'provider binding goose -> key-kind skipped (unknown-kind); its env.sh exports were not written');
  assert.ok(!JSON.stringify(plan).includes('sentinel-0123456789'), 'the key never reaches the plan');
  assert.ok(!JSON.stringify(redactPlan(plan)).includes('sentinel-0123456789'), 'the key never reaches the redacted plan');
});

// DSH1c-fix / kimi B1: no `secret-xyz` anywhere the plan is built from —
// the skip warning carries only the ids and the category. DSH1c-fix2 / kimi
// S1 adds the plan-level assertion: buildPlan serializes the whole plan (and
// its redacted copy) with the skip spelled as the kind, the only skip that
// can reach plan.warnings (buildPlan renders with the real probe, so an
// injected probeEnv cannot).
test('a probe credential failure reports probe-failed and the error text stays out of the plan', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [
    { id: 'azure-foundry', kind: 'azure-foundry', endpoint: 'https://proj.services.ai.azure.com', models: [{ id: 'm1', deployment: 'm1' }], auth: { mode: 'api-key' } },
    { id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }
  ] }));
  const strategy = { agents: [
    { id: 'goose', enabled: true, model: 'm1', provider: 'azure-foundry', providerFallback: [], providerModels: {} },
    { id: 'dsh', enabled: true, model: 'deepseek-v4-pro', provider: 'deepseek-main', providerFallback: [], providerModels: {} }
  ] };
  const info = providerEnvExportInfo(strategy, { file, stateDir, probeEnv: (provider, args) => {
    if (provider.kind === 'azure-foundry') throw new Error('credential failed: secret-xyz-123');
    return providerEnv(provider, args);
  } });
  assert.equal(info.skipped.length, 1);
  assert.equal(info.skipped[0].error, 'probe-failed');
  assert.ok(!JSON.stringify(info).includes('secret-xyz'), 'the secret never appears in the skipped report');
  const out = envFileContent(strategy, { providerInfo: info });
  assert.ok(!out.includes('secret-xyz'), 'the secret never appears in the rendered env.sh');

  // DSH1c-fix2 / kimi S1: the plan level gets the same whole-plan guard the
  // unknown-kind tests have. `buildPlan` renders the bindings itself with the
  // real probe, so an injected `probeEnv` cannot reach it — the only skip
  // that can appear in `plan.warnings` is data-driven. Spell the secret as
  // the provider kind, the exact leak kimi B1 demonstrated: the fixed
  // category keeps the plan clean, while the pre-fix source (f8d752b) copied
  // kindMeta's `unknown provider kind "..."` message — the secret inside it —
  // straight into the warning.
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [
    { id: 'azure-foundry', kind: 'secret-xyz-123', endpoint: 'https://proj.services.ai.azure.com', models: [{ id: 'm1', deployment: 'm1' }], auth: { mode: 'api-key' } },
    { id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }
  ] }));
  const plan = buildPlan({ agents: strategy.agents, projects: {} }, { agents: [], projects: [] }, {});
  assert.ok(Array.isArray(plan.warnings) && plan.warnings.length === 1, 'one warning for the skipped binding');
  assert.match(plan.warnings[0],
    /^provider binding goose -> azure-foundry skipped \(unknown-kind\); its env\.sh exports were not written$/);
  assert.ok(!JSON.stringify(plan).includes('secret-xyz'), 'the secret never appears in the plan');
  assert.ok(!JSON.stringify(redactPlan(plan)).includes('secret-xyz'), 'the secret never appears in the redacted plan');
});

// DSH1c-fix / kimi N1: the catch must never throw. A thrown
// `Object.create(null)` has no usable string form, but it is never stringified:
// the per-binding catch reads nothing from the thrown value, so the later
// valid dsh binding still renders.
test('a probeEnv throwing a null-prototype value still lets the later binding render', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [
    { id: 'azure-foundry', kind: 'azure-foundry', endpoint: 'https://proj.services.ai.azure.com', models: [{ id: 'm1', deployment: 'm1' }], auth: { mode: 'api-key' } },
    { id: 'deepseek-main', kind: 'deepseek', endpoint: '', models: [{ id: 'deepseek-v4-pro' }], auth: { mode: 'api-key', envKey: 'DEEPSEEK_API_KEY' } }
  ] }));
  const strategy = { agents: [
    { id: 'goose', enabled: true, model: 'm1', provider: 'azure-foundry', providerFallback: [], providerModels: {} },
    { id: 'dsh', enabled: true, model: 'deepseek-v4-pro', provider: 'deepseek-main', providerFallback: [], providerModels: {} }
  ] };
  const info = providerEnvExportInfo(strategy, { file, stateDir, probeEnv: (provider, args) => {
    if (provider.kind === 'azure-foundry') throw Object.create(null);
    return providerEnv(provider, args);
  } });
  assert.equal(info.skipped.length, 1, 'the first binding is skipped, not fatal');
  assert.equal(info.skipped[0].agent, 'goose');
  assert.equal(info.skipped[0].error, 'probe-failed', 'the configured render succeeded, so the probe failure is its own category');
  assert.ok(info.lines.some((l) => /^export DEEPSEEK_API_KEY=/.test(l)), 'the later valid dsh binding still renders');
  assert.ok(info.owned.has('DEEPSEEK_API_KEY'), 'the later valid dsh binding still owns its name');
});

// DSH1c-fix / codebuddy S1: redactPlan masks anything secret-shaped that
// reaches a warnings entry, not just change contents.
test('redactPlan maps warnings through redactSecrets', (t) => {
  const warnings = ['provider binding dsh -> p skipped (probe-failed); its env.sh exports were not written, token sk-abc123def4567890'];
  const redacted = redactPlan({ changes: [], warnings });
  assert.ok(!JSON.stringify(redacted).includes('sk-abc123def4567890'), 'the sk- token is masked');
  assert.ok(redacted.warnings[0].includes('sk-…7890'), 'the token is masked in place');
  assert.equal(redactPlan({ changes: [] }).warnings, undefined, 'a plan without warnings keeps no warnings key');
});

// DSH1b-fix3 / muse N1: a kind with no default endpoint (Tencent) has no
// stale default to match. A preserved empty `export CODEBUDDY_BASE_URL=`
// line — nothing writes a replacement — must survive the rewrite instead of
// comparing equal to an empty "default".
test('a preserved empty CODEBUDDY_BASE_URL line survives for a kind with no default endpoint', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'provider-env-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  process.env.AGENT2MIND_PROVIDERS = file;
  t.after(() => { delete process.env.AGENT2MIND_PROVIDERS; });
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [{ id: 'codebuddy-main', kind: 'tencent', endpoint: '', models: [{ id: 'hy3' }], auth: { mode: 'api-key' } }] }));
  const keyFile = providerKeyFile('codebuddy-main', { stateDir });
  fs.mkdirSync(path.dirname(keyFile), { recursive: true });
  fs.writeFileSync(keyFile, 'sentinel-codebuddy-key-value\n');
  fs.writeFileSync(path.join(STATE, 'env.sh'), [
    '# generated by agent2mind — edit in the dashboard, not by hand',
    'export CODEBUDDY_BASE_URL=',
    'export FOO="bar"'
  ].join('\n') + '\n');
  const strategy = { agents: [{ id: 'codebuddy', enabled: true, model: 'hy3', provider: 'codebuddy-main', providerFallback: [], providerModels: {} }] };
  const out = envFileContent(strategy);
  assert.match(out, /^export CODEBUDDY_BASE_URL=$/m, 'nothing replaces the line and the kind has no default, so the empty line is preserved');
  assert.match(out, /^export CODEBUDDY_API_KEY="\$\{CODEBUDDY_API_KEY-\$\(cat "/m, 'the key line is regenerated from the vault');
  assert.ok(!out.includes('sentinel-codebuddy-key-value'), 'the key value never appears in the rendered text');
});

test('verification reports missing credentials and unreachable endpoints honestly', async (t) => {
  const f = fixture(t);
  assert.equal((await verify('codex', f.target, { env: {} })).error, 'missing credential');
  fs.mkdirSync(path.join(f.target.statePath, 'providers'), { recursive: true });
  fs.writeFileSync(path.join(f.target.statePath, 'providers', 'test-provider.key'), 'test-key');
  const result = await verify('codex', f.target, { env: {},
    fetchImpl: async () => { throw new Error('offline'); } });
  assert.equal(result.ok, false);
  assert.equal(result.error, 'api_unreachable');
});

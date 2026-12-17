import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import {
  loadProviders, validateProvider, normalizeProvider, addProvider, updateProvider,
  providerById, removeProvider, bindProvider, unbindProvider, providerState, providerEnvExportInfo, providersFile,
  providerRouteId, saveProviders, saveTargets, loadTargets, saveModels, loadModels,
  saveBindings, loadBindings, migrateBindings, resolveBinding, resolveBindingRecords, targetPath, resolveProvider
} from '../src/provider-registry.mjs';
import {
  providerKeyFile, fingerprint, providerKeyInfo, readProviderKey, saveProviderKey,
  removeProviderKey, testProviderCredential, validateProviderKey, validateProviderRegistration
} from '../src/provider-vault.mjs';
import { canBind, codexProfile, gooseConfig, providerEnv, providerFlags, piSettings, piModels, opencodeConfig, providerConfigChanges } from '../src/provider-adapters.mjs';
import { foundryBaseUrl, foundryGooseEndpoint } from '../src/provider-kinds.mjs';
import { parseGooseConfig } from '../src/capacity.mjs';
import { which } from '../src/scan.mjs';
import { fleetJson, mergeFleet } from '../src/strategy.mjs';

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-provider-'));
}

function azure(overrides = {}) {
  return {
    id: 'azure-foundry',
    kind: 'azure-foundry',
    label: 'Azure AI Foundry',
    endpoint: 'https://example.services.ai.azure.com/api/projects/demo',
    apiVersion: 'v1',
    models: [{ id: 'gpt-5.6-sol', deployment: 'gpt-5.6-sol' }],
    auth: { mode: 'api-key', envKey: 'AZURE_FOUNDRY_API_KEY' },
    ...overrides
  };
}

test('only enabled resource-keyed Pi bindings retire the legacy shared Azure exports', (t) => {
  const dir = tempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const first = azure({ id: 'azure-first', endpoint: 'https://first.openai.azure.com/openai/v1' });
  const second = azure({ id: 'azure-second', endpoint: 'https://second.openai.azure.com' });
  const legacy = azure({ id: 'azure-legacy', endpoint: 'https://proxy.example/v1' });
  const sharedUrl = azure({ id: 'azure-shared-url', auth: { mode: 'api-key', envKey: 'AZURE_OPENAI_BASE_URL' } });
  saveProviders({ providers: [first, second, legacy, sharedUrl] }, { file });
  const pi = { id: 'pi', enabled: true, provider: first.id, providerFallback: [second.id] };
  const info = (...agents) => providerEnvExportInfo({ agents }, { file, stateDir: dir });
  assert.deepEqual(info(pi).retired, new Map([
    ['AZURE_OPENAI_BASE_URL', new Set(['https://first.openai.azure.com', second.endpoint])],
    ['AZURE_OPENAI_API_KEY', new Set([first, second].map((p) => `$(cat "${providerKeyFile(p.id, { stateDir: dir })}" 2>/dev/null)`))]
  ]));
  assert.equal(info({ ...pi, enabled: false }).retired.size, 0);
  assert.equal(info({ ...pi, provider: legacy.id, providerFallback: [] }).retired.size, 0);
  assert.equal(info({ ...pi, id: 'goose' }).retired.size, 0);
  assert.ok(info(pi).owned.has('AZURE_OPENAI_API_VERSION'));
  assert.ok(info(pi).lines.includes(
    `export AZURE_OPENAI_API_KEY_FIRST="$(cat "${providerKeyFile(first.id, { stateDir: dir })}" 2>/dev/null)"`
  ));

  // The env-key override lets a non-Pi binding render the same name.
  const goose = { id: 'goose', enabled: true, provider: sharedUrl.id };
  for (const agents of [[pi, goose], [goose, pi]]) {
    const { retired, owned, lines } = info(...agents);
    assert.equal(retired.has('AZURE_OPENAI_BASE_URL'), false);
    assert.ok(retired.has('AZURE_OPENAI_API_KEY'));
    assert.ok(owned.has('AZURE_OPENAI_BASE_URL'));
    assert.equal(lines.filter((line) => line.startsWith('export AZURE_OPENAI_BASE_URL=')).length, 1);
  }
});

test('provider id and key validation reject unsafe values', () => {
  assert.throws(() => validateProviderKey('short'), /length/);
  assert.throws(() => validateProviderKey('has space in key'), /whitespace/);
  assert.equal(validateProviderKey('  sk-test-1234567890  '), 'sk-test-1234567890');
  assert.throws(() => normalizeProvider(azure({ id: '../escape' })), /invalid provider/);
  assert.throws(() => normalizeProvider(azure({ kind: 'not-a-kind' })), /invalid provider/);
  assert.throws(() => normalizeProvider(azure({ endpoint: '' })), /endpoint is required/);
  assert.deepEqual(normalizeProvider(azure({ models: [] })).models, []);
  assert.throws(() => normalizeProvider(azure({ models: ['two words'] })), /one token/);
});

test('registry add, bind and remove use a temp file', () => {
  const dir = tempDir();
  const file = path.join(dir, 'providers.json');
  assert.deepEqual(loadProviders({ file }).providers, []);
  const added = addProvider(azure(), { file });
  assert.equal(added.id, 'azure-foundry');
  assert.equal(providerById('azure-foundry', { file }).kind, 'azure-foundry');
  assert.throws(() => addProvider(azure(), { file }), /already registered/);

  const strategy = { agents: [{ id: 'codex', model: 'gpt-5' }, { id: 'agy', model: 'gemini' }] };
  const bound = bindProvider(strategy, { agent: 'codex', provider: 'azure-foundry', model: 'gpt-5.6-sol' }, { file });
  const codex = bound.strategy.agents.find((a) => a.id === 'codex');
  assert.equal(codex.provider, 'azure-foundry');
  assert.equal(codex.providerModels['azure-foundry'], 'gpt-5.6-sol');
  assert.equal(bound.model, 'gpt-5.6-sol');
  assert.throws(() => bindProvider(strategy, { agent: 'agy', provider: 'azure-foundry' }, { file }), /no provider adapter|does not support/);
  assert.throws(() => bindProvider(strategy, { agent: 'codex', provider: 'azure-foundry', fallback: 'azure-foundry' }, { file }), /own fallback/);

  const emptyFile = path.join(tempDir(), 'providers.json');
  addProvider(azure({ id: 'empty-provider', models: [] }), { file: emptyFile });
  assert.throws(() => bindProvider(strategy, { agent: 'codex', provider: 'empty-provider' }, { file: emptyFile }), /no models yet/);

  assert.deepEqual(removeProvider('azure-foundry', { file }), []);
  assert.equal(providerById('azure-foundry', { file }), null);
});

test('vault stores 600, masks, fingerprints and never returns the key', () => {
  const dir = tempDir();
  const stateDir = path.join(dir, 'state');
  const key = 'azure-secret-key-1234567890';
  const saved = saveProviderKey('azure-foundry', key, { stateDir });
  assert.equal(saved.masked.includes(key), false);
  assert.equal(saved.fingerprint, fingerprint(key));
  const file = providerKeyFile('azure-foundry', { stateDir });
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(file, 'utf8').trim(), key);
  const info = providerKeyInfo('azure-foundry', { stateDir, envKey: 'NOT_SET', env: {} });
  assert.equal(info.found, true);
  assert.equal(info.fingerprint, fingerprint(key));
  assert.equal(JSON.stringify(info).includes(key), false);
  assert.equal(readProviderKey('azure-foundry', { stateDir, envKey: 'NOT_SET', env: {} }), key);
  assert.equal(readProviderKey('azure-foundry', { stateDir, envKey: 'AZURE_FOUNDRY_API_KEY', env: { AZURE_FOUNDRY_API_KEY: 'env-key-12345678' } }), 'env-key-12345678');
  assert.equal(removeProviderKey('azure-foundry', { stateDir }).removed, true);
  assert.equal(providerKeyInfo('azure-foundry', { stateDir, envKey: 'NOT_SET', env: {} }).found, false);
});

test('credential probe is read-only and does not echo the key', async () => {
  const provider = normalizeProvider(azure());
  let seen = null;
  const ok = await testProviderCredential(provider, 'azure-secret-key-1234567890', {
    fetchImpl: async (url, opts) => { seen = { url, headers: opts.headers }; return { ok: true, status: 200 }; }
  });
  assert.equal(ok.ok, true);
  assert.match(seen.url, /\/deployments\?api-version=v1$/);
  assert.equal(seen.headers['api-key'], 'azure-secret-key-1234567890');
  assert.equal(JSON.stringify(ok).includes('azure-secret-key'), false);

  const bad = await testProviderCredential(provider, 'azure-secret-key-1234567890', {
    fetchImpl: async () => ({ ok: false, status: 401 })
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'http_401');
  assert.equal(JSON.stringify(bad).includes('azure-secret-key'), false);
});

test('codex profile writes a provider block and a profile selector', () => {
  const provider = normalizeProvider(azure({
    id: 'azure-openai',
    kind: 'azure-openai',
    endpoint: 'https://example.openai.azure.com',
    apiVersion: '',
    auth: { mode: 'api-key' }
  }));
  const out = codexProfile(provider, { model: 'gpt-5.6-sol', home: '/tmp/a2m-home' });
  assert.equal(out.file, '/tmp/a2m-home/.codex/azure-openai.config.toml');
  assert.match(out.after, /model_provider = "azure-openai"/);
  assert.match(out.after, /base_url = "https:\/\/example.openai.azure.com\/openai"/);
  assert.match(out.after, /env_key = "A2M_AZURE_OPENAI_API_KEY"/);
  assert.match(out.after, /query_params = \{ api-version = "2025-04-01-preview" \}/);
  assert.deepEqual(providerFlags('codex', provider), ['--profile', 'azure-openai']);
});

test('goose config merges active_provider and preserves unrelated settings', () => {
  const provider = normalizeProvider(azure());
  const raw = [
    'GOOSE_MODE: auto',
    'providers:',
    '  openai:',
    '    enabled: true',
    '    model: gpt-x',
    'extensions:',
    '  developer:',
    '    enabled: true',
    ''
  ].join('\n');
  const out = gooseConfig(raw, provider, { model: 'gpt-5.6-sol', home: '/tmp/a2m-home' });
  assert.match(out.after, /^active_provider: azure_foundry$/m);
  assert.match(out.after, /  azure_foundry:\n    enabled: true\n    model: gpt-5.6-sol\n    configured: true/);
  assert.match(out.after, /extensions:\n  developer:\n    enabled: true/);
  assert.match(out.after, /  openai:\n    enabled: true/);
  assert.equal(out.gooseId, 'azure_foundry');

  const legacy = gooseConfig('GOOSE_PROVIDER: openai\nGOOSE_MODEL: gpt-x\n', provider, { model: 'gpt-5.6-sol' });
  assert.match(legacy.after, /^GOOSE_PROVIDER: azure_foundry$/m);
  assert.match(legacy.after, /^GOOSE_MODEL: gpt-5.6-sol$/m);
});

test('goose config parser reads new and legacy shapes without inventing values', () => {
  const current = parseGooseConfig([
    'active_provider: azure_foundry',
    'providers:',
    '  azure_foundry:',
    '    enabled: true',
    '    model: gpt-5.6-sol',
    '    configured: true'
  ].join('\n'));
  assert.equal(current.provider, 'azure_foundry');
  assert.equal(current.model, 'gpt-5.6-sol');

  const legacy = parseGooseConfig('GOOSE_PROVIDER: openrouter\nGOOSE_MODEL: qwen/qwen3-coder\n');
  assert.equal(legacy.provider, 'openrouter');
  assert.equal(legacy.model, 'qwen/qwen3-coder');

  const empty = parseGooseConfig('');
  assert.equal(empty.provider, null);
  assert.equal(empty.model, null);
});

test('registered Azure bindings own the per-id vault exports they render', (t) => {
  const stateDir = tempDir();
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
  const file = path.join(stateDir, 'providers.json');
  const first = addProvider(azure({ id: 'azure-openai-1', endpoint: 'https://first.openai.azure.com', auth: { mode: 'api-key' } }), { file });
  const second = addProvider(azure({ id: 'azure-foundry-2', endpoint: 'https://second.openai.azure.com', auth: { mode: 'api-key' } }), { file });
  for (const id of ['codex', 'opencode']) {
    const strategy = { agents: [{ id, enabled: true, provider: first.id, providerFallback: [second.id] }] };
    const { lines, owned, skipped } = providerEnvExportInfo(strategy, { file, stateDir });
    assert.deepEqual(skipped, []);
    assert.equal(owned.has('AZURE_FOUNDRY_API_KEY'), false);
    assert.deepEqual(lines.filter((line) => line.includes('$(cat ')), [
      `export A2M_AZURE_OPENAI_1_API_KEY="$(cat "${providerKeyFile(first.id, { stateDir })}" 2>/dev/null)"`,
      `export A2M_AZURE_FOUNDRY_2_API_KEY="$(cat "${providerKeyFile(second.id, { stateDir })}" 2>/dev/null)"`
    ]);
    assert.ok(owned.has('A2M_AZURE_OPENAI_1_API_KEY'));
    assert.ok(owned.has('A2M_AZURE_FOUNDRY_2_API_KEY'));
  }
});

test('provider env exports reference the vault file and never contain the key', () => {
  const dir = tempDir();
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  addProvider(azure(), { file });
  const strategy = {
    agents: [{
      id: 'goose', enabled: true, model: 'gpt-5.6-sol',
      provider: 'azure-foundry', providerFallback: [], providerModels: { 'azure-foundry': 'gpt-5.6-sol' }
    }]
  };
  const lines = providerEnvExportInfo(strategy, { file, stateDir }).lines;
  const body = lines.join('\n');
  assert.match(body, /export AZURE_FOUNDRY_ENDPOINT="\$\{AZURE_FOUNDRY_ENDPOINT-https:\/\/example/);
  assert.match(body, /export AZURE_FOUNDRY_API_KEY="\$\{AZURE_FOUNDRY_API_KEY-\$\(cat ".*azure-foundry\.key"/);
  assert.equal(body.includes('super-secret'), false);
  const env = providerEnv(normalizeProvider(azure()), { keyValue: 'super-secret', model: 'gpt-5.6-sol' });
  assert.equal(env.AZURE_FOUNDRY_API_KEY, 'super-secret');
  assert.equal(env.AZURE_FOUNDRY_MODEL, 'gpt-5.6-sol');
});

test('shared provider defaults preserve launch values and fall back to the first provider in bash', (t) => {
  const dir = tempDir();
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'providers.json');
  const first = addProvider(azure({ id: 'first', endpoint: 'https://first.example/v1' }), { file });
  const second = addProvider(azure({ id: 'second', endpoint: 'https://second.example/v1' }), { file });
  saveProviderKey(first.id, 'fixture-first-key', { stateDir: dir });
  saveProviderKey(second.id, 'fixture-second-key', { stateDir: dir });
  const model = 'model-\\}"`$value';
  const strategy = { agents: [
    { id: 'goose', enabled: true, provider: first.id, providerModels: { [first.id]: model } },
    { id: 'pi', enabled: true, provider: second.id, providerFallback: [first.id] }
  ] };
  const { lines, owned } = providerEnvExportInfo(strategy, { file, stateDir: dir });
  assert.equal(lines.filter((line) => line.startsWith('export AZURE_FOUNDRY_API_KEY=')).length, 2);
  assert.equal(lines.filter((line) => line.startsWith('export AZURE_FOUNDRY_ENDPOINT=')).length, 2);
  assert.ok(owned.has('AZURE_FOUNDRY_API_KEY'));
  assert.match(lines.join('\n'), /^export AZURE_OPENAI_API_KEY="\$\{AZURE_OPENAI_API_KEY-\$\(cat .*second\.key".*\)\}"$/m);
  assert.match(lines.join('\n'), /^export AZURE_OPENAI_BASE_URL="\$\{AZURE_OPENAI_BASE_URL-https:\/\/second\.example\/v1\}"$/m);

  const envFile = path.join(dir, 'env.sh');
  fs.writeFileSync(envFile, lines.join('\n') + '\n');
  const launch = providerEnv(first, { agentId: 'goose', keyValue: 'fixture-launch-key', model: 'launch-model' });
  for (const [variables, expected] of [
    [{}, ['fixture-first-key', first.endpoint, model]],
    [launch, ['fixture-launch-key', first.endpoint, 'launch-model']],
    [{ ...launch, AZURE_FOUNDRY_MODEL: '' }, ['fixture-launch-key', first.endpoint, '']]
  ]) {
    const result = spawnSync('bash', ['-ec',
      '. "$1"; printf "%s\\n" "$AZURE_FOUNDRY_API_KEY" "$AZURE_FOUNDRY_ENDPOINT" "$AZURE_FOUNDRY_MODEL"',
      'bash', envFile
    ], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir, ...variables } });
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, expected.join('\n') + '\n');
  }
});

test('provider state exposes masks and fingerprints but no secret', () => {
  const dir = tempDir();
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  addProvider(azure(), { file });
  const key = 'azure-secret-key-1234567890';
  saveProviderKey('azure-foundry', key, { stateDir });
  const strategy = { agents: [{ id: 'goose', provider: 'azure-foundry', providerFallback: [], providerModels: { 'azure-foundry': 'gpt-5.6-sol' } }] };
  const state = providerState(strategy, [], { file, stateDir, env: {} });
  const text = JSON.stringify(state);
  assert.equal(text.includes(key), false);
  assert.equal(state.providers[0].credential.fingerprint, fingerprint(key));
  assert.deepEqual(state.providers[0].agents, ['goose']);
  assert.equal(state.bindings.find((b) => b.agent === 'goose').provider, 'azure-foundry');
});

test('adapter support is explicit, not guessed', () => {
  const azureProvider = normalizeProvider(azure());
  assert.equal(canBind('goose', azureProvider).ok, true);
  assert.equal(canBind('codex', azureProvider).ok, true);
  assert.equal(canBind('agy', azureProvider).ok, false);
  assert.equal(canBind('pi', azureProvider).ok, true);
  assert.equal(canBind('opencode', azureProvider).ok, true);
  assert.equal(canBind('codex', 'native').ok, true);
  assert.equal(providersFile().endsWith(path.join('data', 'providers.json')), true);
});


test('fleet lanes carry provider fallbacks and drop them when native again', () => {
  const strategy = {
    agents: [{
      id: 'codex', lane: 'core implementation', model: 'gpt-5', enabled: true,
      baseFlags: '', extraFlags: '', modelFlag: '--model', effort: '',
      provider: 'native', providerFallback: ['azure-foundry'],
      providerModels: { 'azure-foundry': 'gpt-5.6-sol' }
    }],
    projects: { demo: { apply: true, agents: ['codex'] } },
    policy: { maxConcurrent: 3 }
  };
  const scan = {
    agents: [{ id: 'codex', lane: 'core implementation', ready: true, dispatchable: true }],
    projects: [{ name: 'demo', agentsUsed: ['codex'] }]
  };
  const fj = fleetJson(strategy, 'demo', scan);
  assert.equal(fj.lanes[0].provider, 'native');
  assert.deepEqual(fj.lanes[0].providerFallback, ['azure-foundry']);
  assert.equal(fj.lanes[0].providerModels['azure-foundry'], 'gpt-5.6-sol');

  const stale = JSON.stringify({ lanes: [{ agent: 'codex', provider: 'azure-foundry', providerFallback: ['azure-foundry'] }] });
  const native = { ...fj, lanes: [{ ...fj.lanes[0], provider: undefined, providerFallback: undefined, providerModels: undefined }] };
  delete native.lanes[0].provider;
  delete native.lanes[0].providerFallback;
  delete native.lanes[0].providerModels;
  const merged = mergeFleet(stale, native);
  assert.equal('provider' in merged.lanes[0], false);
  assert.equal('providerFallback' in merged.lanes[0], false);
});


test('openai provider gets a default Codex base URL and probe URL', async () => {
  const provider = normalizeProvider({ id: 'openai-main', kind: 'openai', models: ['gpt-6.1-sol'], auth: { mode: 'api-key' } });
  const out = codexProfile(provider, { model: 'gpt-6.1-sol', home: '/tmp/a2m-home' });
  assert.match(out.after, /base_url = "https:\/\/api.openai.com\/v1"/);
  let seen = '';
  const probe = await testProviderCredential(provider, 'sk-test-1234567890', {
    fetchImpl: async (url) => { seen = url; return { ok: true, status: 200 }; }
  });
  assert.equal(probe.ok, true);
  assert.equal(seen, 'https://api.openai.com/v1/models');
});

test('agent-project selects the fallback provider and masks the key', { skip: !which('codex') }, () => {
  const dir = tempDir();
  const project = path.join(dir, 'proj');
  const stateDir = path.join(dir, 'state');
  const providerFile = path.join(dir, 'providers.json');
  fs.mkdirSync(path.join(project, 'docs', 'agents'), { recursive: true });
  fs.mkdirSync(path.join(stateDir, 'providers'), { recursive: true });
  addProvider(azure({ id: 'azure-test', endpoint: 'https://example.services.ai.azure.com/api/projects/demo' }), { file: providerFile });
  saveProviderKey('azure-test', 'azure-secret-key-1234567890', { stateDir });
  fs.writeFileSync(path.join(project, 'docs', 'agents', 'fleet.json'), JSON.stringify({
    schema: 1,
    lanes: [{
      agent: 'codex', lane: 'core implementation', model: 'gpt-6.1-sol', flags: '',
      provider: 'native', providerFallback: ['azure-test'], providerModels: { 'azure-test': 'gpt-5.6-sol' }
    }],
    policy: {}
  }));
  fs.writeFileSync(path.join(project, 'task.md'), '# smoke task\n');
  const dispatcher = path.join(dir, 'dispatch');
  fs.writeFileSync(dispatcher, '#!/usr/bin/env bash\ncase "$1" in\n  codex) exit 0 ;;\n  *) exit 1 ;;\nesac\n', { mode: 0o755 });
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const r = spawnSync(process.execPath, [
    path.join(root, 'bin', 'agent-project'), project,
    '--brief', 'task.md', '--dispatcher', dispatcher, '--fallback', '--dry-run'
  ], {
    encoding: 'utf8',
    env: { ...process.env, AGENT2MIND_PROVIDERS: providerFile, AGENT2MIND_STATE: stateDir }
  });
  assert.equal(r.status, 0, r.stderr || r.stdout);
  const out = JSON.parse(r.stdout);
  assert.equal(out.provider.id, 'azure-test');
  assert.equal(out.provider.source, 'fallback');
  assert.match(out.flags, /--profile azure-test/);
  assert.equal(out.env.A2M_AZURE_TEST_API_KEY, '<from vault>');
  assert.equal(JSON.stringify(out).includes('azure-secret-key-1234567890'), false);
});


test('unbind removes the provider, fallback and model mapping', () => {
  const strategy = { agents: [{ id: 'codex', provider: 'azure-foundry', providerFallback: ['azure-foundry'], providerModels: { 'azure-foundry': 'gpt-5.6-sol' } }] };
  const out = unbindProvider(strategy, 'azure-foundry');
  assert.equal(out.changed, true);
  assert.equal(out.strategy.agents[0].provider, 'native');
  assert.deepEqual(out.strategy.agents[0].providerFallback, []);
  assert.deepEqual(out.strategy.agents[0].providerModels, {});
});


test('Foundry API version is optional and only passed when set', () => {
  const bare = normalizeProvider(azure({ apiVersion: '' }));
  const profile = codexProfile(bare, { model: 'gpt-5.6-sol', home: '/tmp/a2m-home' });
  assert.doesNotMatch(profile.after, /query_params/);
  assert.equal('AZURE_FOUNDRY_API_VERSION' in providerEnv(bare, { keyValue: 'k', model: 'gpt-5.6-sol' }), false);

  const versioned = normalizeProvider(azure());
  assert.equal(providerEnv(versioned, { keyValue: 'k', model: 'gpt-5.6-sol' }).AZURE_FOUNDRY_API_VERSION, 'v1');
  assert.match(codexProfile(versioned, { model: 'gpt-5.6-sol', home: '/tmp/a2m-home' }).after, /query_params/);
});


test('v1 endpoints omit api-version in Codex, Goose env and the probe', async () => {
  const provider = normalizeProvider(azure({
    id: 'azure-openai', kind: 'azure-openai',
    endpoint: 'https://example.openai.azure.com/openai/v1',
    apiVersion: '2025-04-01-preview',
    auth: { mode: 'api-key' }
  }));
  const profile = codexProfile(provider, { model: 'gpt-5.6-sol', home: '/tmp/a2m-home' });
  assert.doesNotMatch(profile.after, /query_params/);
  const env = providerEnv(provider, { keyValue: 'k', model: 'gpt-5.6-sol' });
  assert.equal('AZURE_OPENAI_API_VERSION' in env, false);
  let seen = '';
  await testProviderCredential(provider, 'sk-test-1234567890', {
    fetchImpl: async (url) => { seen = url; return { ok: true, status: 200 }; }
  });
  assert.equal(seen, 'https://example.openai.azure.com/openai/v1/models');
});


test('Foundry v1 resource endpoints normalize for Goose and Codex', () => {
  const endpoint = 'https://example.services.ai.azure.com/openai/v1';
  assert.equal(foundryGooseEndpoint(endpoint), 'https://example.services.ai.azure.com');
  assert.equal(foundryBaseUrl('https://example.services.ai.azure.com'), 'https://example.services.ai.azure.com/openai/v1');
  const provider = normalizeProvider(azure({ kind: 'azure-foundry', endpoint, apiVersion: '' }));
  const env = providerEnv(provider, { keyValue: 'k', model: 'gpt-6-luna' });
  assert.equal(env.AZURE_FOUNDRY_ENDPOINT, 'https://example.services.ai.azure.com');
  const profile = codexProfile(provider, { model: 'gpt-6-luna', home: '/tmp/a2m-home' });
  assert.match(profile.after, /base_url = "https:\/\/example.services.ai.azure.com\/openai\/v1"/);
  assert.doesNotMatch(profile.after, /query_params/);
});


test('Foundry probe falls back to a Responses call for a typed deployment', async () => {
  const provider = normalizeProvider(azure({
    kind: 'azure-foundry',
    endpoint: 'https://example.services.ai.azure.com/openai/v1',
    apiVersion: '',
    models: [{ id: 'gpt-6-luna' }]
  }));
  const calls = [];
  const out = await testProviderCredential(provider, 'foundry-key', {
    fetchImpl: async (url, opts) => {
      calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body });
      if (opts.method === 'POST') return { ok: true, status: 200 };
      return { ok: false, status: 404 };
    }
  });
  assert.equal(out.ok, true);
  assert.equal(out.method, 'responses');
  assert.equal(calls[1].method, 'POST');
  assert.match(calls[1].url, /\/openai\/v1\/responses$/);
  // Azure rejects a JSON body without content-type, and the Responses API
  // rejects max_output_tokens below 16 — either made a valid key fail.
  assert.equal(calls[1].headers['content-type'], 'application/json');
  assert.ok(JSON.parse(calls[1].body).max_output_tokens >= 16);
});

test('provider id routes do not swallow the generic /api/providers/discover', () => {
  // Regression: the form's "Test key & fetch models" posts to
  // /api/providers/discover, which also ends with /discover and used to parse
  // as an empty id → "provider not registered".
  assert.equal(providerRouteId('/api/providers/discover', 'discover'), null);
  assert.equal(providerRouteId('/api/providers/azure-foundry/discover', 'discover'), 'azure-foundry');
  assert.equal(providerRouteId('/api/providers/azure-foundry/key', 'key'), 'azure-foundry');
  assert.equal(providerRouteId('/api/providers/azure-foundry/test', 'test'), 'azure-foundry');
  assert.equal(providerRouteId('/api/providers/a/b/test', 'test'), null);
  assert.equal(providerRouteId('/api/providers/%E0%A4%A/test', 'test'), null);
  assert.equal(providerRouteId('/api/providers', 'test'), null);
});


test('Pi and OpenCode can use a Foundry resource deployment', () => {
  const provider = normalizeProvider(azure({
    endpoint: 'https://example.services.ai.azure.com/openai/v1',
    apiVersion: '',
    models: [{ id: 'gpt-6-luna' }]
  }));

  const settings = JSON.parse(piSettings(JSON.stringify({
    lastChangelogVersion: '1.3.0',
    defaultProvider: 'openrouter',
    defaultModel: 'old/model'
  }), provider, { model: 'gpt-6-luna' }).after);
  assert.equal(settings.defaultProvider, 'azure-example');
  assert.equal(settings.defaultModel, 'gpt-6-luna');
  assert.equal(settings.lastChangelogVersion, '1.3.0');

  const models = JSON.parse(piModels('', provider, { model: 'gpt-6-luna', home: '/tmp/pi-home' }).after);
  assert.equal(models.providers['azure-example'].baseUrl, 'https://example.services.ai.azure.com');
  assert.equal(models.providers['azure-example'].apiKey, '$AZURE_OPENAI_API_KEY_EXAMPLE');
  assert.deepEqual(models.providers['azure-example'].models, [
    { id: 'gpt-6-luna', name: 'gpt-6-luna', api: 'azure-openai-responses' }
  ]);

  const opencode = JSON.parse(opencodeConfig(JSON.stringify({ mcp: { servers: { x: 1 } } }), provider, {
    model: 'gpt-6-luna', home: '/tmp/opencode-home'
  }).after);
  assert.deepEqual(opencode.mcp, { servers: { x: 1 } });
  assert.equal(opencode.provider['azure-foundry'].options.baseURL, 'https://example.services.ai.azure.com/openai/v1');
  assert.equal(opencode.provider['azure-foundry'].options.apiKey, '{env:A2M_AZURE_FOUNDRY_API_KEY}');
  assert.equal(opencode.provider['azure-foundry'].models['gpt-6-luna'].name, 'gpt-6-luna');
  assert.equal(opencode.model, 'azure-foundry/gpt-6-luna');
});

test('Pi exports the per-resource key variable and no shared base URL', () => {
  const provider = normalizeProvider(azure({
    endpoint: 'https://example.services.ai.azure.com/openai/v1',
    apiVersion: '',
    models: [{ id: 'gpt-6-luna' }]
  }));
  const env = providerEnv(provider, { keyValue: 'test-key-1234567890', model: 'gpt-6-luna', agentId: 'pi' });
  // Pi 1.10.0 gives a shared AZURE_OPENAI_BASE_URL precedence over the selected
  // provider's models.json baseUrl, so a resource-keyed launch exports only the
  // per-resource key variable (the endpoint lives in models.json).
  assert.equal('AZURE_OPENAI_BASE_URL' in env, false);
  assert.equal('AZURE_OPENAI_API_KEY' in env, false);
  assert.equal(env.AZURE_OPENAI_API_KEY_EXAMPLE, 'test-key-1234567890');
  assert.equal(env.AZURE_FOUNDRY_API_KEY, 'test-key-1234567890');
  assert.equal(env.AZURE_FOUNDRY_ENDPOINT, 'https://example.services.ai.azure.com');
});


test('Aider owns only its config and leaves a missing file empty', () => {
  const home = '/target/account';
  for (const raw of [null, 'set-env:\n  - AZURE_API_VERSION=old\n']) {
    const changes = providerConfigChanges('aider', azure(), { home, readFile(file) {
      assert.equal(file, path.join(home, '.aider.conf.yml'));
      return raw;
    } });
    assert.deepEqual(changes, [{ file: path.join(home, '.aider.conf.yml'), kind: 'aider config', before: raw ?? '', after: '' }]);
  }
});

test('providerConfigChanges returns every file a bound agent owns', () => {
  const provider = normalizeProvider(azure({
    endpoint: 'https://example.services.ai.azure.com/openai/v1',
    apiVersion: '',
    models: [{ id: 'gpt-6-luna' }]
  }));
  const pi = providerConfigChanges('pi', provider, { model: 'gpt-6-luna', home: '/tmp/a2m-pi' });
  assert.equal(pi.length, 2);
  assert.match(pi[0].file, /\.pi\/agent\/settings\.json$/);
  assert.match(pi[1].file, /\.pi\/agent\/models\.json$/);
  assert.match(pi[1].after, /azure-openai-responses/);
  const opencode = providerConfigChanges('opencode', provider, { model: 'gpt-6-luna', home: '/tmp/a2m-oc' });
  assert.equal(opencode.length, 1);
  assert.match(opencode[0].file, /\.config\/opencode\/opencode\.json$/);
  assert.match(opencode[0].after, /azure-foundry\/gpt-6-luna/);
});


test('Pi and OpenCode write the model selected in the binding', () => {
  const provider = normalizeProvider(azure({
    endpoint: 'https://example.services.ai.azure.com/openai/v1',
    apiVersion: '',
    models: [{ id: 'deployment-a' }, { id: 'deployment-b' }]
  }));

  const pi = JSON.parse(piModels('', provider, { model: 'deployment-b', home: '/tmp/a2m-pi' }).after);
  assert.deepEqual(pi.providers['azure-example'].models.map((m) => m.id), ['deployment-b']);
  assert.equal(JSON.parse(piSettings('', provider, { model: 'deployment-b' }).after).defaultModel, 'deployment-b');

  const opencode = JSON.parse(opencodeConfig('', provider, { model: 'deployment-b', home: '/tmp/a2m-oc' }).after);
  assert.equal(opencode.model, 'azure-foundry/deployment-b');
  assert.deepEqual(Object.keys(opencode.provider['azure-foundry'].models), ['deployment-b']);
});


test('registry entities round-trip and provider updates preserve them', () => {
  const home = tempDir();
  const file = path.join(home, 'providers.json');
  const options = { file };
  addProvider(azure(), options);
  const target = { id: 'other', account: 'other', home, providersPath: file,
    statePath: path.join(home, 'state'), appliesItself: false };
  saveTargets([target], options);
  const model = { id: 'model-a', providerId: 'azure-foundry', deployment: 'deployment-a',
    wireApi: 'responses', source: 'manual', verifiedAt: null };
  saveModels([model], options);
  const binding = { agent: 'codex', target: 'other', mode: 'provider',
    providerId: 'azure-foundry', modelId: 'model-a', fallback: [] };
  saveBindings([binding], options);
  addProvider({ id: 'openai-main', kind: 'openai' }, options);
  assert.deepEqual(loadTargets(options), [target]);
  assert.deepEqual(loadModels(options), [model]);
  assert.deepEqual(loadBindings(options), [binding]);
  const resolved = resolveProvider({}, 'codex', { ...options, target: 'other' });
  assert.equal(resolved.home, home);
  assert.equal(resolved.model, 'deployment-a');
  assert.equal(resolveBinding({}, 'codex', { ...options, target: 'other' }).resolvedTarget.home, home);
  assert.throws(() => targetPath(target, '../escape'), /escapes/);
  assert.throws(() => saveTargets([{ ...target, statePath: '/outside' }], options), /escapes/);
  assert.throws(() => resolveBinding({}, 'codex', { ...options, target: 'missing' }), /unknown target/);
  assert.throws(() => resolveBindingRecords(binding, { ...target, id: 'wrong' }, loadProviders(options)), /mismatch/);
});

test('legacy binding migration is pure, idempotent and preserves explicit pairs', () => {
  const file = path.join(tempDir(), 'providers.json');
  addProvider(azure(), { file });
  const strategy = { agents: [{ id: 'codex', model: 'native-model', provider: 'azure-foundry',
    providerModels: { 'azure-foundry': 'gpt-5.6-sol' }, providerFallback: [] }] };
  const before = JSON.stringify(strategy);
  const migrated = migrateBindings(strategy);
  assert.equal(JSON.stringify(strategy), before);
  assert.deepEqual(migrateBindings(migrated), migrated);
  assert.equal(resolveBinding(strategy, 'codex', { file }).modelId, 'gpt-5.6-sol');
  assert.equal(resolveProvider(strategy, 'codex', { file }).model, 'gpt-5.6-sol');
  assert.equal(resolveProvider(migrated, 'codex', { file }).model, 'gpt-5.6-sol');
  const native = { agent: 'codex', target: 'default', mode: 'native', providerId: null, modelId: null, fallback: [] };
  assert.deepEqual(migrateBindings({ ...strategy, bindings: [native] }).bindings, [native]);
});

test('exported normalizeBinding validates and deduplicates fallback', async () => {
  const { normalizeBinding } = await import('../src/provider-registry.mjs');
  const binding = { agent: 'codex', target: 'default', mode: 'provider', providerId: 'azure-main', fallback: ['other', 'other'] };
  assert.deepEqual(normalizeBinding(binding), { ...binding, modelId: null, fallback: ['other'] });
  assert.throws(() => normalizeBinding({ ...binding, providerId: '' }), /providerId/);
});

test('record resolution accepts migrated legacy deployment ids without mutating registry', () => {
  const strategy = migrateBindings({ agents: [{ id: 'codex', provider: 'azure-main', providerModels: { 'azure-main': 'typed-deployment' } }] });
  const registry = { providers: [azure({ id: 'azure-main', wireApi: 'chat' })], models: [] };
  const before = JSON.stringify(registry);
  const result = resolveBindingRecords(strategy.bindings[0], { id: 'default', account: 'operator', home: '/target/home' }, registry);
  assert.equal(result.model.deployment, 'typed-deployment');
  assert.equal(result.model.wireApi, 'chat');
  assert.equal(JSON.stringify(registry), before);
  assert.throws(() => resolveBindingRecords({ ...strategy.bindings[0], target: 'other' }, { id: 'other', account: 'operator', home: '/target/home' }, registry), /unknown model/);
});


test('registration metadata round-trips and status includes CLI and keyless gateways', () => {
  const stateDir = tempDir();
  const file = path.join(stateDir, 'providers.json');
  const validation = { ok: true, status: 'accepted', method: 'browser', validatedAt: '2026-11-21T00:00:00.000Z', detail: 'Live check passed' };
  const p = addProvider({ id: 'browser-key', kind: 'openai', registrationMethod: 'browser', validation }, { file });
  assert.deepEqual(p.validation, validation);
  assert.deepEqual(updateProvider(p.id, { label: 'Renamed' }, { file }).validation, validation);
  assert.equal(updateProvider(p.id, { endpoint: 'https://different.example/v1' }, { file }).validation, undefined);
  updateProvider(p.id, { validation }, { file });
  addProvider({ id: 'local-gateway', kind: 'custom-openai', endpoint: 'http://localhost:8080/v1', registrationMethod: 'endpoint', auth: { mode: 'none' } }, { file });
  addProvider(azure({ id: 'cli-azure', models: [], auth: { mode: 'azure-cli' } }), { file });
  addProvider({ id: 'unverified', kind: 'openai', models: ['model'] }, { file });
  addProvider({ id: 'empty-provider', kind: 'openai' }, { file });
  const state = providerState({ agents: [] }, {}, { file, stateDir, env: {} });
  assert.deepEqual(state.providers.map((p) => p.validationStatus), ['accepted', 'accepted', 'accepted', 'registered', 'needs-setup']);
  assert.ok(!state.checks.missingCredential.includes('local-gateway'));
  assert.throws(() => normalizeProvider({ id: 'invalid-method', kind: 'openai', registrationMethod: 'unknown' }), /registrationMethod/);
  assert.throws(() => normalizeProvider({ id: 'invalid-result', kind: 'openai', validation: { ok: 'true' } }), /validation/);
});

test('live credential probes cover Go, SumoPod and unauthenticated custom endpoints', async () => {
  for (const [provider, expected] of [
    [{ kind: 'opencode-go' }, 'https://opencode.ai/inference/go/v1/models'],
    [{ kind: 'sumopod' }, 'https://ai.sumopod.com/v1/models'],
    [{ kind: 'sumopod', endpoint: 'https://ai.sumopod.com' }, 'https://ai.sumopod.com/v1/models'],
    [{ kind: 'custom-openai', endpoint: 'http://localhost:8080/v1', auth: { mode: 'none' } }, 'http://localhost:8080/v1/models']
  ]) {
    const calls = [];
    const result = await testProviderCredential(provider, provider.auth?.mode === 'none' ? '' : 'test-secret', {
      fetchImpl: async (url, options) => { calls.push({ url, options }); return { ok: true, status: 200 }; }
    });
    assert.equal(result.ok, true);
    assert.equal(calls[0].url, expected);
    assert.equal(calls[0].options.method, 'GET');
    if (provider.auth?.mode === 'none') assert.deepEqual(calls[0].options.headers, {});
    else assert.equal(calls[0].options.headers.authorization, 'Bearer test-secret');
  }
});

test('all registration methods validate structure, effective secrets, failures and app-managed auth', async () => {
  const stateDir = tempDir();
  saveProviderKey('shell-key', 'vault-secret', { stateDir });
  const provider = { id: 'shell-key', kind: 'openai' };
  for (const method of ['api-key', 'browser', 'endpoint', 'cli']) {
    let auth;
    const out = await validateProviderRegistration(provider, { method, stateDir, env: {}, fetchImpl: async (_url, options) => {
      auth = options.headers.authorization; return { ok: true, status: 200 };
    } });
    assert.equal(auth, 'Bearer vault-secret');
    assert.equal(out.valid, true);
    assert.equal(out.status, 'accepted');
    assert.equal(out.method, method);
    assert.ok(Date.parse(out.validatedAt));
    assert.doesNotMatch(JSON.stringify(out), /vault-secret/);
  }
  const rejected = await validateProviderRegistration(provider, { key: 'rejected-secret', stateDir, env: {}, fetchImpl: async () => ({ ok: false, status: 401 }) });
  assert.equal(rejected.ok, false);
  assert.equal(rejected.status, 'invalid');
  assert.match(rejected.detail, /key rejected/);
  const cli = await validateProviderRegistration(azure({ auth: { mode: 'azure-cli' } }), { method: 'cli', stateDir, env: {}, fetchImpl: () => assert.fail('app-managed CLI does not probe with a key') });
  assert.equal(cli.valid, true);
  assert.match(cli.detail, /app-managed/);
  const local = { id: 'local-endpoint', kind: 'custom-openai', endpoint: 'http://localhost:8000/v1', auth: { mode: 'none' } };
  assert.equal((await validateProviderRegistration(local, { method: 'endpoint', stateDir, env: {} })).valid, true);
  assert.equal((await validateProviderRegistration({ ...local, endpoint: 'file:///etc/passwd' }, { method: 'endpoint', stateDir, env: {} })).valid, false);
  assert.equal((await validateProviderRegistration(local, { method: 'unknown', stateDir, env: {} })).valid, false);
  assert.equal((await validateProviderRegistration({ ...provider, id: 'missing-key' }, { method: 'endpoint', stateDir, env: {} })).valid, false);
});


test('provider support research caches documentation by agent and provider kind and fails closed', async () => {
  const { researchProviderSupport } = await import('../src/research.mjs');
  let calls = 0;
  const mcpCallImpl = async (name, args, options) => {
    calls++;
    assert.equal(options.timeoutMs, 123);
    if (name === 'resolve-library-id') {
      assert.equal(args.libraryName, 'research-cli');
      return { result: { content: [{ type: 'text', text: 'Title: Research AI CLI\nContext7-compatible library ID: /example/cli\nDescription: Coding agent' }] } };
    }
    assert.equal(args.query, 'research-cli openai provider configuration base_url api_key');
    return { result: { content: [{ type: 'text', text: 'Source: https://example.test/providers\n' + 'Provider configuration '.repeat(30) }] } };
  };
  const result = await researchProviderSupport({ id: 'research-cli' }, { kind: 'openai' }, { timeoutMs: 123, mcpCallImpl });
  assert.equal(result.ok, true);
  assert.equal(result.source, 'context7');
  assert.equal(result.libraryId, '/example/cli');
  assert.equal(result.docs, 'https://example.test/providers');
  assert.equal(result.excerpt.length, 280);
  assert.ok(result.checkedAt);
  assert.deepEqual(await researchProviderSupport({ id: 'research-cli' }, { kind: 'openai' }, { mcpCallImpl }), result);
  assert.equal(calls, 2);
  const failed = await researchProviderSupport({ id: 'offline-cli' }, { kind: 'openai' }, { mcpCallImpl: async () => { throw new Error('offline'); } });
  assert.equal(failed.ok, false);
  assert.equal(failed.source, 'context7');
  assert.equal(failed.error, 'offline');
  const absent = await researchProviderSupport({ id: 'unknown-cli' }, { kind: 'openai' }, { mcpCallImpl: async () => ({}) });
  assert.equal(absent.ok, false);
  assert.equal(absent.source, 'none');
});

test('provider location persists as region or coordinates, reaches the geo snapshot and can be cleared', async () => {
  const { buildGeoSnapshot } = await import('../src/geo.mjs');
  const dir = tempDir();
  const file = path.join(dir, 'providers.json');
  const cacheFile = path.join(dir, 'geo-cache.json');
  addProvider(azure({ id: 'az', endpoint: 'https://custom.services.ai.azure.com/openai/v1', region: 'southeastasia' }), { file });
  addProvider(azure({ id: 'gw', kind: 'custom-openai', endpoint: 'https://gw.example.com/v1', geo: { lat: -6.2, lon: 106.85, label: 'Jakarta' } }), { file });
  const snap = buildGeoSnapshot({ providers: loadProviders({ file }).providers, host: { hostname: 'h' }, file: cacheFile });
  const at = (id) => snap.endpoints.find((e) => e.id === id);
  assert.equal(at('az').status, 'known');
  assert.equal(at('az').lat, 1.35);
  assert.equal(at('gw').location, 'Jakarta');

  assert.throws(() => normalizeProvider(azure({ region: 'atlantis' })), /region must be a known cloud region/);
  assert.throws(() => normalizeProvider(azure({ geo: { lat: 99, lon: 0 } })), /geo must be/);

  // The server sends region '' and geo null to clear a saved location.
  updateProvider('az', { region: '', geo: null }, { file });
  assert.equal('region' in providerById('az', { file }) , false);
});

// Review (kimi B2): a catalog value that starts with `$(` must not be trusted as a vault reference.
test('provider exports escape a catalog value that looks like a command substitution', () => {
  const dir = tempDir();
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  const marker = path.join(dir, 'pwned');
  const evil = `$(touch ${marker})`;
  addProvider(azure({ models: [{ id: 'm1', deployment: evil }] }), { file });
  const strategy = { agents: [{ id: 'goose', enabled: true, model: 'm1', provider: 'azure-foundry', providerFallback: [], providerModels: { 'azure-foundry': evil } }] };
  const lines = providerEnvExportInfo(strategy, { file, stateDir }).lines;
  assert.ok(lines.some((l) => /^export AZURE_FOUNDRY_API_KEY="\$\{AZURE_FOUNDRY_API_KEY-\$\(cat ".*azure-foundry\.key" 2>\/dev\/null\)\}"$/.test(l)), 'the real key reference stays a reference');
  const envFile = path.join(dir, 'env.sh');
  fs.writeFileSync(envFile, lines.join('\n') + '\n');
  const r = spawnSync('bash', ['-c', `. "${envFile}"; printf %s "$AZURE_FOUNDRY_MODEL"`], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir } });
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(marker), false, 'sourcing must not run the catalog value');
  assert.ok(lines.join('\n').includes('\\$(touch'), lines.join('\n'));
});

// Review (kimi r3 B1): a catalog value equal to the exact vault reference must still be escaped.
test('a catalog value equal to the vault reference is escaped, not trusted', () => {
  const dir = tempDir();
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  const forged = `$(cat "${path.join(stateDir, 'providers', 'azure-foundry.key')}" 2>/dev/null)`;
  addProvider(azure({ models: [{ id: 'm1', deployment: forged }] }), { file });
  const strategy = { agents: [{ id: 'goose', enabled: true, model: 'm1', provider: 'azure-foundry', providerFallback: [], providerModels: { 'azure-foundry': forged } }] };
  const lines = providerEnvExportInfo(strategy, { file, stateDir }).lines;
  const key = lines.filter((l) => l.startsWith('export AZURE_FOUNDRY_API_KEY='));
  assert.equal(key.length, 1);
  assert.match(key[0], /^export AZURE_FOUNDRY_API_KEY="\$\{AZURE_FOUNDRY_API_KEY-\$\(cat ".*azure-foundry\.key" 2>\/dev\/null\)\}"$/);
  const others = lines.filter((l) => !l.startsWith('export AZURE_FOUNDRY_API_KEY=') && l.includes('azure-foundry.key'));
  assert.ok(others.length > 0, 'the forged value is exported somewhere');
  for (const l of others) assert.ok(l.includes('\\$(cat'), `escaped: ${l}`);
  fs.mkdirSync(path.join(stateDir, 'providers'), { recursive: true });
  fs.writeFileSync(path.join(stateDir, 'providers', 'azure-foundry.key'), 'super-secret\n');
  const envFile = path.join(dir, 'env.sh');
  fs.writeFileSync(envFile, lines.join('\n') + '\n');
  const r = spawnSync('bash', ['-c', `. "${envFile}"; env`], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: dir } });
  const leaked = r.stdout.split('\n').filter((l) => l.includes('super-secret') && !l.startsWith('AZURE_FOUNDRY_API_KEY='));
  assert.deepEqual(leaked, [], 'the key reaches only the key variable');
});

// Review (dsh r4 E1/E2): a CR/LF value or an invalid export name never becomes an env.sh line.
test('provider exports drop values with line breaks and invalid export names', () => {
  const dir = tempDir();
  const file = path.join(dir, 'providers.json');
  const stateDir = path.join(dir, 'state');
  addProvider(azure({ models: [{ id: 'm1', deployment: 'ok\nexport EVIL=$(id)' }] }), { file });
  const strategy = { agents: [{ id: 'goose', enabled: true, model: 'm1', provider: 'azure-foundry', providerFallback: [], providerModels: { 'azure-foundry': 'ok\nexport EVIL=$(id)' } }] };
  const lines = providerEnvExportInfo(strategy, { file, stateDir }).lines;
  assert.ok(lines.every((l) => !/[\r\n]/.test(l)), lines.join(' | '));
  assert.ok(!lines.join('\n').includes('EVIL'), lines.join(' | '));
  // An envKey that slipped past save-time validation (hand-edited providers.json) is re-checked on export.
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  raw.providers[0].models = [{ id: 'm1', deployment: 'm1' }];
  raw.providers[0].auth.envKey = 'A$(touch /tmp/a2m-envkey-pwned)';
  fs.writeFileSync(file, JSON.stringify(raw));
  const strategy2 = { agents: [{ id: 'goose', enabled: true, model: 'm1', provider: 'azure-foundry', providerFallback: [], providerModels: { 'azure-foundry': 'm1' } }] };
  const lines2 = providerEnvExportInfo(strategy2, { file, stateDir }).lines;
  assert.ok(lines2.every((l) => /^export [A-Z_][A-Z0-9_]*="/.test(l)), lines2.join(' | '));
  assert.ok(!lines2.join('\n').includes('touch'), lines2.join(' | '));
});

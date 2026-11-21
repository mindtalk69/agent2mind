import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  migrateBindings as migrateStrategyBindings, loadProviders, saveProviders,
  saveBindings, resolveBinding
} from '../src/provider-registry.mjs';
import { plan } from '../src/provider-apply.mjs';

function fixture(t, name = 'default') {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'migration-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const file = path.join(home, 'providers.json');
  const target = { id: name, account: os.userInfo().username, home,
    providersPath: file, statePath: path.join(home, 'state'), appliesItself: true };
  // A legacy registry has no version or separate model catalog.
  fs.writeFileSync(file, JSON.stringify({ providers: [
    { id: 'primary', kind: 'openai', endpoint: 'https://api.openai.com', models: [{ id: 'deployment-a' }] },
    { id: 'backup', kind: 'openai', endpoint: 'https://api.openai.com/v1', models: [{ id: 'deployment-b' }] }
  ] }));
  return { home, file, target };
}

const legacy = () => ({ schema: 1, agents: [
  { id: 'codex', enabled: true, model: 'native-model', provider: 'primary',
    providerFallback: ['backup'], providerModels: { primary: 'deployment-a', backup: 'deployment-b' } },
  { id: 'pi', enabled: true, provider: 'native', model: 'native-pi' }
] });

function uniquePairs(bindings) {
  assert.equal(new Set(bindings.map((b) => JSON.stringify([b.agent, b.target]))).size, bindings.length);
}

test('legacy migration and registry re-runs retain identical unique default bindings and plans', (t) => {
  const { file, target } = fixture(t);
  const original = legacy();
  const before = structuredClone(original);
  let strategy = migrateStrategyBindings(original);
  assert.deepEqual(original, before);
  assert.deepEqual(strategy.bindings, [
    { agent: 'codex', target: 'default', mode: 'provider', providerId: 'primary', modelId: 'deployment-a', fallback: ['backup'] },
    { agent: 'pi', target: 'default', mode: 'native', providerId: null, modelId: 'native-pi', fallback: [] }
  ]);
  const expected = structuredClone(strategy);
  const preview = plan({ targets: [target], agents: strategy.agents, bindings: strategy.bindings, file });
  assert.deepEqual(preview.findings, []);
  assert.equal(preview.targets[0].changes.length, 2); // primary and fallback Codex profiles
  const legacyBytes = fs.readFileSync(file, 'utf8');
  for (let run = 0; run < 4; run++) {
    strategy = migrateStrategyBindings(strategy);
    assert.deepEqual(strategy, expected);
    uniquePairs(strategy.bindings);
    assert.equal(loadProviders({ file }).version, 1);
    assert.equal(fs.readFileSync(file, 'utf8'), legacyBytes); // load and plan never migrate on disk
    assert.equal(resolveBinding(strategy, 'codex', { file }).modelId, 'deployment-a');
    assert.deepEqual(plan({ targets: [target], agents: strategy.agents, bindings: strategy.bindings, file }), preview);
  }
  // Persist/reload migration output as an operator would on subsequent registry runs.
  for (let run = 0; run < 3; run++) {
    saveBindings(strategy.bindings, { file, backup: false });
    const registry = loadProviders({ file });
    assert.equal(registry.version, 1);
    assert.deepEqual(registry.bindings, expected.bindings);
    uniquePairs(registry.bindings);
    assert.deepEqual(plan({ targets: [target], agents: strategy.agents, file }), preview);
  }
});

for (const mode of ['native', 'provider']) {
  test(`repeated migration preserves an explicit ${mode} pair over conflicting legacy fields`, (t) => {
    const { file, target } = fixture(t);
    const explicit = { agent: 'codex', target: 'default', mode,
      providerId: mode === 'provider' ? 'backup' : null,
      modelId: mode === 'provider' ? 'deployment-b' : 'explicit-native', fallback: [] };
    let strategy = { ...legacy(), bindings: [explicit] };
    for (let run = 0; run < 4; run++) {
      strategy = migrateStrategyBindings(strategy);
      uniquePairs(strategy.bindings);
      assert.equal(strategy.bindings.length, 2);
      assert.deepEqual(strategy.bindings[0], explicit);
      saveBindings(strategy.bindings, { file, backup: false });
      assert.deepEqual(resolveBinding({}, 'codex', { file }), { ...explicit, resolvedTarget: resolveBinding(strategy, 'codex', { file }).resolvedTarget });
      assert.deepEqual(plan({ targets: [target], agents: strategy.agents, file }).findings, []);
    }
  });
}

test('two isolated checkout registries share version/schema behavior and resolve their own targets', (t) => {
  const fixtures = [fixture(t, 'default'), fixture(t, 'orca')];
  for (const { file, target, home } of fixtures) {
    const strategy = migrateStrategyBindings(legacy());
    const binding = { ...strategy.bindings[0], target: target.id, fallback: [] };
    const registry = { ...loadProviders({ file }), targets: [target], bindings: [binding],
      models: [{ id: 'deployment-a', providerId: 'primary', deployment: 'deployment-a', wireApi: 'responses' }] };
    for (let run = 0; run < 3; run++) {
      saveProviders(registry, { file, backup: false });
      const loaded = loadProviders({ file });
      assert.equal(loaded.version, 1);
      assert.equal(migrateStrategyBindings(strategy).schema, 1);
      assert.deepEqual(loaded.bindings, [binding]);
      uniquePairs(loaded.bindings);
      assert.equal(resolveBinding({}, 'codex', { target: target.id, file }).resolvedTarget.home, home);
      const preview = plan({ targets: [target], agents: ['codex'], file });
      assert.deepEqual(preview.findings, []);
      assert.deepEqual(preview.pending, []);
      assert.equal(preview.targets[0].changes.length, 1);
      assert.ok(preview.targets[0].changes[0].file.startsWith(home + path.sep));
    }
  }
});

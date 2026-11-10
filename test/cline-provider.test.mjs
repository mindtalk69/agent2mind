import test from 'node:test';
import assert from 'node:assert/strict';
import { canBind, clineConfig, clineProviderId, providerConfigChange, providerEnv, providerFlags } from '../src/provider-adapters.mjs';

test('Cline maps provider kinds to its own ids', () => {
  assert.equal(clineProviderId({ kind: 'opencode-go' }), 'openai-native');
  assert.equal(clineProviderId({ kind: 'sumopod' }), 'openai-native');
  assert.equal(clineProviderId({ kind: 'openrouter' }), 'openrouter');
  assert.equal(clineProviderId({ kind: 'anthropic' }), 'anthropic');
  assert.deepEqual(providerFlags('cline', { kind: 'sumopod' }), ['-P', 'openai-native']);
  assert.deepEqual(providerFlags('cline', { kind: 'openrouter' }), ['-P', 'openrouter']);
  assert.deepEqual(providerFlags('cline', 'native'), []);
  assert.throws(() => clineProviderId({ kind: 'azure-foundry' }), /no provider mapping/);
});

test('Cline and the other agents accept the OpenAI-compatible kinds', () => {
  for (const kind of ['opencode-go', 'sumopod']) {
    assert.equal(canBind('cline', { id: kind, kind }).ok, true, kind);
    assert.equal(canBind('goose', { id: kind, kind }).ok, true, kind);
    assert.equal(canBind('opencode', { id: kind, kind }).ok, true, kind);
  }
  assert.equal(canBind('cline', { id: 'openrouter', kind: 'openrouter' }).ok, true);
  assert.equal(canBind('cline', { id: 'azure', kind: 'azure-foundry' }).ok, false);
});

test('a Cline binding writes providers.json, preserving the key from cline auth', () => {
  const raw = JSON.stringify({
    version: 1,
    lastUsedProvider: 'openrouter',
    modes: {},
    providers: {
      'openai-native': { settings: { provider: 'openai-native', apiKey: 'sk-existing', model: 'old' }, tokenSource: 'manual' }
    }
  });
  const change = clineConfig(raw, { id: 'opencode-go', kind: 'opencode-go' }, {
    model: 'glm-5.3-flash', home: '/tmp/a2m-cline'
  });
  const j = JSON.parse(change.after);
  assert.equal(j.lastUsedProvider, 'openai-native');
  assert.equal(j.providers['openai-native'].settings.apiKey, 'sk-existing', 'never drops the stored key');
  assert.equal(j.providers['openai-native'].settings.model, 'glm-5.3-flash');
  assert.equal(j.providers['openai-native'].settings.baseUrl, 'https://opencode.ai/inference/go/openai/v1');
  assert.equal(change.file, '/tmp/a2m-cline/.cline/data/settings/providers.json');
});

test('custom base URLs are written for SumoPod/OpenCode Go, omitted for first-party kinds', () => {
  const go = JSON.parse(clineConfig('', { id: 'opencode-go', kind: 'opencode-go' }, { model: 'glm-5.3-flash', home: '/tmp/x' }).after);
  assert.equal(go.providers['openai-native'].settings.baseUrl, 'https://opencode.ai/inference/go/openai/v1');
  const or = JSON.parse(clineConfig('', { id: 'openrouter', kind: 'openrouter' }, { model: 'x/y', home: '/tmp/x' }).after);
  assert.equal(or.providers.openrouter.settings.baseUrl, undefined);
  assert.equal(or.providers.openrouter.settings.model, 'x/y');
});

test('Cline gets the env key name it reads, and the config change is wired', () => {
  assert.deepEqual(providerEnv({ id: 'opencode-go', kind: 'opencode-go' }, { keyValue: 'k', agentId: 'cline' }), {
    OPENCODE_GO_BASE_URL: 'https://opencode.ai/inference/go/openai/v1',
    OPENCODE_GO_API_KEY: 'k',
    OPENAI_API_KEY: 'k'
  });
  assert.deepEqual(providerEnv({ id: 'sumopod', kind: 'sumopod' }, { keyValue: 'k', agentId: 'cline' }), {
    SUMOPOD_BASE_URL: 'https://ai.sumopod.com/v1',
    SUMOPOD_API_KEY: 'k',
    OPENAI_API_KEY: 'k'
  });
  const change = providerConfigChange('cline', { id: 'sumopod', kind: 'sumopod' }, { model: 'gpt-x', home: '/tmp/x', readFile: () => null });
  assert.equal(change.kind, 'cline provider config');
  assert.equal(change.before, '');
});

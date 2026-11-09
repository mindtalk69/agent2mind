import test from 'node:test';
import assert from 'node:assert/strict';
import { PROVIDER_KINDS } from '../src/provider-kinds.mjs';
import { discoverProviderModels } from '../src/provider-discovery.mjs';
import { canBind, opencodeConfig, providerEnv } from '../src/provider-adapters.mjs';
import { validateProvider } from '../src/provider-registry.mjs';

test('opencode-go and sumopod are first-class provider kinds', () => {
  const oc = PROVIDER_KINDS['opencode-go'];
  assert.equal(oc.envKey, 'OPENCODE_GO_API_KEY');
  assert.equal(oc.baseUrl, 'https://opencode.ai/inference/go/openai/v1');
  assert.equal(oc.modelsUrl, 'https://opencode.ai/inference/go/v1/models');
  assert.deepEqual(oc.authModes, ['api-key']);

  const sumo = PROVIDER_KINDS.sumopod;
  assert.equal(sumo.envKey, 'SUMOPOD_API_KEY');
  assert.equal(sumo.baseUrl, 'https://ai.sumopod.com/v1');
  assert.deepEqual(sumo.authModes, ['api-key']);

  // Endpoints are optional: the kind supplies the default.
  assert.deepEqual(validateProvider({ id: 'opencode-go', kind: 'opencode-go' }), []);
  assert.deepEqual(validateProvider({ id: 'sumopod', kind: 'sumopod' }), []);
});

test('model discovery uses the right URL and Bearer key for both providers', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, headers: opts.headers });
    return { ok: true, status: 200, json: async () => ({ data: [{ id: 'glm-5.3-flash' }, { id: 'kimi-k3.1-pro' }] }) };
  };
  const oc = await discoverProviderModels({ kind: 'opencode-go' }, 'go-key', { fetchImpl });
  assert.equal(oc.ok, true);
  assert.deepEqual(oc.models.map((m) => m.id), ['glm-5.3-flash', 'kimi-k3.1-pro']);
  assert.equal(calls[0].url, 'https://opencode.ai/inference/go/v1/models');
  assert.equal(calls[0].headers.authorization, 'Bearer go-key');

  const sumo = await discoverProviderModels({ kind: 'sumopod' }, 'sumo-key', { fetchImpl });
  assert.equal(sumo.ok, true);
  assert.equal(calls[1].url, 'https://ai.sumopod.com/v1/models');
  assert.equal(calls[1].headers.authorization, 'Bearer sumo-key');
});

test('Goose and OpenCode can bind both providers', () => {
  for (const kind of ['opencode-go', 'sumopod']) {
    assert.equal(canBind('goose', { id: kind, kind }).ok, true, `goose/${kind}`);
    assert.equal(canBind('opencode', { id: kind, kind }).ok, true, `opencode/${kind}`);
  }
});

test('OpenCode Go and SumoPod bindings write an OpenAI-compatible provider block', () => {
  const go = opencodeConfig('', { id: 'opencode-go', kind: 'opencode-go', label: 'OpenCode Go' }, {
    model: 'opencode-go/glm-5.3-flash', home: '/tmp/a2m-oc'
  });
  const gj = JSON.parse(go.after);
  assert.equal(gj.provider['opencode-go'].npm, '@ai-sdk/openai-compatible');
  assert.equal(gj.provider['opencode-go'].options.baseURL, 'https://opencode.ai/inference/go/openai/v1');
  assert.equal(gj.provider['opencode-go'].options.apiKey, '{env:OPENCODE_GO_API_KEY}');
  assert.ok(gj.provider['opencode-go'].models['glm-5.3-flash']);
  assert.equal(gj.model, 'opencode-go/glm-5.3-flash');

  const sumo = opencodeConfig('', { id: 'sumopod', kind: 'sumopod', label: 'SumoPod' }, {
    model: 'sumopod/gpt-4o-mini', home: '/tmp/a2m-oc'
  });
  const sj = JSON.parse(sumo.after);
  assert.equal(sj.provider.sumopod.options.baseURL, 'https://ai.sumopod.com/v1');
  assert.equal(sj.provider.sumopod.options.apiKey, '{env:SUMOPOD_API_KEY}');
  assert.equal(sj.model, 'sumopod/gpt-4o-mini');
});

test('providerEnv falls back to the kind base URL and vault env name', () => {
  assert.deepEqual(providerEnv({ id: 'opencode-go', kind: 'opencode-go' }), {
    OPENCODE_GO_BASE_URL: 'https://opencode.ai/inference/go/openai/v1'
  });
  assert.deepEqual(providerEnv({ id: 'sumopod', kind: 'sumopod' }, { keyValue: 'k' }), {
    SUMOPOD_BASE_URL: 'https://ai.sumopod.com/v1',
    SUMOPOD_API_KEY: 'k'
  });
});

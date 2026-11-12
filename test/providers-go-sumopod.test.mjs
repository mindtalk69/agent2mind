import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROVIDER_KINDS, canonicalEndpoint } from '../src/provider-kinds.mjs';
import { discoverProviderModels } from '../src/provider-discovery.mjs';
import { canBind, opencodeConfig, providerConfigChange, providerEnv } from '../src/provider-adapters.mjs';
import { validateProvider, normalizeProvider, loadProviders } from '../src/provider-registry.mjs';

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

test('fixed-endpoint kinds prefill a concrete URL; templates stay hints', () => {
  assert.equal(PROVIDER_KINDS.openai.endpointDefault, 'https://api.openai.com/v1');
  assert.equal(PROVIDER_KINDS.openrouter.endpointDefault, 'https://openrouter.ai/api/v1');
  assert.equal(PROVIDER_KINDS.anthropic.endpointDefault, 'https://api.anthropic.com');
  assert.equal(PROVIDER_KINDS['opencode-go'].endpointDefault, PROVIDER_KINDS['opencode-go'].baseUrl);
  assert.equal(PROVIDER_KINDS.sumopod.endpointDefault, PROVIDER_KINDS.sumopod.baseUrl);

  // <resource> templates and the custom-gateway example must never be typed in.
  for (const id of ['azure-foundry', 'azure-openai', 'custom-openai']) {
    assert.equal(PROVIDER_KINDS[id].endpointDefault, undefined, `${id} stays a placeholder`);
  }
  for (const [id, meta] of Object.entries(PROVIDER_KINDS)) {
    if (meta.endpointDefault == null) continue;
    assert.doesNotMatch(meta.endpointDefault, /[<>]|example\.com/, `${id} is not a template or example`);
    assert.equal(new URL(meta.endpointDefault).protocol, 'https:', `${id} is https`);
  }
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

  const sumo = await discoverProviderModels({ kind: 'sumopod', endpoint: 'https://ai.sumopod.com' }, 'sumo-key', { fetchImpl });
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

test('an origin-only first-party endpoint is filled with the kind path on write and read', () => {
  assert.equal(canonicalEndpoint('sumopod', 'https://ai.sumopod.com'), 'https://ai.sumopod.com/v1');
  assert.equal(canonicalEndpoint('sumopod', 'https://ai.sumopod.com/'), 'https://ai.sumopod.com/v1');
  assert.equal(canonicalEndpoint('sumopod', 'https://ai.sumopod.com/v1'), 'https://ai.sumopod.com/v1');
  assert.equal(canonicalEndpoint('sumopod', 'https://proxy.example.com'), 'https://proxy.example.com');
  assert.equal(canonicalEndpoint('opencode-go', 'https://opencode.ai'), 'https://opencode.ai/inference/go/openai/v1');
  assert.equal(canonicalEndpoint('azure-foundry', 'https://x.services.ai.azure.com'), 'https://x.services.ai.azure.com');

  assert.equal(normalizeProvider({ id: 'sumopod', kind: 'sumopod', endpoint: 'https://ai.sumopod.com' }).endpoint,
    'https://ai.sumopod.com/v1');

  // The exact bug: an origin-only stored endpoint reached Cline's config and env.
  const sumo = { id: 'sumopod', kind: 'sumopod', endpoint: 'https://ai.sumopod.com' };
  assert.equal(providerEnv(sumo, { keyValue: 'k', agentId: 'cline' }).SUMOPOD_BASE_URL, 'https://ai.sumopod.com/v1');
  const cline = JSON.parse(providerConfigChange('cline', sumo, {
    model: 'deepseek-v4.1-flash:netra', home: '/tmp/x', readFile: () => null
  }).after);
  assert.equal(cline.providers['openai-native'].settings.baseUrl, 'https://ai.sumopod.com/v1');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-prov-'));
  try {
    const file = path.join(dir, 'providers.json');
    fs.writeFileSync(file, JSON.stringify({
      version: 1,
      providers: [{ id: 'sumopod', kind: 'sumopod', endpoint: 'https://ai.sumopod.com', models: [] }]
    }));
    assert.equal(loadProviders({ file }).providers[0].endpoint, 'https://ai.sumopod.com/v1');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

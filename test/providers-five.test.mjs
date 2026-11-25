import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROVIDER_KINDS, canonicalEndpoint } from '../src/provider-kinds.mjs';
import { discoverProviderModels } from '../src/provider-discovery.mjs';
import { testProviderCredential } from '../src/provider-vault.mjs';
import { validateProvider, normalizeProvider, providerState } from '../src/provider-registry.mjs';
import { canBind, ADAPTERS } from '../src/provider-adapters.mjs';

const FIVE = ['qwen', 'zai', 'kimi', 'deepseek', 'tencent-hunyuan'];
const QWEN_WS = 'https://ws123456.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1';

test('the five named providers are catalog kinds with api-key auth', () => {
  for (const id of FIVE) {
    const meta = PROVIDER_KINDS[id];
    assert.ok(meta, `${id} exists`);
    assert.deepEqual(meta.authModes, ['api-key'], `${id} is api-key only`);
    assert.ok(meta.label, `${id} has a label`);
    assert.ok(meta.docs, `${id} cites docs`);
    assert.equal(meta.gooseId, undefined, `${id} claims no Goose provider id`);
  }
  assert.equal(PROVIDER_KINDS.qwen.envKey, 'DASHSCOPE_API_KEY');
  assert.equal(PROVIDER_KINDS.zai.envKey, 'ZAI_API_KEY');
  assert.equal(PROVIDER_KINDS.kimi.envKey, 'MOONSHOT_API_KEY');
  assert.equal(PROVIDER_KINDS.deepseek.envKey, 'DEEPSEEK_API_KEY');
  assert.equal(PROVIDER_KINDS['tencent-hunyuan'].envKey, 'HUNYUAN_API_KEY');
});

test('four fixed bases prefill concrete defaults; Qwen stays endpoint-required', () => {
  assert.equal(PROVIDER_KINDS.zai.endpointDefault, 'https://api.z.ai/api/paas/v4');
  assert.equal(PROVIDER_KINDS.kimi.endpointDefault, 'https://api.moonshot.ai/v1');
  assert.equal(PROVIDER_KINDS.deepseek.endpointDefault, 'https://api.deepseek.com');
  assert.equal(PROVIDER_KINDS['tencent-hunyuan'].endpointDefault, 'https://api.hunyuan.cloud.tencent.com/v1');

  // The workspace host is a template: never prefilled, never a guessed default.
  assert.equal(PROVIDER_KINDS.qwen.endpointDefault, undefined);
  assert.equal(PROVIDER_KINDS.qwen.baseUrl, undefined);
  assert.match(PROVIDER_KINDS.qwen.endpointPlaceholder, /\{WorkspaceId\}/);
  for (const id of FIVE) {
    const meta = PROVIDER_KINDS[id];
    if (meta.endpointDefault == null) continue;
    assert.equal(new URL(meta.endpointDefault).protocol, 'https:', `${id} is https`);
    assert.doesNotMatch(meta.endpointDefault, /[<>{}]|example\.com/, `${id} is not a template`);
  }
});

test('providerState exposes the five kinds so the Providers form lists them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-five-'));
  try {
    const state = providerState({}, null, { file: path.join(dir, 'providers.json') });
    const ids = state.kinds.map((k) => k.id);
    for (const id of FIVE) assert.ok(ids.includes(id), `${id} in kinds`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('registry validation: fixed kinds validate bare; Qwen needs a real endpoint', () => {
  assert.deepEqual(validateProvider({ id: 'zai', kind: 'zai' }), []);
  assert.deepEqual(validateProvider({ id: 'kimi', kind: 'kimi' }), []);
  assert.deepEqual(validateProvider({ id: 'deepseek', kind: 'deepseek' }), []);
  assert.deepEqual(validateProvider({ id: 'tencent', kind: 'tencent-hunyuan' }), []);

  const missing = validateProvider({ id: 'qwen', kind: 'qwen' });
  assert.ok(missing.some((e) => e.includes('endpoint is required')), 'missing Qwen endpoint rejected');

  // A {WorkspaceId} template parses as a URL, so it needs the narrow kind rule.
  const template = validateProvider({ id: 'qwen', kind: 'qwen', endpoint: 'https://{WorkspaceId}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1' });
  assert.ok(template.some((e) => e.includes('{WorkspaceId}')), 'template endpoint rejected');

  assert.deepEqual(validateProvider({ id: 'qwen', kind: 'qwen', endpoint: QWEN_WS }), []);
  assert.deepEqual(normalizeProvider({ id: 'qwen', kind: 'qwen', endpoint: QWEN_WS }).endpoint, QWEN_WS);
});

test('canonicalEndpoint fills the kind path and leaves other hosts alone', () => {
  assert.equal(canonicalEndpoint('zai', 'https://api.z.ai'), 'https://api.z.ai/api/paas/v4');
  assert.equal(canonicalEndpoint('kimi', 'https://api.moonshot.ai/'), 'https://api.moonshot.ai/v1');
  assert.equal(canonicalEndpoint('tencent-hunyuan', 'https://api.hunyuan.cloud.tencent.com'), 'https://api.hunyuan.cloud.tencent.com/v1');
  assert.equal(canonicalEndpoint('deepseek', 'https://api.deepseek.com'), 'https://api.deepseek.com');
  assert.equal(canonicalEndpoint('zai', 'https://proxy.example.com'), 'https://proxy.example.com');
  // An explicit operator endpoint always wins, including the coding-plan base.
  assert.equal(normalizeProvider({ id: 'zai-coding', kind: 'zai', endpoint: 'https://api.z.ai/api/coding/paas/v4' }).endpoint,
    'https://api.z.ai/api/coding/paas/v4');
});

test('model discovery hits base + /models with a Bearer key for all five kinds', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, headers: opts.headers });
    return { ok: true, status: 200, json: async () => ({ data: [{ id: 'glm-4.6' }, { id: 'kimi-k2' }, { id: 'glm-4.6' }] }) };
  };
  const expected = {
    qwen: `${QWEN_WS}/models`,
    zai: 'https://api.z.ai/api/paas/v4/models',
    kimi: 'https://api.moonshot.ai/v1/models',
    deepseek: 'https://api.deepseek.com/models',
    'tencent-hunyuan': 'https://api.hunyuan.cloud.tencent.com/v1/models'
  };
  for (const kind of FIVE) {
    const provider = kind === 'qwen' ? { kind, endpoint: QWEN_WS } : { kind };
    const out = await discoverProviderModels(provider, `key-${kind}`, { fetchImpl });
    assert.equal(out.ok, true, kind);
    assert.equal(calls.at(-1).url, expected[kind], `${kind} URL`);
    assert.equal(calls.at(-1).headers.authorization, `Bearer key-${kind}`, `${kind} Bearer`);
    // Duplicate ids collapse through the shared parser.
    assert.deepEqual(out.models.map((m) => m.id), ['glm-4.6', 'kimi-k2'], `${kind} model parse`);
    assert.equal(out.count, 2);
  }
});

test('explicit endpoints override the kind default for discovery', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push(url);
    return { ok: true, status: 200, json: async () => ({ data: [] }) };
  };
  await discoverProviderModels({ kind: 'zai', endpoint: 'https://api.z.ai/api/coding/paas/v4' }, 'k', { fetchImpl });
  assert.equal(calls[0], 'https://api.z.ai/api/coding/paas/v4/models');
  await discoverProviderModels({ kind: 'deepseek', endpoint: 'https://gateway.example.com/v1' }, 'k', { fetchImpl });
  assert.equal(calls[1], 'https://gateway.example.com/v1/models');
});

test('discovery fails closed: no Qwen endpoint, rejected key, missing model list', async () => {
  await assert.rejects(
    () => discoverProviderModels({ kind: 'qwen' }, 'k', { fetchImpl: async () => { throw new Error('must not fetch'); } }),
    /endpoint is required/
  );
  const denied = await discoverProviderModels({ kind: 'kimi' }, 'bad', {
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) })
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.error, 'http_401');
  const noList = await discoverProviderModels({ kind: 'tencent-hunyuan' }, 'k', {
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) })
  });
  assert.equal(noList.ok, false);
  assert.equal(noList.error, 'http_404');
  assert.match(noList.hint, /does not expose/);
});

test('live key probe uses the same URLs and never reports success on a rejected key', async () => {
  const urls = [];
  const fetchImpl = (url) => { urls.push(url); return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: [] }) }); };
  const cases = [
    [{ kind: 'zai' }, 'https://api.z.ai/api/paas/v4/models'],
    [{ kind: 'kimi' }, 'https://api.moonshot.ai/v1/models'],
    [{ kind: 'deepseek' }, 'https://api.deepseek.com/models'],
    [{ kind: 'tencent-hunyuan' }, 'https://api.hunyuan.cloud.tencent.com/v1/models'],
    [{ kind: 'qwen', endpoint: QWEN_WS }, `${QWEN_WS}/models`]
  ];
  for (const [provider, url] of cases) {
    const out = await testProviderCredential(provider, 'secret', { fetchImpl });
    assert.equal(out.ok, true, provider.kind);
    assert.equal(urls.at(-1), url, `${provider.kind} probe URL`);
  }
  const noKey = await testProviderCredential({ kind: 'zai' }, '', { fetchImpl });
  assert.equal(noKey.ok, false, 'empty key rejected before any fetch');
  const bad = await testProviderCredential({ kind: 'deepseek' }, 'wrong', {
    fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({}) })
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'http_403');
  const qwenNoEndpoint = await testProviderCredential({ kind: 'qwen' }, 'secret', { fetchImpl });
  assert.equal(qwenNoEndpoint.ok, false);
  assert.match(qwenNoEndpoint.error, /endpoint is required/);
});

test('registration does not broaden adapter support', () => {
  for (const agent of Object.keys(ADAPTERS)) {
    for (const kind of FIVE) {
      const check = canBind(agent, { id: kind, kind });
      assert.equal(check.ok, false, `${agent}/${kind} stays unsupported`);
    }
  }
});

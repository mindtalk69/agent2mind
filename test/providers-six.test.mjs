import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { PROVIDER_KINDS, canonicalEndpoint, canonicalKind } from '../src/provider-kinds.mjs';
import { discoverProviderModels } from '../src/provider-discovery.mjs';
import { testProviderCredential, neverProbed } from '../src/provider-vault.mjs';
import { validateProvider, normalizeProvider, providerState } from '../src/provider-registry.mjs';
import { canBind, ADAPTERS } from '../src/provider-adapters.mjs';

const SIX = ['qwen', 'zai', 'kimi', 'deepseek', 'tencent', 'copilot'];
const QWEN_WS = 'https://ws123456.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1';
const CODEBUDDY_BASE = 'https://www.codebuddy.ai';
const COPILOT_BASE = 'https://models.github.ai/inference';

test('the six named providers are catalog kinds with api-key auth', () => {
  for (const id of SIX) {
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
  assert.equal(PROVIDER_KINDS.tencent.envKey, 'CODEBUDDY_API_KEY');
  assert.equal(PROVIDER_KINDS.copilot.envKey, 'GITHUB_TOKEN');
});

test('three fixed bases prefill concrete defaults; Qwen stays endpoint-required, Tencent is optional', () => {
  assert.equal(PROVIDER_KINDS.zai.endpointDefault, 'https://api.z.ai/api/paas/v4');
  assert.equal(PROVIDER_KINDS.kimi.endpointDefault, 'https://api.moonshot.ai/v1');
  assert.equal(PROVIDER_KINDS.deepseek.endpointDefault, 'https://api.deepseek.com');

  // No guessed defaults: the operator's real endpoint is required.
  for (const id of ['qwen', 'tencent']) {
    assert.equal(PROVIDER_KINDS[id].endpointDefault, undefined, `${id} has no default`);
    assert.equal(PROVIDER_KINDS[id].baseUrl, undefined, `${id} has no base URL`);
  }
  // The workspace host is a template: never prefilled, never a guessed default.
  assert.match(PROVIDER_KINDS.qwen.endpointPlaceholder, /\{WorkspaceId\}/);
  assert.match(PROVIDER_KINDS.tencent.endpointPlaceholder, /optional/);
  assert.equal(PROVIDER_KINDS.tencent.label, 'Tencent (CodeBuddy)');
  assert.equal(PROVIDER_KINDS.tencent.portalUrl, 'https://www.codebuddy.ai/profile/plans-usage');
  assert.equal(PROVIDER_KINDS.copilot.endpointDefault, 'https://models.github.ai/inference');
  for (const id of SIX) {
    const meta = PROVIDER_KINDS[id];
    if (meta.endpointDefault == null) continue;
    assert.equal(new URL(meta.endpointDefault).protocol, 'https:', `${id} is https`);
    assert.doesNotMatch(meta.endpointDefault, /[<>{}]|example\.com/, `${id} is not a template`);
  }
});

test('providerState exposes the six kinds so the Providers form lists them', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-five-'));
  try {
    const state = providerState({}, null, { file: path.join(dir, 'providers.json') });
    const ids = state.kinds.map((k) => k.id);
    for (const id of SIX) assert.ok(ids.includes(id), `${id} in kinds`);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('registry validation: fixed kinds and Tencent validate bare; Qwen needs a real endpoint', () => {
  assert.deepEqual(validateProvider({ id: 'zai', kind: 'zai' }), []);
  assert.deepEqual(validateProvider({ id: 'kimi', kind: 'kimi' }), []);
  assert.deepEqual(validateProvider({ id: 'deepseek', kind: 'deepseek' }), []);
  assert.deepEqual(validateProvider({ id: 'cb', kind: 'codebuddy', endpoint: CODEBUDDY_BASE }), []);
  assert.deepEqual(validateProvider({ id: 'cp', kind: 'copilot' }), []);

  const missing = validateProvider({ id: 'x', kind: 'qwen' });
  assert.ok(missing.some((e) => e.includes('endpoint is required')), 'missing qwen endpoint rejected');
  // Tencent: the CLI has a built-in endpoint, so none is required; the old kind names still validate.
  assert.deepEqual(validateProvider({ id: 'tc', kind: 'tencent' }), []);
  assert.deepEqual(validateProvider({ id: 'wb', kind: 'workbuddy' }), []);
  assert.deepEqual(validateProvider({ id: 'cb', kind: 'codebuddy' }), []);

  // A {WorkspaceId} template parses as a URL, so it needs the narrow kind rule.
  const template = validateProvider({ id: 'qwen', kind: 'qwen', endpoint: 'https://{WorkspaceId}.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1' });
  assert.ok(template.some((e) => e.includes('{WorkspaceId}')), 'template endpoint rejected');

  assert.deepEqual(validateProvider({ id: 'qwen', kind: 'qwen', endpoint: QWEN_WS }), []);
  assert.deepEqual(normalizeProvider({ id: 'qwen', kind: 'qwen', endpoint: QWEN_WS }).endpoint, QWEN_WS);
});

test('canonicalEndpoint fills the kind path and leaves other hosts alone', () => {
  assert.equal(canonicalEndpoint('zai', 'https://api.z.ai'), 'https://api.z.ai/api/paas/v4');
  assert.equal(canonicalEndpoint('kimi', 'https://api.moonshot.ai/'), 'https://api.moonshot.ai/v1');
  assert.equal(canonicalEndpoint('codebuddy', 'https://www.codebuddy.ai'), 'https://www.codebuddy.ai');
  assert.equal(canonicalEndpoint('copilot', 'https://models.github.ai'), 'https://models.github.ai/inference');
  assert.equal(canonicalEndpoint('deepseek', 'https://api.deepseek.com'), 'https://api.deepseek.com');
  assert.equal(canonicalEndpoint('zai', 'https://proxy.example.com'), 'https://proxy.example.com');
  // An explicit operator endpoint always wins, including the coding-plan base.
  assert.equal(normalizeProvider({ id: 'zai-coding', kind: 'zai', endpoint: 'https://api.z.ai/api/coding/paas/v4' }).endpoint,
    'https://api.z.ai/api/coding/paas/v4');
});

test('model discovery hits base + /models with a Bearer key for the catalog kinds except Tencent', async () => {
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
    copilot: `${COPILOT_BASE}/models`
  };
  // Tencent is never discovered over the network (Token Plan terms); covered in the fails-closed test.
  for (const kind of SIX.filter((k) => k !== 'tencent')) {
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
  // The refusal holds for the current kind and both old names, and no fetch runs.
  for (const kind of ['tencent', 'workbuddy', 'codebuddy']) {
    await assert.rejects(
      () => discoverProviderModels({ kind, endpoint: CODEBUDDY_BASE }, 'k', { fetchImpl: async () => { throw new Error('must not fetch'); } }),
      /no model discovery for Tencent/
    );
  }
  const noList = await discoverProviderModels({ kind: 'kimi' }, 'k', {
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
    [{ kind: 'copilot' }, `${COPILOT_BASE}/models`],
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
  const noEndpoint = await testProviderCredential({ kind: 'qwen' }, 'secret', { fetchImpl });
  assert.equal(noEndpoint.ok, false);
  assert.match(noEndpoint.error, /endpoint is required/);
  // Tencent Token Plan keys are never sent to an endpoint by agent2mind, with or without a base URL,
  // under the current kind or either old name.
  for (const kind of ['tencent', 'workbuddy', 'codebuddy']) assert.equal(neverProbed(kind), true, `${kind} never probed`);
  assert.equal(neverProbed('qwen'), false, 'other kinds stay probeable');
  for (const provider of [{ kind: 'tencent' }, { kind: 'workbuddy' }, { kind: 'codebuddy', endpoint: CODEBUDDY_BASE }]) {
    const r = await testProviderCredential(provider, 'secret', { fetchImpl: async () => { throw new Error('must not fetch'); } });
    assert.equal(r.ok, false);
    assert.match(r.error, /never calls the endpoint/);
  }
});

test('registration does not broaden adapter support', () => {
  // T33/P1: the codebuddy CLI is the one adapter that takes the Tencent kind (native stays its default).
  // DSH1: dsh is the one adapter that takes the DeepSeek kind (its headless profile is env-only).
  const allowed = new Set(['codebuddy/tencent', 'dsh/deepseek']);
  for (const agent of Object.keys(ADAPTERS)) {
    for (const kind of [...SIX, 'jev']) {
      const check = canBind(agent, { id: kind, kind });
      assert.equal(check.ok, allowed.has(`${agent}/${kind}`), `${agent}/${kind}`);
    }
  }
  assert.equal(canBind('codebuddy', 'native').ok, true);
});

test('jev is a catalog kind on the TypeSafe decision API', async () => {
  const meta = PROVIDER_KINDS.jev;
  assert.ok(meta, 'jev exists');
  assert.deepEqual(meta.authModes, ['api-key'], 'jev is api-key only');
  assert.equal(meta.label, 'TypeSafe AI');
  assert.equal(meta.envKey, 'TYPESAFE_API_KEY', 'reuses the supervisor key');
  assert.equal(meta.endpointDefault, 'https://api.typesafe.ai/v1');
  assert.equal(meta.docs, '', 'no docs URL invented');
  assert.equal(meta.gooseId, undefined, 'jev claims no Goose provider id');
  // Validates bare: the default is fixed, so no endpoint is required.
  assert.deepEqual(validateProvider({ id: 'jev', kind: 'jev' }), []);
  assert.equal(canonicalEndpoint('jev', 'https://api.typesafe.ai'), 'https://api.typesafe.ai/v1');
  const calls = [];
  const fetchImpl = async (url, opts) => { calls.push({ url, headers: opts.headers }); return { ok: true, status: 200, json: async () => ({ data: [] }) }; };
  const found = await discoverProviderModels({ kind: 'jev' }, 'k', { fetchImpl });
  assert.equal(found.ok, true);
  assert.equal(calls.at(-1).url, 'https://api.typesafe.ai/v1/models', 'jev discovery URL');
  assert.equal(calls.at(-1).headers.authorization, 'Bearer k');
  const urls = [];
  const out = await testProviderCredential({ kind: 'jev' }, 'secret', { fetchImpl: (url) => { urls.push(url); return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: [] }) }); } });
  assert.equal(out.ok, true);
  assert.equal(urls.at(-1), 'https://api.typesafe.ai/v1/models', 'jev probe URL');
});

// T33/P1: providers saved with the old kind names keep working after the rename (the operator added
// the first one 2026-11-29). Both must load as `tencent` with id, endpoint and env names unchanged.
test('an existing kind:codebuddy provider loads as tencent with the same id, endpoint and env names', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { loadProviders, providerEnvExports } = await import('../src/provider-registry.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-wb-'));
  const file = path.join(dir, 'providers.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [{ id: 'codebuddy', kind: 'codebuddy', label: 'CodeBuddy', endpoint: '', models: [], auth: { mode: 'api-key', envKey: 'CODEBUDDY_API_KEY' } }] }));
  const [p] = loadProviders({ file }).providers;
  assert.equal(p.id, 'codebuddy');
  assert.equal(p.kind, 'tencent');
  assert.equal(canonicalKind('codebuddy'), 'tencent');
  assert.equal(p.auth.envKey, 'CODEBUDDY_API_KEY', 'env name unchanged');
  assert.equal(canBind('codebuddy', p).ok, true);
  const lines = providerEnvExports({ agents: [{ id: 'codebuddy', enabled: true, model: 'hy3', provider: 'codebuddy', providerFallback: [], providerModels: {} }] }, { file, stateDir: path.join(dir, 'state') });
  assert.ok(lines.some((l) => /^export CODEBUDDY_API_KEY="\$\(cat ".*codebuddy\.key" 2>\/dev\/null\)"$/.test(l)), lines.join(' | '));
  assert.ok(!lines.some((l) => l.startsWith('export CODEBUDDY_BASE_URL=')), 'no endpoint set -> the CLI keeps its built-in one');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an existing kind:workbuddy provider loads as tencent with the same id, endpoint and env names', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const { loadProviders } = await import('../src/provider-registry.mjs');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-tc-'));
  const file = path.join(dir, 'providers.json');
  fs.writeFileSync(file, JSON.stringify({ version: 1, providers: [{ id: 'wb-old', kind: 'workbuddy', label: 'Old WB', endpoint: CODEBUDDY_BASE, models: [], auth: { mode: 'api-key', envKey: 'CODEBUDDY_API_KEY' } }] }));
  const [p] = loadProviders({ file }).providers;
  assert.equal(p.id, 'wb-old', 'id unchanged');
  assert.equal(p.kind, 'tencent');
  assert.equal(canonicalKind('workbuddy'), 'tencent');
  assert.equal(p.endpoint, CODEBUDDY_BASE, 'stored endpoint unchanged');
  assert.equal(p.auth.envKey, 'CODEBUDDY_API_KEY', 'env name unchanged');
  assert.equal(canBind('codebuddy', p).ok, true, 'the codebuddy adapter accepts the renamed provider');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('the Tencent kind carries the Token Plan terms warning and the form renders it as text', async () => {
  const fs = await import('node:fs');
  assert.match(PROVIDER_KINDS.tencent.warning, /supported AI tools/);
  const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
  assert.match(app, /id="provider-kind-warning"/);
  assert.match(app, /warning\.textContent = meta\.warning/, 'set as text, never innerHTML');
  assert.ok(fs.existsSync(new URL('../public/icons/providers/tencent.svg', import.meta.url)), 'logo shipped');
  assert.ok(!fs.existsSync(new URL('../public/icons/providers/workbuddy.svg', import.meta.url)), 'old icon gone');
  const catalog = fs.readFileSync(new URL('../public/catalog.js', import.meta.url), 'utf8');
  assert.match(catalog, /'tencent'/);
  assert.ok(!catalog.includes('workbuddy'), 'catalog icon set dropped the old name');
});

// Review (dsh S1): the dashboard always registers with validate:true; a Tencent key must register without a probe.
test('registering a Tencent provider stores the key without calling any endpoint', async () => {
  const { validateProviderRegistration } = await import('../src/provider-vault.mjs');
  const never = async () => { throw new Error('must not fetch'); };
  const ok = await validateProviderRegistration({ id: 'tc', kind: 'tencent' }, { key: 'sk-tp-test', method: 'api-key', fetchImpl: never });
  assert.equal(ok.ok, true, JSON.stringify(ok));
  assert.match(JSON.stringify(ok), /not tested against an endpoint/);
  const old = await validateProviderRegistration({ id: 'wb', kind: 'workbuddy' }, { key: 'sk-tp-test', method: 'api-key', fetchImpl: never });
  assert.equal(old.ok, true, 'the old kind name registers the same way, still without a probe');
  const none = await validateProviderRegistration({ id: 'tc', kind: 'tencent' }, { key: '', method: 'api-key', fetchImpl: never, env: {}, stateDir: '/nonexistent-a2m' });
  assert.equal(none.ok, false);
  assert.equal(canBind('codebuddy', { id: 'raw', kind: 'codebuddy' }).ok, true, 'canBind canonicalizes a raw old kind too');
});

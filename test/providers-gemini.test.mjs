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

const GEMINI_BASE = 'https://generativelanguage.googleapis.com/v1beta/openai';

test('gemini is a catalog kind with api-key auth and AI Studio metadata', () => {
  const meta = PROVIDER_KINDS.gemini;
  assert.ok(meta, 'gemini exists');
  assert.deepEqual(meta.authModes, ['api-key'], 'gemini is api-key only');
  assert.equal(meta.label, 'Google Gemini (AI Studio)');
  assert.equal(meta.envKey, 'GEMINI_API_KEY');
  assert.equal(meta.endpointKey, 'GEMINI_BASE_URL');
  assert.equal(meta.endpointDefault, GEMINI_BASE);
  assert.equal(meta.baseUrl, GEMINI_BASE);
  assert.equal(meta.portalUrl, 'https://aistudio.google.com/docs/openai');
  assert.equal(meta.docs, 'https://ai.google.dev/gemini-api/docs/openai');
  assert.equal(meta.gooseId, undefined, 'gemini claims no Goose provider id');
  assert.ok(meta.docs, 'gemini cites docs');
  assert.match(meta.apiVersionHint, /AI Studio/, 'hint names the key source');
  assert.match(meta.apiVersionHint, /Vertex/, 'hint marks Vertex out of scope');
});

test('gemini prefills a concrete https default, never a template', () => {
  const meta = PROVIDER_KINDS.gemini;
  assert.equal(new URL(meta.endpointDefault).protocol, 'https:', 'gemini default is https');
  assert.doesNotMatch(meta.endpointDefault, /[<>{}]|example\.com/, 'gemini default is not a template');
});

test('providerState exposes gemini so the Providers form lists it', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-gemini-'));
  try {
    const state = providerState({}, null, { file: path.join(dir, 'providers.json') });
    const ids = state.kinds.map((k) => k.id);
    assert.ok(ids.includes('gemini'), 'gemini in kinds');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('registry validation: gemini validates bare with the fixed default', () => {
  assert.deepEqual(validateProvider({ id: 'gemini', kind: 'gemini' }), []);
  assert.equal(normalizeProvider({ id: 'gemini', kind: 'gemini' }).endpoint, '');
});

test('canonicalEndpoint fills the kind path and leaves other hosts alone', () => {
  assert.equal(
    canonicalEndpoint('gemini', 'https://generativelanguage.googleapis.com'),
    'https://generativelanguage.googleapis.com/v1beta/openai'
  );
  assert.equal(
    canonicalEndpoint('gemini', 'https://generativelanguage.googleapis.com/'),
    'https://generativelanguage.googleapis.com/v1beta/openai'
  );
  assert.equal(
    canonicalEndpoint('gemini', 'https://gateway.example.com/v1beta/openai'),
    'https://gateway.example.com/v1beta/openai',
    'custom gateway untouched'
  );
  // An explicit operator endpoint always wins, including trailing-slash form.
  assert.equal(
    normalizeProvider({ id: 'gemini-eu', kind: 'gemini', endpoint: GEMINI_BASE + '/' }).endpoint,
    GEMINI_BASE
  );
});

test('model discovery hits base + /models with a Bearer key and passes models/ ids through', async () => {
  const calls = [];
  const secret = 'gemini-discovery-key';
  const fetchImpl = async (url, opts) => {
    calls.push({ url, headers: opts.headers });
    return { ok: true, status: 200, json: async () => ({ data: [
      { id: 'models/gemini-2.5-flash', display_name: 'Gemini 2.5 Flash', owned_by: 'google' },
      { id: 'models/gemini-2.5-pro', display_name: 'Gemini 2.5 Pro', owned_by: 'google' },
      { id: 'models/gemini-2.5-flash', display_name: 'Gemini 2.5 Flash', owned_by: 'google' }
    ] }) };
  };
  const out = await discoverProviderModels({ kind: 'gemini' }, secret, { fetchImpl });
  assert.equal(out.ok, true);
  assert.equal(calls.at(-1).url, `${GEMINI_BASE}/models`, 'gemini discovery URL');
  assert.equal(calls.at(-1).headers.authorization, 'Bearer ' + secret, 'gemini Bearer');
  // Ids pass through EXACTLY as returned: no stripping of the models/ prefix.
  assert.deepEqual(out.models.map((m) => m.id), ['models/gemini-2.5-flash', 'models/gemini-2.5-pro']);
  assert.equal(out.count, 2, 'duplicate ids collapse through the shared parser');
});

test('explicit endpoints override the kind default for discovery', async () => {
  const calls = [];
  const fetchImpl = async (url) => {
    calls.push(url);
    return { ok: true, status: 200, json: async () => ({ data: [] }) };
  };
  await discoverProviderModels({ kind: 'gemini', endpoint: 'https://gateway.example.com/v1beta/openai' }, 'k', { fetchImpl });
  assert.equal(calls[0], 'https://gateway.example.com/v1beta/openai/models');
  await discoverProviderModels({ kind: 'gemini', endpoint: GEMINI_BASE + '/' }, 'k', { fetchImpl });
  assert.equal(calls[1], `${GEMINI_BASE}/models`, 'trailing slash handled');
});

test('discovery fails closed: rejected key, missing model list', async () => {
  const denied = await discoverProviderModels({ kind: 'gemini' }, 'bad', {
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) })
  });
  assert.equal(denied.ok, false);
  assert.equal(denied.error, 'http_401');
  const noList = await discoverProviderModels({ kind: 'gemini' }, 'k', {
    fetchImpl: async () => ({ ok: false, status: 404, json: async () => ({}) })
  });
  assert.equal(noList.ok, false);
  assert.equal(noList.error, 'http_404');
  assert.match(noList.hint, /does not expose/);
});

test('live key probe uses the same URL and never reports success on a rejected key', async () => {
  const urls = [];
  const fetchImpl = (url) => { urls.push(url); return Promise.resolve({ ok: true, status: 200, json: async () => ({ data: [] }) }); };
  const out = await testProviderCredential({ kind: 'gemini' }, 'secret', { fetchImpl });
  assert.equal(out.ok, true);
  assert.equal(urls.at(-1), `${GEMINI_BASE}/models`, 'gemini probe URL');
  const noKey = await testProviderCredential({ kind: 'gemini' }, '', { fetchImpl });
  assert.equal(noKey.ok, false, 'empty key rejected before any fetch');
  const bad = await testProviderCredential({ kind: 'gemini' }, 'wrong', {
    fetchImpl: async () => ({ ok: false, status: 403, json: async () => ({}) })
  });
  assert.equal(bad.ok, false);
  assert.equal(bad.error, 'http_403');
});

test('registration does not broaden adapter support', () => {
  for (const agent of Object.keys(ADAPTERS)) {
    const check = canBind(agent, { id: 'gemini', kind: 'gemini' });
    assert.equal(check.ok, false, `${agent}/gemini stays unsupported`);
  }
});

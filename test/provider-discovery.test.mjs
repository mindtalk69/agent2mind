import test from 'node:test';
import assert from 'node:assert/strict';
import { discoverProviderModels } from '../src/provider-discovery.mjs';

test('Foundry discovery lists deployments and their model names', async () => {
  let seen = null;
  const out = await discoverProviderModels({
    kind: 'azure-foundry',
    endpoint: 'https://example.services.ai.azure.com/api/projects/demo',
    apiVersion: 'v1'
  }, 'azure-secret', {
    fetchImpl: async (url, opts) => {
      seen = { url, headers: opts.headers };
      return {
        ok: true, status: 200,
        json: async () => ({ data: [
          { name: 'gpt-5-6-sol', properties: { model: { name: 'gpt-5.6-sol' } } },
          { name: 'gpt-5-6-terra', properties: { model: { name: 'gpt-5.6-terra' } } }
        ] })
      };
    }
  });
  assert.equal(out.ok, true);
  assert.equal(out.count, 2);
  assert.match(seen.url, /\/api\/projects\/demo\/deployments\?api-version=v1$/);
  assert.equal(seen.headers['api-key'], 'azure-secret');
  assert.equal(out.models[0].id, 'gpt-5-6-sol');
  assert.equal(out.models[0].label, 'gpt-5.6-sol');
  assert.equal(JSON.stringify(out).includes('azure-secret'), false);
});

test('v1 discovery uses the model list and sends no api-version', async () => {
  let url = '';
  const out = await discoverProviderModels({
    kind: 'azure-openai',
    endpoint: 'https://example.openai.azure.com/openai/v1',
    apiVersion: '2025-04-01-preview'
  }, 'key-12345678', {
    fetchImpl: async (u) => {
      if (u.includes('/openai/deployments')) return { ok: false, status: 404, json: async () => ({}) };
      url = u; return { ok: true, status: 200, json: async () => ({ data: [{ id: 'gpt-5.6-sol' }] }) };
    }
  });
  assert.equal(out.ok, true);
  assert.equal(url, 'https://example.openai.azure.com/openai/v1/models');
  assert.equal(out.models[0].id, 'gpt-5.6-sol');
});

test('discovery fails closed without a key or on an HTTP error', async () => {
  await assert.rejects(
    () => discoverProviderModels({ kind: 'azure-foundry', endpoint: 'https://example.services.ai.azure.com/api/projects/demo' }, ''),
    /API key is required/
  );
  const out = await discoverProviderModels({ kind: 'openai' }, 'sk-test-1234567890', {
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ error: 'do not echo' }) })
  });
  assert.equal(out.ok, false);
  assert.equal(out.error, 'http_401');
  assert.equal(JSON.stringify(out).includes('sk-test-1234567890'), false);
});


test('Foundry resource discovery retries Bearer after api-key 401', async () => {
  const calls = [];
  const out = await discoverProviderModels({
    kind: 'azure-foundry',
    endpoint: 'https://example.services.ai.azure.com/openai/v1'
  }, 'foundry-key', {
    fetchImpl: async (url, opts) => {
      if (url.includes('/openai/deployments')) return { ok: false, status: 404, json: async () => ({}) };
      calls.push({ url, headers: opts.headers });
      return opts.headers.authorization
        ? { ok: true, status: 200, json: async () => ({ data: [{ id: 'gpt-6-luna' }] }) }
        : { ok: false, status: 401, json: async () => ({}) };
    }
  });
  assert.equal(out.ok, true);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers['api-key'], 'foundry-key');
  assert.equal(calls[1].headers.authorization, 'Bearer foundry-key');
  assert.match(calls[1].url, /\/openai\/v1\/models$/);
  assert.equal(out.models[0].id, 'gpt-6-luna');
});


test('Foundry discovery validates a typed deployment with Responses when /models is absent', async () => {
  const calls = [];
  const out = await discoverProviderModels({
    kind: 'azure-foundry',
    endpoint: 'https://example.services.ai.azure.com/openai/v1',
    models: [{ id: 'gpt-6-luna' }]
  }, 'foundry-key', {
    fetchImpl: async (url, opts) => {
      if (url.includes('/openai/deployments')) return { ok: false, status: 404, json: async () => ({}) };
      calls.push({ url, method: opts.method, headers: opts.headers, body: opts.body });
      if (opts.method === 'POST') return { ok: true, status: 200, json: async () => ({}) };
      return { ok: false, status: 404, json: async () => ({}) };
    }
  });
  assert.equal(out.ok, true);
  assert.equal(out.models[0].id, 'gpt-6-luna');
  assert.equal(calls[0].method, 'GET');
  assert.equal(calls[1].method, 'POST');
  assert.match(calls[1].url, /\/openai\/v1\/responses$/);
  assert.match(calls[1].body, /gpt-6-luna/);
  assert.equal(calls[1].headers['content-type'], 'application/json');
  assert.ok(JSON.parse(calls[1].body).max_output_tokens >= 16);
});

test('Azure resource discovery lists only the deployments on the endpoint', async () => {
  const calls = [];
  const out = await discoverProviderModels({
    kind: 'azure-foundry',
    endpoint: 'https://example.services.ai.azure.com/openai/v1'
  }, 'foundry-key', {
    fetchImpl: async (url) => {
      calls.push(url);
      if (url.includes('/openai/deployments')) {
        return { ok: true, status: 200, json: async () => ({ data: [
          { id: 'gpt-6-luna', model: 'gpt-6-luna-2026-05-01', status: 'succeeded' },
          { id: 'old-deploy', model: 'gpt-5', status: 'deleting' },
          { id: 'embed', model: 'text-embedding-4' }
        ] }) };
      }
      return { ok: true, status: 200, json: async () => ({ data: [{ id: 'catalog-model-a' }, { id: 'catalog-model-b' }] }) };
    }
  });
  assert.equal(out.ok, true);
  assert.equal(out.source, 'deployments');
  assert.equal(calls.length, 1);
  assert.equal(calls[0], 'https://example.services.ai.azure.com/openai/deployments?api-version=2022-12-01');
  assert.deepEqual(out.models.map((m) => m.id), ['gpt-6-luna', 'embed']);
  assert.equal(out.models[0].label, 'gpt-6-luna-2026-05-01');
});

test('Azure discovery falls back to the full catalog and says so', async () => {
  const out = await discoverProviderModels({
    kind: 'azure-openai',
    endpoint: 'https://example.openai.azure.com/openai/v1'
  }, 'key-12345678', {
    fetchImpl: async (url) => url.includes('/openai/deployments')
      ? { ok: false, status: 404, json: async () => ({}) }
      : { ok: true, status: 200, json: async () => ({ data: [{ id: 'catalog-model-a' }] }) }
  });
  assert.equal(out.ok, true);
  assert.equal(out.source, 'catalog');
  assert.match(out.note, /not only your deployments/);
});

test('Azure deployment list stops on a rejected key instead of showing the catalog', async () => {
  const out = await discoverProviderModels({
    kind: 'azure-foundry',
    endpoint: 'https://example.services.ai.azure.com/openai/v1'
  }, 'bad-key-0000', {
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({}) })
  });
  assert.equal(out.ok, false);
  assert.equal(out.error, 'http_401');
});

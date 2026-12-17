import test from 'node:test';
import assert from 'node:assert/strict';
import { azureResourceName, piAzureProviderKey, piAzureKeyEnvName, scopedKeyEnvName } from '../src/provider-kinds.mjs';

test('scopedKeyEnvName derives Azure key names from the provider id', () => {
  for (const kind of ['azure-foundry', 'azure-openai']) {
    const provider = { id: 'azure-openai-1', kind };
    assert.equal(scopedKeyEnvName(provider), 'A2M_AZURE_OPENAI_1_API_KEY');
    assert.equal(scopedKeyEnvName({ ...provider, auth: { envKey: 'MY_KEY' } }), 'MY_KEY');
    assert.equal(scopedKeyEnvName({ ...provider, auth: { envKey: '_MY_KEY' } }), '_MY_KEY');
    for (const envKey of ['', 'mixed_Case', 'INVALID-KEY', 123]) {
      assert.equal(scopedKeyEnvName({ ...provider, auth: { envKey } }), 'A2M_AZURE_OPENAI_1_API_KEY');
    }
  }
  assert.equal(scopedKeyEnvName({ id: '', kind: 'azure-foundry', auth: { envKey: 'MY_KEY' } }), '');
  assert.equal(scopedKeyEnvName({ id: 'openrouter-main', kind: 'openrouter', auth: { envKey: 'MY_KEY' } }), '');
  assert.equal(scopedKeyEnvName(null), '');
});

test('azureResourceName is the first host label of an Azure endpoint', () => {
  assert.equal(azureResourceName('https://malky-misqeot6-eastus2.openai.azure.com'), 'malky-misqeot6-eastus2');
  assert.equal(azureResourceName('https://fender-2765-resource.services.ai.azure.com/openai/v1'), 'fender-2765-resource');
  assert.equal(azureResourceName('https://example.services.ai.azure.com/api/projects/demo'), 'example');
  assert.equal(azureResourceName('https://Example.OpenAI.Azure.com/openai/v1'), 'example');
  assert.equal(azureResourceName('https://example.openai.azure.com:443/openai/v1'), 'example');
});

test('azureResourceName returns empty for empty, invalid or non-Azure hosts', () => {
  for (const endpoint of ['', 'not a url', 'https://api.openai.com/v1', 'https://azure.com', 'https://gateway.example.com/openai/v1']) {
    assert.equal(azureResourceName(endpoint), '', endpoint);
  }
});

test('piAzureProviderKey names the resource-keyed pi provider', () => {
  assert.equal(piAzureProviderKey({ kind: 'azure-foundry', endpoint: 'https://malky-misqeot6-eastus2.openai.azure.com' }), 'azure-malky-misqeot6-eastus2');
  assert.equal(piAzureProviderKey({ kind: 'azure-foundry', endpoint: 'https://fender-2765-resource.services.ai.azure.com/openai/v1' }), 'azure-fender-2765-resource');
  assert.equal(piAzureProviderKey({ kind: 'azure-foundry', baseUrl: 'https://malky-misqeot6-eastus2.openai.azure.com' }), 'azure-malky-misqeot6-eastus2');
});

test('a provider whose endpoint names no resource keeps the shared azure key', () => {
  for (const endpoint of ['', 'not a url', 'https://gateway.example.com/openai/v1']) {
    assert.equal(piAzureProviderKey({ kind: 'azure-foundry', endpoint }), '', endpoint);
  }
  assert.equal(piAzureProviderKey({ kind: 'openrouter', endpoint: 'https://malky-misqeot6-eastus2.openai.azure.com' }), '');
  assert.equal(piAzureProviderKey(null), '');
});

test('piAzureKeyEnvName names the per-resource key variable', () => {
  assert.equal(piAzureKeyEnvName({ kind: 'azure-foundry', endpoint: 'https://malky-misqeot6-eastus2.openai.azure.com' }), 'AZURE_OPENAI_API_KEY_MALKY_MISQEOT6_EASTUS2');
  assert.equal(piAzureKeyEnvName({ kind: 'azure-foundry', endpoint: 'https://fender-2765-resource.services.ai.azure.com/openai/v1' }), 'AZURE_OPENAI_API_KEY_FENDER_2765_RESOURCE');
  assert.equal(piAzureKeyEnvName({ kind: 'azure-foundry', endpoint: 'https://gateway.example.com/openai/v1' }), '');
});

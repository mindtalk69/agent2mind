import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/provider-display.js';

const { azureResourceName, providerDisplayName } = globalThis.PROVIDER_DISPLAY;

const FOUNDRY_ENDPOINT =
  'https://malky-misqeot6-eastus2.services.ai.azure.com/api/projects/malky-project';
const OPENAI_ENDPOINT =
  'https://fender-2765-resource.openai.azure.com/openai/deployments/gpt-4o/chat/completions?api-version=2024-12-01-preview';

const foundryFixture = {
  id: 'azure-openai-1',
  kind: 'azure-foundry',
  label: 'malky-eastus2',
  endpoint: FOUNDRY_ENDPOINT
};
const openrouterFixture = {
  id: 'openrouter',
  kind: 'openrouter',
  label: 'OpenRouter',
  endpoint: 'https://openrouter.ai/api/v1'
};

test('azureResourceName returns the first host label for Azure endpoints', () => {
  assert.equal(azureResourceName(FOUNDRY_ENDPOINT), 'malky-misqeot6-eastus2');
  assert.equal(azureResourceName(OPENAI_ENDPOINT), 'fender-2765-resource');
});

test('azureResourceName returns empty for missing, invalid or non-Azure hosts', () => {
  assert.equal(azureResourceName(''), '');
  assert.equal(azureResourceName('not a url'), '');
  assert.equal(azureResourceName('https://api.openai.com/v1'), '');
});

test('providerDisplayName appends the resource for Azure-kind providers', () => {
  assert.equal(
    providerDisplayName(foundryFixture, [foundryFixture, openrouterFixture]),
    'malky-eastus2 · malky-misqeot6-eastus2'
  );
});

test('providerDisplayName returns the plain label for non-Azure providers', () => {
  assert.equal(
    providerDisplayName(openrouterFixture, [foundryFixture, openrouterFixture]),
    'OpenRouter'
  );
});

test('providerDisplayName shows no duplicate when the label equals the resource', () => {
  const same = { ...foundryFixture, label: 'malky-misqeot6-eastus2' };
  assert.equal(providerDisplayName(same, [same]), 'malky-misqeot6-eastus2');
});

test('providerDisplayName falls back to the label for custom-domain endpoints', () => {
  const custom = { ...foundryFixture, endpoint: 'https://models.example.com/v1' };
  assert.equal(providerDisplayName(custom, [custom]), 'malky-eastus2');
});

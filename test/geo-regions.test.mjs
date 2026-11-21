import test from 'node:test';
import assert from 'node:assert/strict';
import '../public/geo-regions.js';

const GEO = globalThis.A2MGeoRegions;

test('geo-regions exposes a resolver with curated tables', () => {
  assert.ok(GEO, 'A2MGeoRegions global is set');
  assert.equal(typeof GEO.resolveProviderLocation, 'function');
  assert.ok(GEO.CLOUD_REGIONS.eastus, 'azure regions present');
  assert.ok(GEO.PROVIDER_HQ.openai, 'vendor HQ present');
});

test('azure endpoint with region resolves to coordinates with source configured', () => {
  const at = GEO.resolveProviderLocation({
    endpoint: 'https://fender-2765-resource.openai.azure.com',
    region: 'eastus2',
    providerId: 'azure'
  });
  assert.ok(at, 'region resolves even for custom resource endpoints');
  assert.equal(at.source, 'configured');
  assert.equal(at.lat, 37.5);
  assert.equal(at.lon, -79);
});

test('azure cognitive-services hostname parses its region as configured', () => {
  const at = GEO.resolveProviderLocation({
    endpoint: 'https://westeurope.api.cognitive.microsoft.com/v1',
    providerId: 'azure'
  });
  assert.ok(at);
  assert.equal(at.source, 'configured');
  assert.equal(at.label, 'westeurope');
});

test('single-vendor endpoint without region resolves to HQ with source approx', () => {
  const at = GEO.resolveProviderLocation({
    endpoint: 'https://api.anthropic.com/v1/messages',
    providerId: 'anthropic'
  });
  assert.ok(at);
  assert.equal(at.source, 'approx');
  assert.match(at.label, /approx/);
});

test('unknown provider is omitted (null), never guessed', () => {
  assert.equal(GEO.resolveProviderLocation({
    endpoint: 'https://models.example-internal.dev/v1',
    providerId: 'mystery'
  }), null);
  assert.equal(GEO.resolveProviderLocation({ endpoint: '', providerId: 'mystery' }), null);
  assert.equal(GEO.resolveProviderLocation({ providerId: 'mystery' }), null);
});

test('router endpoints are omitted per the DECISION, not placed at HQ', () => {
  assert.equal(GEO.resolveProviderLocation({
    endpoint: 'https://openrouter.ai/api/v1/chat',
    providerId: 'openrouter'
  }), null);
  assert.equal(GEO.resolveProviderLocation({
    endpoint: 'https://openrouter.ai/api/v1/chat',
    providerId: 'pi'
  }), null, 'router host omits even for a non-router id');
  assert.equal(GEO.resolveProviderLocation({ providerId: 'vendor' }), null);
  assert.equal(GEO.resolveProviderLocation({ providerId: 'native' }), null);
  assert.ok(GEO.isRouterEndpoint('https://openrouter.ai/api/v1', 'x'));
  assert.equal(GEO.isRouterEndpoint('https://api.anthropic.com/v1', 'anthropic'), false);
});

test('custom azure resource endpoint without region is omitted, not HQ-guessed', () => {
  assert.equal(GEO.resolveProviderLocation({
    endpoint: 'https://fender-2765-resource.openai.azure.com',
    providerId: 'azure'
  }), null);
});

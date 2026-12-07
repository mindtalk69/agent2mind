import test from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTERS, adapterFor, canBind, providerEnv, providerConfigChange, piModels, sameEndpoint } from '../src/provider-adapters.mjs';

const provider = { id: 'azure-main', kind: 'azure-foundry', endpoint: 'https://example.openai.azure.com/openai/v1', wireApi: 'chat' };
const target = { home: '/target/account' };

test('all managed renderers use the target, return before hashes and never write', () => {
  for (const agent of ['codex', 'goose', 'pi', 'opencode', 'cline']) {
    let writes = 0;
    const fs = { readFileSync: () => '', writeFileSync: () => { writes++; }, mkdirSync: () => { writes++; }, renameSync: () => { writes++; } };
    const p = agent === 'cline' ? { ...provider, kind: 'custom-openai' } : provider;
    const changes = adapterFor(agent).render({ provider: p, model: { id: 'model', deployment: 'deployment', wireApi: 'responses' }, target, fs });
    assert.ok(changes.length);
    for (const change of changes) {
      assert.ok(change.file.startsWith(target.home + '/'));
      assert.equal(change.before, '');
      assert.equal(change.hash, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    }
    assert.deepEqual(adapterFor(agent).render({ provider: p, model: { id: 'model', deployment: 'deployment', wireApi: 'responses' }, target, fs }), changes);
    assert.equal(writes, 0);
  }
});

test('OpenCode model wireApi overrides provider chat protocol', () => {
  const [change] = adapterFor('opencode').render({ provider, model: { id: 'model', deployment: 'deployment', wireApi: 'responses' }, target, fs: { readFileSync: () => '' } });
  const config = JSON.parse(change.after);
  assert.equal(config.provider['azure-main'].npm, '@ai-sdk/openai');
  assert.equal(config.model, 'azure-main/deployment');
  assert.equal(provider.wireApi, 'chat');
});

test('unmanaged and native renderers return no changes with a reason', () => {
  assert.equal(adapterFor('qwen').managed, false);
  for (const [agent, p] of [['qwen', provider], ['codex', null]]) {
    const changes = adapterFor(agent).render({ provider: p });
    assert.deepEqual(changes, []);
    assert.match(changes.reason, /app-managed/);
  }
  assert.throws(() => adapterFor('codex').render({ provider }), /target home/);
});

test('Azure OpenAI env exports the resource root', () => {
  const root = 'https://res.services.ai.azure.com';
  for (const suffix of ['/openai/v1', '/openai', '/openai/v1/', '']) {
    const endpoint = root + suffix;
    const out = providerEnv({ kind: 'azure-openai', endpoint });
    assert.equal(out.AZURE_OPENAI_ENDPOINT, root, endpoint);
  }
});

test('Azure OpenAI env decides whether to export an API version from the configured endpoint', () => {
  const endpoint = 'https://res.services.ai.azure.com';
  const provider = { kind: 'azure-openai', apiVersion: '2025-04-01-preview' };
  assert.equal('AZURE_OPENAI_API_VERSION' in providerEnv({ ...provider, endpoint: endpoint + '/openai/v1' }), false);
  assert.equal(providerEnv({ ...provider, endpoint }).AZURE_OPENAI_API_VERSION, provider.apiVersion);
});

test('dsh is an env-only adapter that binds native and DeepSeek only', () => {
  const adapter = ADAPTERS.dsh;
  assert.ok(adapter, 'dsh has an adapter');
  assert.deepEqual(adapter.supports, ['native', 'deepseek']);
  assert.match(adapter.writes, /^env only \(DEEPSEEK_API_KEY, DEEPSEEK_BASE_URL when set\)$/);
  assert.match(adapter.note, /credentials store/, 'native means dsh\'s own credentials store');
  assert.equal(canBind('dsh', 'native').ok, true);
  assert.equal(canBind('dsh', { id: 'deepseek-main', kind: 'deepseek' }).ok, true);
  const refused = canBind('dsh', { id: 'or', kind: 'openrouter' });
  assert.equal(refused.ok, false);
  assert.equal(refused.reason, 'DSH does not support openrouter (supports: native, deepseek)');
});

test('dsh env is the vault key reference plus only an operator-set base URL', () => {
  const out = providerEnv(
    { id: 'deepseek-main', kind: 'deepseek' },
    { agentId: 'dsh', keyFile: '/state/providers/deepseek-main.key' }
  );
  assert.deepEqual(out, {
    DEEPSEEK_API_KEY: '$(cat "/state/providers/deepseek-main.key" 2>/dev/null)'
  });
  // The kind default — the Settings form prefill, with or without a trailing
  // slash — is not an override: dsh's own route already points there, and
  // exporting the bare host made every request fail HTTP_404 (DSH1b).
  for (const endpoint of ['https://api.deepseek.com', 'https://api.deepseek.com/']) {
    const withDefault = providerEnv(
      { id: 'deepseek-main', kind: 'deepseek', endpoint },
      { agentId: 'dsh', keyValue: 'sentinel-deepseek-key-value' }
    );
    assert.deepEqual(withDefault, {
      DEEPSEEK_API_KEY: 'sentinel-deepseek-key-value'
    });
  }
  // The same default in another spelling — upper-case host or an explicit
  // default port — is still the default, not an override.
  for (const endpoint of ['https://API.DEEPSEEK.COM', 'https://api.deepseek.com:443/']) {
    const withDefault = providerEnv(
      { id: 'deepseek-main', kind: 'deepseek', endpoint },
      { agentId: 'dsh', keyValue: 'sentinel-deepseek-key-value' }
    );
    assert.deepEqual(withDefault, {
      DEEPSEEK_API_KEY: 'sentinel-deepseek-key-value'
    }, endpoint);
  }
  // A query difference from the kind default is a real override and is
  // exported with the configured value unchanged (codebuddy r3 N1): a future
  // refactor that stops comparing against the kind default would regress this
  // while the sameEndpoint unit test stayed green.
  const withQuery = providerEnv(
    { id: 'deepseek-main', kind: 'deepseek', endpoint: 'https://api.deepseek.com/?x=1' },
    { agentId: 'dsh', keyValue: 'sentinel-deepseek-key-value' }
  );
  assert.deepEqual(withQuery, {
    DEEPSEEK_API_KEY: 'sentinel-deepseek-key-value',
    DEEPSEEK_BASE_URL: 'https://api.deepseek.com/?x=1'
  });
  const withEndpoint = providerEnv(
    { id: 'deepseek-main', kind: 'deepseek', endpoint: 'https://proxy.example/v1' },
    { agentId: 'dsh', keyValue: 'sentinel-deepseek-key-value' }
  );
  assert.deepEqual(withEndpoint, {
    DEEPSEEK_API_KEY: 'sentinel-deepseek-key-value',
    DEEPSEEK_BASE_URL: 'https://proxy.example/v1'
  });
});

// The endpoint comparison is what decides "override or built-in route". A
// query or fragment difference counts as different: `https://api.deepseek.com/?x=1`
// is not the kind default, so dsh exports it as an override. Host case and an
// explicit default port are still normalized by URL, and unparseable text
// falls back to the trimmed string comparison.
test('sameEndpoint treats a query or fragment difference as a different endpoint', () => {
  assert.equal(sameEndpoint('https://api.deepseek.com', 'https://api.deepseek.com/'), true);
  assert.equal(sameEndpoint('https://API.DEEPSEEK.COM', 'https://api.deepseek.com:443/'), true);
  assert.equal(sameEndpoint('https://api.deepseek.com/?x=1', 'https://api.deepseek.com'), false);
  assert.equal(sameEndpoint('https://api.deepseek.com/?x=1', 'https://api.deepseek.com/?x=1'), true);
  assert.equal(sameEndpoint('https://api.deepseek.com/#frag', 'https://api.deepseek.com'), false);
  assert.equal(sameEndpoint('https://api.deepseek.com/v1', 'https://api.deepseek.com'), false);
  assert.equal(sameEndpoint('not a url', 'not a url'), true);
  assert.equal(sameEndpoint('not a url', ''), false);
});

test('dsh renders no file changes; its configuration is app-managed', () => {
  assert.equal(adapterFor('dsh').managed, false);
  const p = { id: 'deepseek-main', kind: 'deepseek', endpoint: 'https://api.deepseek.com' };
  assert.equal(providerConfigChange('dsh', p, { model: 'deepseek-v4-pro' }), null);
  const changes = adapterFor('dsh').render({ provider: p });
  assert.deepEqual(changes, []);
  assert.match(changes.reason, /app-managed/);
});

const azureProvider = { id: 'azure-main', kind: 'azure-foundry', endpoint: 'https://example.services.ai.azure.com/openai/v1' };
const piHome = '/tmp/a2m-pi-adapters-test';

test('piModels picks azure-openai-responses for gpt-*/o* deployments', () => {
  for (const id of ['gpt-6-astra', 'gpt-6.1-sol', 'gpt-6-luna', 'GPT-6-Astra', 'o3']) {
    const out = piModels('', azureProvider, { model: id, home: piHome });
    assert.equal(out.file, piHome + '/.pi/agent/models.json');
    const models = JSON.parse(out.after).providers.azure.models;
    assert.deepEqual(models, [{ id, name: id, api: 'azure-openai-responses' }], id);
  }
});

test('piModels keeps openai-completions for other deployments', () => {
  for (const id of ['grok-4.7', 'deployment-b']) {
    const models = JSON.parse(piModels('', azureProvider, { model: id, home: piHome }).after).providers.azure.models;
    assert.deepEqual(models, [{ id, name: id, api: 'openai-completions' }], id);
  }
});

test('piModels keeps existing models with their api and replaces only the target id', () => {
  const raw = JSON.stringify({
    providers: {
      azure: {
        apiKey: '$AZURE_OPENAI_API_KEY',
        models: [
          { id: 'gpt-6.1-sol', name: 'gpt-6.1-sol', api: 'azure-openai-responses' },
          { id: 'grok-4.7', name: 'grok-4.7', api: 'openai-completions' },
          { id: 'gpt-6-astra', name: 'old-name', api: 'openai-completions' }
        ]
      },
      openrouter: { models: [{ id: 'some/model' }] }
    }
  });
  const j = JSON.parse(piModels(raw, azureProvider, { model: 'gpt-6-astra', home: piHome }).after);
  assert.deepEqual(j.providers.azure.models, [
    { id: 'gpt-6.1-sol', name: 'gpt-6.1-sol', api: 'azure-openai-responses' },
    { id: 'grok-4.7', name: 'grok-4.7', api: 'openai-completions' },
    { id: 'gpt-6-astra', name: 'gpt-6-astra', api: 'azure-openai-responses' }
  ]);
  assert.deepEqual(j.providers.openrouter, { models: [{ id: 'some/model' }] });
});

test('piModels refuses invalid JSON', () => {
  assert.throws(
    () => piModels('{not json', azureProvider, { model: 'gpt-6-astra', home: piHome }),
    /pi models\.json is not valid JSON/
  );
});

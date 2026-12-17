import test from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTERS, adapterFor, canBind, codexProfile, opencodeConfig, providerEnv, providerConfigChange, piModels, piSettings, sameEndpoint, agentModelFlag } from '../src/provider-adapters.mjs';

const provider = { id: 'azure-main', kind: 'azure-foundry', endpoint: 'https://example.openai.azure.com/openai/v1', wireApi: 'chat' };
const target = { home: '/target/account' };

test('all managed renderers use the target, return before hashes and never write', () => {
  for (const agent of ['codex', 'goose', 'pi', 'opencode', 'cline', 'aider']) {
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

test('Aider binds native and Foundry only and uses the OpenAI model route for Foundry', () => {
  assert.equal(canBind('aider', 'native').ok, true);
  assert.equal(canBind('aider', provider).ok, true);
  assert.equal(canBind('aider', provider).experimental, true);
  assert.equal(agentModelFlag('aider', provider, 'gpt-5.5'), 'openai/gpt-5.5');
  assert.equal(agentModelFlag('aider', provider, 'openai/gpt-5.5'), 'openai/gpt-5.5');
  assert.equal(agentModelFlag('aider', 'native', 'gpt-5.5'), 'gpt-5.5');
  for (const kind of ['openrouter', 'azure-openai', 'openai']) {
    assert.equal(canBind('aider', { kind }).ok, false);
    assert.equal(agentModelFlag('aider', { kind }, 'gpt-5.5'), 'gpt-5.5');
  }
});

test('Aider exports only the vault reference and both OpenAI v1 base names', () => {
  const keyFile = '/state/providers/example.key';
  for (const endpoint of ['https://example.openai.azure.com', provider.endpoint]) {
    assert.deepEqual(providerEnv({ ...provider, endpoint }, { agentId: 'aider', model: 'gpt-5.5', keyFile }), {
      OPENAI_API_KEY: '$(cat "/state/providers/example.key" 2>/dev/null)',
      OPENAI_API_BASE: provider.endpoint,
      OPENAI_BASE_URL: provider.endpoint
    });
  }
});

test('OpenCode model wireApi overrides provider chat protocol', () => {
  const [change] = adapterFor('opencode').render({ provider, model: { id: 'model', deployment: 'deployment', wireApi: 'responses' }, target, fs: { readFileSync: () => '' } });
  const config = JSON.parse(change.after);
  assert.equal(config.provider['azure-main'].npm, '@ai-sdk/openai');
  assert.equal(config.model, 'azure-main/deployment');
  assert.equal(provider.wireApi, 'chat');
});

test('Codex and OpenCode reference separate vault exports for two Foundry providers', () => {
  const options = { home: target.home, model: 'deployment' };
  let raw = '';
  for (const [id, host, envKey] of [
    ['azure-openai-1', 'first', 'A2M_AZURE_OPENAI_1_API_KEY'],
    ['azure-foundry-2', 'second', 'A2M_AZURE_FOUNDRY_2_API_KEY']
  ]) {
    const endpoint = `https://${host}.openai.azure.com`;
    const p = { id, kind: 'azure-foundry', endpoint };
    const keyFile = `/state/providers/${id}.key`;
    for (const agentId of ['codex', 'opencode']) {
      assert.deepEqual(providerEnv(p, { agentId, keyFile }), {
        AZURE_FOUNDRY_ENDPOINT: endpoint,
        [envKey]: `$(cat "${keyFile}" 2>/dev/null)`
      });
    }
    const profile = codexProfile(p, options);
    assert.equal(profile.file, `${options.home}/.codex/${id}.config.toml`);
    assert.ok(profile.after.includes(`env_key = "${envKey}"`));
    assert.ok(profile.after.includes(`base_url = "${endpoint}/openai/v1"`));
    raw = opencodeConfig(raw, p, options).after;
  }
  const { provider: entries } = JSON.parse(raw);
  assert.deepEqual(entries['azure-openai-1'].options, {
    baseURL: 'https://first.openai.azure.com/openai/v1', apiKey: '{env:A2M_AZURE_OPENAI_1_API_KEY}'
  });
  assert.deepEqual(entries['azure-foundry-2'].options, {
    baseURL: 'https://second.openai.azure.com/openai/v1', apiKey: '{env:A2M_AZURE_FOUNDRY_2_API_KEY}'
  });
});

test('Azure key exports and configs honor a custom name and fall back for an empty id', () => {
  const options = { home: target.home, model: 'deployment' };
  const keyFile = '/state/providers/azure-main.key';
  const keyRef = `$(cat "${keyFile}" 2>/dev/null)`;
  const custom = { ...provider, auth: { envKey: 'MY_KEY' } };
  const empty = { ...provider, id: '' };
  for (const agentId of ['codex', 'opencode']) {
    assert.equal(providerEnv(custom, { agentId, keyFile }).MY_KEY, keyRef);
    assert.equal(providerEnv(empty, { agentId, keyFile }).AZURE_FOUNDRY_API_KEY, keyRef);
  }
  assert.match(codexProfile(custom, options).after, /env_key = "MY_KEY"/);
  assert.equal(JSON.parse(opencodeConfig('', custom, options).after).provider[custom.id].options.apiKey, '{env:MY_KEY}');
  assert.equal(JSON.parse(opencodeConfig('', empty, options).after).provider['azure-foundry'].options.apiKey, '{env:AZURE_FOUNDRY_API_KEY}');
});

test('Azure bindings for other agents and non-Azure Codex and OpenCode bindings keep their key names', () => {
  const keyFile = '/state/providers/example.key';
  const keyRef = `$(cat "${keyFile}" 2>/dev/null)`;
  const options = { home: target.home, model: 'deployment' };
  assert.deepEqual(providerEnv(provider, { agentId: 'goose', keyFile }), {
    AZURE_FOUNDRY_ENDPOINT: 'https://example.openai.azure.com', AZURE_FOUNDRY_API_KEY: keyRef
  });
  const router = { id: 'router-main', kind: 'openrouter' };
  assert.equal(providerEnv(router, { agentId: 'codex', keyFile }).OPENROUTER_API_KEY, keyRef);
  assert.match(codexProfile(router, options).after, /env_key = "OPENROUTER_API_KEY"/);
  for (const [kind, envKey] of [['opencode-go', 'OPENCODE_GO_API_KEY'], ['sumopod', 'SUMOPOD_API_KEY']]) {
    const p = { id: kind, kind };
    assert.equal(providerEnv(p, { agentId: 'opencode', keyFile })[envKey], keyRef);
    assert.equal(JSON.parse(opencodeConfig('', p, options).after).provider[kind].options.apiKey, `{env:${envKey}}`);
  }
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
    const entry = JSON.parse(out.after).providers['azure-example'];
    assert.deepEqual(entry.models, [{ id, name: id, api: 'azure-openai-responses' }], id);
    assert.equal(entry.baseUrl, 'https://example.services.ai.azure.com');
    assert.equal(entry.apiKey, '$AZURE_OPENAI_API_KEY_EXAMPLE');
  }
});

test('piModels keeps openai-completions for other deployments', () => {
  for (const id of ['grok-4.7', 'deployment-b']) {
    const models = JSON.parse(piModels('', azureProvider, { model: id, home: piHome }).after).providers['azure-example'].models;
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
  assert.deepEqual(j.providers['azure-example'].models, [
    { id: 'gpt-6-astra', name: 'gpt-6-astra', api: 'azure-openai-responses' }
  ]);
  assert.equal(j.providers['azure-example'].apiKey, '$AZURE_OPENAI_API_KEY_EXAMPLE');
  // The existing shared `azure` entry another resource (or an older run) wrote
  // is not this provider's entry: it stays byte-for-byte.
  assert.equal(j.providers.azure.apiKey, '$AZURE_OPENAI_API_KEY');
  assert.equal(j.providers.azure.models.length, 3);
  assert.deepEqual(j.providers.openrouter, { models: [{ id: 'some/model' }] });
});

test('two azure-foundry providers leave two resource entries and the azure entry untouched', () => {
  const raw = JSON.stringify({
    providers: {
      azure: {
        baseUrl: 'https://old.openai.azure.com',
        apiKey: '$AZURE_OPENAI_API_KEY',
        models: [{ id: 'legacy', name: 'legacy', api: 'openai-completions' }]
      }
    }
  });
  const fender = { id: 'fender', kind: 'azure-foundry', endpoint: 'https://fender-2765-resource.services.ai.azure.com/openai/v1' };
  const malky = { id: 'malky', kind: 'azure-foundry', endpoint: 'https://malky-misqeot6-eastus2.openai.azure.com' };
  const j = JSON.parse(piModels(piModels(raw, fender, { model: 'gpt-6-astra', home: piHome }).after, malky, { model: 'gpt-6-astra', home: piHome }).after);
  assert.deepEqual(j.providers.azure, {
    baseUrl: 'https://old.openai.azure.com',
    apiKey: '$AZURE_OPENAI_API_KEY',
    models: [{ id: 'legacy', name: 'legacy', api: 'openai-completions' }]
  });
  assert.equal(j.providers['azure-fender-2765-resource'].baseUrl, 'https://fender-2765-resource.services.ai.azure.com');
  assert.equal(j.providers['azure-fender-2765-resource'].apiKey, '$AZURE_OPENAI_API_KEY_FENDER_2765_RESOURCE');
  assert.deepEqual(j.providers['azure-fender-2765-resource'].models, [{ id: 'gpt-6-astra', name: 'gpt-6-astra', api: 'azure-openai-responses' }]);
  assert.equal(j.providers['azure-malky-misqeot6-eastus2'].baseUrl, 'https://malky-misqeot6-eastus2.openai.azure.com');
  assert.equal(j.providers['azure-malky-misqeot6-eastus2'].apiKey, '$AZURE_OPENAI_API_KEY_MALKY_MISQEOT6_EASTUS2');
});

test('a provider whose endpoint names no resource keeps the shared azure entry', () => {
  const gateway = { id: 'azure-gw', kind: 'azure-foundry', endpoint: 'https://gateway.example.com/openai/v1' };
  const j = JSON.parse(piModels('', gateway, { model: 'gpt-6-astra', home: piHome }).after);
  assert.deepEqual(Object.keys(j.providers), ['azure']);
  assert.equal(j.providers.azure.baseUrl, 'https://gateway.example.com');
  assert.equal(j.providers.azure.apiKey, '$AZURE_OPENAI_API_KEY');
});

test('piSettings selects the resource-keyed provider and keeps the bare model', () => {
  const out = JSON.parse(piSettings('', azureProvider, { model: 'gpt-6-astra' }).after);
  assert.equal(out.defaultProvider, 'azure-example');
  assert.equal(out.defaultModel, 'gpt-6-astra');
  const gateway = { id: 'azure-gw', kind: 'azure-foundry', endpoint: 'https://gateway.example.com/openai/v1' };
  assert.equal(JSON.parse(piSettings('', gateway, { model: 'm' }).after).defaultProvider, 'azure');
});

test('piModels refuses invalid JSON', () => {
  assert.throws(
    () => piModels('{not json', azureProvider, { model: 'gpt-6-astra', home: piHome }),
    /pi models\.json is not valid JSON/
  );
});

test('a resource-keyed pi launch exports its own key variable and never the shared URL', () => {
  const malky = { id: 'malky', kind: 'azure-foundry', endpoint: 'https://malky-misqeot6-eastus2.openai.azure.com' };
  const fender = { id: 'fender', kind: 'azure-foundry', endpoint: 'https://fender-2765-resource.services.ai.azure.com/openai/v1' };
  const malkyEnv = providerEnv(malky, { keyValue: 'malky-key-value', model: 'gpt-6-astra', agentId: 'pi' });
  const fenderEnv = providerEnv(fender, { keyValue: 'fender-key-value', model: 'gpt-6-astra', agentId: 'pi' });
  // Pi 1.10.0 gives a shared AZURE_OPENAI_BASE_URL precedence over the selected
  // provider's baseUrl, which sent one resource's key to the other's endpoint.
  for (const env of [malkyEnv, fenderEnv]) {
    assert.equal('AZURE_OPENAI_BASE_URL' in env, false);
    assert.equal('AZURE_OPENAI_API_KEY' in env, false);
  }
  assert.equal(malkyEnv.AZURE_OPENAI_API_KEY_MALKY_MISQEOT6_EASTUS2, 'malky-key-value');
  assert.equal(fenderEnv.AZURE_OPENAI_API_KEY_FENDER_2765_RESOURCE, 'fender-key-value');
  // Two resources never share a key variable.
  assert.equal(malkyEnv.AZURE_OPENAI_API_KEY_FENDER_2765_RESOURCE, undefined);
  assert.equal(fenderEnv.AZURE_OPENAI_API_KEY_MALKY_MISQEOT6_EASTUS2, undefined);
  // The keyFile form references the vault file like the shared name did.
  const fromFile = providerEnv(malky, { keyFile: '/state/providers/malky.key', agentId: 'pi' });
  assert.equal(fromFile.AZURE_OPENAI_API_KEY_MALKY_MISQEOT6_EASTUS2, '$(cat "/state/providers/malky.key" 2>/dev/null)');
  // The Foundry kind names stay shared so the launcher and probes keep working.
  assert.equal(malkyEnv.AZURE_FOUNDRY_API_KEY, 'malky-key-value');
  assert.equal(malkyEnv.AZURE_FOUNDRY_ENDPOINT, 'https://malky-misqeot6-eastus2.openai.azure.com');
});

test('a pi provider without a resource name keeps the shared AZURE_OPENAI_* env', () => {
  const gateway = { id: 'azure-gw', kind: 'azure-foundry', endpoint: 'https://gateway.example.com/openai/v1' };
  const env = providerEnv(gateway, { keyValue: 'gateway-key-value', model: 'gpt-6-astra', agentId: 'pi' });
  assert.equal(env.AZURE_OPENAI_BASE_URL, 'https://gateway.example.com');
  assert.equal(env.AZURE_OPENAI_API_KEY, 'gateway-key-value');
});

test('the launcher model flag qualifies resource-keyed pi and opencode providers', () => {
  const malky = { id: 'malky', kind: 'azure-foundry', endpoint: 'https://malky-misqeot6-eastus2.openai.azure.com' };
  assert.equal(agentModelFlag('pi', malky, 'gpt-6-astra'), 'azure-malky-misqeot6-eastus2/gpt-6-astra');
  // A provider without a resource name and every other agent keep the bare id.
  const gateway = { id: 'azure-gw', kind: 'azure-foundry', endpoint: 'https://gateway.example.com/openai/v1' };
  assert.equal(agentModelFlag('pi', gateway, 'gpt-6-astra'), 'gpt-6-astra');
  for (const agent of ['codex', 'goose', 'qwen', 'cline']) {
    assert.equal(agentModelFlag(agent, malky, 'gpt-6-astra'), 'gpt-6-astra', agent);
  }
  assert.equal(agentModelFlag('pi', { id: 'or', kind: 'openrouter' }, 'vendor/model'), 'vendor/model');
  // OpenCode addresses its config entry as <provider id>/<model> (unchanged).
  assert.equal(agentModelFlag('opencode', malky, 'gpt-6-astra'), 'malky/gpt-6-astra');
  assert.equal(agentModelFlag('pi', malky, ''), '');
});

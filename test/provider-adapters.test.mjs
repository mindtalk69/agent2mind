import test from 'node:test';
import assert from 'node:assert/strict';
import { adapterFor } from '../src/provider-adapters.mjs';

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

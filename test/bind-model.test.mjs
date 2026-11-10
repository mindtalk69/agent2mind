import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bindProvider } from '../src/provider-registry.mjs';

function providersFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-bind-'));
  const file = path.join(dir, 'providers.json');
  fs.writeFileSync(file, JSON.stringify({
    version: 1,
    providers: [{
      id: 'sumopod', kind: 'sumopod', label: 'SumoPod',
      endpoint: 'https://ai.sumopod.com/v1',
      models: [{ id: 'deepseek-v4.1-flash:netra' }]
    }]
  }, null, 2));
  return file;
}

const strategy = () => ({
  agents: [
    { id: 'cline', provider: 'native', providerFallback: [], providerModels: {}, model: '' },
    { id: 'opencode', provider: 'native', providerFallback: [], providerModels: {}, model: '' }
  ]
});

test('a provider binding writes the bound model to agent.model', () => {
  const out = bindProvider(strategy(), { agent: 'cline', provider: 'sumopod', model: 'deepseek-v4.1-flash:netra' }, { file: providersFile() });
  assert.equal(out.strategy.agents.find((a) => a.id === 'cline').model, 'deepseek-v4.1-flash:netra');
  assert.equal(out.strategy.agents.find((a) => a.id === 'cline').providerModels.sumopod, 'deepseek-v4.1-flash:netra');
});

test('OpenCode records the provider-qualified model it addresses', () => {
  const out = bindProvider(strategy(), { agent: 'opencode', provider: 'sumopod', model: 'deepseek-v4.1-flash:netra' }, { file: providersFile() });
  assert.equal(out.strategy.agents.find((a) => a.id === 'opencode').model, 'sumopod/deepseek-v4.1-flash:netra');
  // The provider-side id stays unqualified for the adapter writer.
  assert.equal(out.strategy.agents.find((a) => a.id === 'opencode').providerModels.sumopod, 'deepseek-v4.1-flash:netra');
});

test('binding without an explicit model falls back to the provider’s first model', () => {
  const out = bindProvider(strategy(), { agent: 'cline', provider: 'sumopod' }, { file: providersFile() });
  assert.equal(out.strategy.agents.find((a) => a.id === 'cline').model, 'deepseek-v4.1-flash:netra');
});

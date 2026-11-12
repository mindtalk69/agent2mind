import test from 'node:test';
import assert from 'node:assert/strict';
import { ADAPTERS, canBind, providerEnv, providerConfigChange } from '../src/provider-adapters.mjs';

test('qwen is a binding row with only the verified OpenAI-compatible kinds', () => {
  const adapter = ADAPTERS.qwen;
  assert.ok(adapter, 'qwen has an adapter');
  assert.equal(adapter.label, 'Qwen Code');
  assert.deepEqual(adapter.supports, ['native', 'openai', 'custom-openai', 'openrouter', 'opencode-go', 'sumopod']);
  assert.equal(canBind('qwen', 'native').ok, true);
  assert.equal(canBind('qwen', { kind: 'openai' }).ok, true);
  // The Azure and Anthropic auth paths are not verified for Qwen Code 0.26.1.
  assert.equal(canBind('qwen', { kind: 'azure-foundry' }).ok, false);
  assert.equal(canBind('qwen', { kind: 'anthropic' }).ok, false);
});

test('qwen env is the OPENAI_* triple for any supported kind', () => {
  const out = providerEnv(
    { kind: 'openrouter', endpoint: 'https://openrouter.ai/api/v1' },
    { agentId: 'qwen', keyFile: '/state/openrouter.key', model: 'qwen/qwen3-coder-flash' }
  );
  assert.deepEqual(out, {
    OPENAI_BASE_URL: 'https://openrouter.ai/api/v1',
    OPENAI_API_KEY: '$(cat "/state/openrouter.key" 2>/dev/null)',
    OPENAI_MODEL: 'qwen/qwen3-coder-flash'
  });
});

test('qwen falls back to the kind default base URL when the record omits it', () => {
  const out = providerEnv({ kind: 'openrouter' }, { agentId: 'qwen' });
  assert.equal(out.OPENAI_BASE_URL, 'https://openrouter.ai/api/v1');
  assert.equal(out.OPENAI_API_KEY, undefined);
});

test('qwen has no settings writer, so Apply reports the file as manual', () => {
  const change = providerConfigChange('qwen', { kind: 'openai', endpoint: 'https://api.openai.com/v1' }, { model: 'gpt-6.1-sol' });
  assert.equal(change, null);
});

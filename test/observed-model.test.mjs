import test from 'node:test';
import assert from 'node:assert/strict';
import { modelFromEvent } from '../src/health.mjs';

test('observed model is read from the shapes the agents actually log', () => {
  assert.equal(modelFromEvent({ turn_context: { model: 'gpt-6.1-sol' } }), 'gpt-6.1-sol');
  assert.equal(modelFromEvent({ modelId: 'deepseek-v4-pro' }), 'deepseek-v4-pro');
  assert.equal(modelFromEvent({ message: { model: 'claude-sonnet-5' } }), 'claude-sonnet-5');
  assert.equal(modelFromEvent({ payload: { model: 'grok-4.7' } }), 'grok-4.7');
  assert.equal(modelFromEvent({ model: '<your-model-id>' }), null);
  assert.equal(modelFromEvent({ model_provider: 'openai' }), null);
  assert.equal(modelFromEvent(null), null);
});

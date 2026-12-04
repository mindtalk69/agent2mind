import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAgyModelsOutput } from '../src/agy.mjs';
import { parseCodexModels, parseCodexRunnableModels, parseGrokModels, providerModels } from '../src/providers.mjs';

test('parseAgyModelsOutput keeps tab-delimited ids only', () => {
  const out = parseAgyModelsOutput('progress line\nmodel-a\tModel A\nmodel-b\tModel B\nno-tab\n');
  assert.deepEqual(out, ['model-a', 'model-b']);
  assert.deepEqual(parseAgyModelsOutput('only prose\n'), []);
});

test('parseCodexModels hides hidden rows and keeps the visible order', () => {
  const out = parseCodexModels({ models: [
    { slug: 'gpt-6.1-sol', visibility: 'list' },
    { slug: 'gpt-reserve', visibility: 'hide' },
    { slug: 'gpt-6-astra', visibility: 'list' }
  ] });
  assert.deepEqual(out, ['gpt-6.1-sol', 'gpt-6-astra']);
});

test('parseCodexRunnableModels keeps API-supported hidden worker models in cache order', () => {
  const out = parseCodexRunnableModels({ models: [
    { slug: 'gpt-reserve', visibility: 'hide', supported_in_api: true },
    { slug: 'gpt-6.1-sol', visibility: 'list', supported_in_api: true },
    { slug: 'gpt-5.6-sol', visibility: 'hide', supported_in_api: true },
    { slug: 'gpt-5.6-terra', visibility: 'hide' },
    { slug: 'codex-auto-review', visibility: 'hide', supported_in_api: true },
    { slug: 'unsupported', visibility: 'hide', supported_in_api: false },
    { visibility: 'hide', supported_in_api: true }
  ] });
  assert.deepEqual(out, ['gpt-reserve', 'gpt-5.6-sol', 'gpt-5.6-terra']);
  assert.deepEqual(parseCodexRunnableModels(null), []);
});

test('parseGrokModels filters hidden and non-API models', () => {
  const out = parseGrokModels({ models: {
    'grok-4.7': { info: { hidden: false, supported_in_api: true } },
    'grok-4.6': { info: { hidden: true } },
    'grok-4.5': { info: { hidden: false, supported_in_api: false } }
  } });
  assert.deepEqual(out, ['grok-4.7']);
});

test('dsh exposes the built-in DeepSeek account catalog', () => {
  assert.deepEqual(providerModels('dsh'), ['deepseek-flash', 'deepseek-v4-pro']);
});

test('minimax-code exposes its native default model', () => {
  assert.deepEqual(providerModels('minimax-code'), ['minimax/MiniMax-M3.1-Flash']);
});

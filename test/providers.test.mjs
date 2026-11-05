import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAgyModelsOutput } from '../src/agy.mjs';
import { parseCodexModels, parseGrokModels, providerModels } from '../src/providers.mjs';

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

test('parseGrokModels filters hidden and non-API models', () => {
  const out = parseGrokModels({ models: {
    'grok-4.7': { info: { hidden: false, supported_in_api: true } },
    'grok-4.6': { info: { hidden: true } },
    'grok-4.5': { info: { hidden: false, supported_in_api: false } }
  } });
  assert.deepEqual(out, ['grok-4.7']);
});

test('dsh exposes the built-in DeepSeek account catalog', () => {
  assert.deepEqual(providerModels('dsh'), ['deepseek-v4-pro', 'deepseek-flash']);
});

test('minimax-code exposes its native default model', () => {
  assert.deepEqual(providerModels('minimax-code'), ['minimax/MiniMax-M3.1-Flash']);
});

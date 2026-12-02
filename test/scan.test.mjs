import test from 'node:test';
import assert from 'node:assert/strict';
import { providerModels } from '../src/providers.mjs';

test('dsh provider catalog lists deepseek-flash first as the scan default', () => {
  assert.deepEqual(providerModels('dsh'), ['deepseek-flash', 'deepseek-v4-pro']);
});

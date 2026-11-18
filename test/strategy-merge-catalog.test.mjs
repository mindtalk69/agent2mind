import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeFleet } from '../src/strategy.mjs';

const old = JSON.stringify({ lanes: [
  { agent: 'dsh', model: 'deepseek-flash', catalogModel: 'deepseek/deepseek-v4.1-flash-1017', caveats: ['alias note: see catalogModel', 'keep me'] },
  { agent: 'kimi', model: 'kimi-code/k3.1-pro', catalogModel: 'moonshotai/kimi-k3.1-pro', catalogFacts: 'all' }
] });

test('a changed model drops its catalog mapping and the mapping note; other caveats stay', () => {
  const m = mergeFleet(old, { lanes: [{ agent: 'dsh', model: 'deepseek-v4-pro' }, { agent: 'kimi', model: 'kimi-code/k3.1-pro' }] });
  const dsh = m.lanes.find((l) => l.agent === 'dsh');
  assert.equal(dsh.catalogModel, undefined);
  assert.deepEqual(dsh.caveats, ['keep me']);
  const kimi = m.lanes.find((l) => l.agent === 'kimi');
  assert.equal(kimi.catalogModel, 'moonshotai/kimi-k3.1-pro', 'same model: mapping kept');
  assert.equal(kimi.catalogFacts, 'all');
});

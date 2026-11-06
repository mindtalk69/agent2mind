import test from 'node:test';
import assert from 'node:assert/strict';
import { researchCandidate } from '../src/research.mjs';

test('a curated headless contract is used without network research', async () => {
  const out = await researchCandidate({ id: 'goose', bin: 'goose' });
  assert.equal(out.research.status, 'fixed');
  assert.equal(out.research.source, 'curated');
  assert.match(out.headless.command, /goose run --no-session/);
  assert.match(out.headless.docs, /goose-docs\.ai/);
});

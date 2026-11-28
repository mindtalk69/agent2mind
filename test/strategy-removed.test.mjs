import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

// PRD T12: a removal is pending only while fleet.json still has the lane. paths.mjs reads the env at import.
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-removed-'));
after(() => fs.rmSync(TMP, { recursive: true, force: true }));
process.env.AGENT2MIND_DATA = path.join(TMP, 'data');
process.env.AGENT2MIND_STATE = path.join(TMP, 'state');
fs.mkdirSync(process.env.AGENT2MIND_DATA, { recursive: true });
const S = await import('../src/strategy.mjs');
const P = await import('../src/paths.mjs');

test('loadStrategy keeps a removal while fleet.json has the lane and forgets it once the lane is gone', () => {
  fs.writeFileSync(P.DATA_FILE, JSON.stringify({
    agents: [{ id: 'codex', enabled: true, lane: 'core implementation', model: 'm' }],
    projects: { demo: { apply: true, agents: [], removed: ['codex', 'grok'] } }
  }));
  const scan = (fleetAgents) => ({
    agents: [{ id: 'codex', lane: 'core implementation', ready: true, model: { value: 'm' }, baseFlags: '' }],
    projects: [{ name: 'demo', agentsUsed: [], dispatches: 0, fleetAgents }]
  });
  assert.deepEqual(S.loadStrategy(scan(['codex'])).projects.demo.removed, ['codex']);
  assert.equal(S.loadStrategy(scan([])).projects.demo.removed, undefined);
  assert.deepEqual(JSON.parse(fs.readFileSync(P.DATA_FILE, 'utf8')).projects.demo.removed, ['codex', 'grok'], 'in memory only');
});

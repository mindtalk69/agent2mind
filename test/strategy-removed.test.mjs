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
  // codex review B1: the prune is persisted (only `removed`), so a lane restored in fleet.json later
  // is not dropped by a stale marker.
  const disk = JSON.parse(fs.readFileSync(P.DATA_FILE, 'utf8'));
  assert.equal(disk.projects.demo.removed, undefined);
  assert.equal(disk.policy, undefined, 'in-memory defaults are not written back');
  assert.equal(S.loadStrategy(scan(['codex'])).projects.demo.removed, undefined, 'restored lane is not pending removal');
});

test('projectLaneBlock builds the table from fleet.json when the project has one (codex review B2)', () => {
  const dir = path.join(TMP, 'proj');
  fs.mkdirSync(path.join(dir, 'docs', 'agents'), { recursive: true });
  const s = { agents: [{ id: 'opencode', enabled: true, lane: 'api', model: 'o' }], projects: { proj: { agents: ['opencode'] } } };
  const noFleet = S.projectLaneBlock(s, 'proj', dir);
  assert.match(noFleet, /\| `opencode` \|/);
  fs.writeFileSync(path.join(dir, 'docs', 'agents', 'fleet.json'), JSON.stringify({
    policy: { maxConcurrent: 2, maxConcurrentCeiling: null },
    lanes: [{ agent: 'codex', model: 'c', lane: 'core', flags: '--model c' }, { agent: 'muse', model: 'm', lane: 'ui', flags: '' }]
  }));
  const fromFleet = S.projectLaneBlock(s, 'proj', dir);
  assert.match(fromFleet, /\| `codex` \| c \| core \| `--model c` \|/);
  assert.match(fromFleet, /\| `muse` \|/);
  assert.doesNotMatch(fromFleet, /`opencode`/);
});

test('a kept legacy lane with dispatches=true keeps usedHere (codex review S1)', () => {
  const s = { policy: {}, agents: [{ id: 'codex', enabled: true, lane: 'core', model: 'c' }], projects: { demo: { agents: ['codex'] } } };
  const scan = { agents: [{ id: 'codex', ready: true, dispatchable: true }, { id: 'pi', ready: true, dispatchable: true }], projects: [{ name: 'demo', agentsUsed: [] }] };
  const merged = S.mergeFleet(JSON.stringify({ lanes: [{ agent: 'pi', dispatches: true }] }), S.fleetJson(s, 'demo', scan), { scan });
  const pi = merged.lanes.find((l) => l.agent === 'pi');
  assert.equal(pi.usedHere, true);
  assert.equal('dispatches' in pi, false);
});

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
    projects: [{ name: 'demo', agentsUsed: [], dispatches: 0, fleetAgents, fleet: { lanes: fleetAgents.map((agent) => ({ agent })) } }]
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

test('codex r2 B1: Apply clears the removal it carried out, at once', () => {
  fs.writeFileSync(P.DATA_FILE, JSON.stringify({ agents: [], projects: { demo: { agents: [], removed: ['grok', 'kimi'] } } }));
  const after = JSON.stringify({ lanes: [{ agent: 'codex' }, { agent: 'kimi' }] });
  const changes = [{ target: 'project:demo', kind: 'fleet.json', file: '/x/demo/fleet.json', after }];
  assert.equal(S.pruneRemovedAfterApply(changes, [], P.DATA_FILE), false, 'nothing written, nothing pruned');
  assert.equal(S.pruneRemovedAfterApply(changes, [{ file: '/x/demo/fleet.json' }], P.DATA_FILE), true);
  assert.deepEqual(JSON.parse(fs.readFileSync(P.DATA_FILE, 'utf8')).projects.demo.removed, ['kimi']);
});

test('codex r2 B3: a broken or missing fleet.json does not clear a pending removal', () => {
  fs.writeFileSync(P.DATA_FILE, JSON.stringify({ agents: [], projects: { demo: { agents: [], removed: ['grok'] } } }));
  const scan = (fleet) => ({ agents: [], projects: [{ name: 'demo', agentsUsed: [], dispatches: 0, fleet, fleetAgents: [] }] });
  assert.deepEqual(S.loadStrategy(scan(null)).projects.demo.removed, ['grok'], 'malformed');
  assert.deepEqual(S.loadStrategy(scan({})).projects.demo.removed, ['grok'], 'missing');
  assert.equal(S.loadStrategy(scan({ lanes: [] })).projects.demo.removed, undefined, 'valid fleet without the lane');
});

test('codex r2 S1: usedHere null with legacy dispatches=true becomes true', () => {
  const s = { policy: {}, agents: [], projects: { demo: { agents: [] } } };
  const scan = { agents: [{ id: 'pi', ready: true }], projects: [{ name: 'demo', agentsUsed: [] }] };
  const merged = S.mergeFleet(JSON.stringify({ lanes: [{ agent: 'pi', dispatches: true, usedHere: null }] }), S.fleetJson(s, 'demo', scan), { scan });
  assert.equal(merged.lanes[0].usedHere, true);
});

test('codex r2 B2: Rescan docs builds the lane tables from the fleet it writes', async () => {
  const { bootstrapPlan } = await import('../src/scaffold.mjs');
  const dir = path.join(TMP, 'rescan');
  fs.mkdirSync(path.join(dir, 'docs', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'agents', 'fleet.json'), JSON.stringify({ policy: {}, lanes: [{ agent: 'codex', lane: 'core', model: 'c', flags: '--model c' }] }));
  fs.writeFileSync(path.join(dir, 'AGENTS.md'), '# AGENTS\n');
  const strategy = { policy: {}, agents: [{ id: 'muse', enabled: true, lane: 'ui', model: 'm' }], projects: { rescan: { agents: ['muse'] } } };
  const scan = { agents: [{ id: 'codex', ready: true, dispatchable: true }, { id: 'muse', ready: true, dispatchable: true }],
    projects: [{ name: 'rescan', dir, stack: 'node', agentsUsed: [] }] };
  const plan = bootstrapPlan({ project: 'rescan', strategy, scan, docsOnly: true });
  const fleet = JSON.parse(plan.entries.find((e) => e.file === 'docs/agents/fleet.json').content);
  assert.deepEqual(fleet.lanes.map((l) => l.agent).sort(), ['codex', 'muse']);
  const agentsMd = plan.entries.find((e) => e.file === 'AGENTS.md');
  assert.ok(agentsMd && agentsMd.content, 'AGENTS.md is planned');
  assert.match(agentsMd.content, /\| `codex` \|/);
  assert.match(agentsMd.content, /\| `muse` \|/);
  assert.match(agentsMd.content, /Max 2 concurrent/);
});

test('review r3 B1/B4: Rescan docs keeps a lane marked removed; only Apply carries out removals', async () => {
  const { bootstrapPlan } = await import('../src/scaffold.mjs');
  const dir = path.join(TMP, 'rescan-removed');
  fs.mkdirSync(path.join(dir, 'docs', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'docs', 'agents', 'fleet.json'), JSON.stringify({ policy: {}, lanes: [{ agent: 'codex', lane: 'core', model: 'c' }, { agent: 'grok', lane: 'perf', model: 'g' }] }));
  const strategy = { policy: {}, agents: [], projects: { 'rescan-removed': { agents: [], removed: ['grok'] } } };
  const scan = { agents: [{ id: 'codex', ready: true }, { id: 'grok', ready: true }], projects: [{ name: 'rescan-removed', dir, stack: 'node', agentsUsed: [] }] };
  const plan = bootstrapPlan({ project: 'rescan-removed', strategy, scan, docsOnly: true });
  const entry = plan.entries.find((e) => e.file === 'docs/agents/fleet.json');
  const lanes = entry.content ? JSON.parse(entry.content).lanes : JSON.parse(fs.readFileSync(path.join(dir, 'docs', 'agents', 'fleet.json'), 'utf8')).lanes;
  assert.deepEqual(lanes.map((l) => l.agent).sort(), ['codex', 'grok']);
});

test('codex r4 B2/B1: the prune keeps a private strategy private and fails closed if backup cannot be written', () => {
  const dir = path.join(TMP, 'ro');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'strategy.json');
  const write = () => fs.writeFileSync(file, JSON.stringify({ projects: { demo: { removed: ['grok'] } } }), { mode: 0o600 });
  const changes = [{ target: 'project:demo', kind: 'fleet.json', file: '/x/fleet.json', after: JSON.stringify({ lanes: [] }) }];
  write(); fs.chmodSync(file, 0o600);
  assert.equal(S.pruneRemovedAfterApply(changes, [{ file: '/x/fleet.json' }], file), true);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600, 'mode kept');
  for (const name of fs.readdirSync(dir)) {
    if (name.startsWith('strategy.json.agent2mind.bak.')) fs.rmSync(path.join(dir, name));
  }
  write(); fs.chmodSync(file, 0o600);
  fs.chmodSync(dir, 0o555);
  try {
    assert.throws(() => S.pruneRemovedAfterApply(changes, [{ file: '/x/fleet.json' }], file), (error) => error.code === 'EACCES');
    assert.equal(fs.readFileSync(file, 'utf8'), JSON.stringify({ projects: { demo: { removed: ['grok'] } } }), 'unchanged when backup fails');
    assert.deepEqual(fs.readdirSync(dir), ['strategy.json'], 'no temp file left');
  } finally { fs.chmodSync(dir, 0o755); }
});

test('codex r5 B1/B3: an unreadable strategy throws; a non-permission write error never truncates', () => {
  const changes = [{ target: 'project:demo', kind: 'fleet.json', file: '/x/fleet.json', after: JSON.stringify({ lanes: [] }) }];
  assert.throws(() => S.pruneRemovedAfterApply(changes, [{ file: '/x/fleet.json' }], path.join(TMP, 'missing-strategy.json')), /cannot read .*ENOENT/);
  // A non-permission failure (here: the temp path is a directory -> EISDIR) must leave the file untouched.
  const dir = path.join(TMP, 'nofallback');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'strategy.json');
  const original = JSON.stringify({ projects: { demo: { removed: ['grok'] } } });
  fs.writeFileSync(file, original);
  fs.mkdirSync(`${file}.${process.pid}.tmp`);
  try {
    assert.throws(() => S.pruneRemovedAfterApply(changes, [{ file: '/x/fleet.json' }], file));
    assert.equal(fs.readFileSync(file, 'utf8'), original, 'not truncated or rewritten');
  } finally { fs.rmSync(`${file}.${process.pid}.tmp`, { recursive: true, force: true }); }
});

test('applyPlan prunes a carried-out removal with a mode-600 backup and preserves strategy mode', (t) => {
  const dir = path.join(TMP, 'apply-prune');
  fs.mkdirSync(dir, { recursive: true });
  const fleetFile = path.join(dir, 'fleet.json');
  const before = JSON.stringify({ lanes: [{ agent: 'x' }] });
  const after = JSON.stringify({ lanes: [{ agent: 'codex' }] });
  fs.writeFileSync(fleetFile, before);
  const strategyBefore = JSON.stringify({ projects: { demo: { agents: [], removed: ['x'] } } });
  fs.writeFileSync(P.DATA_FILE, strategyBefore);
  fs.chmodSync(P.DATA_FILE, 0o640);
  const strategyDir = path.dirname(P.DATA_FILE);
  const backupNames = () => fs.readdirSync(strategyDir)
    .filter((name) => name.startsWith(path.basename(P.DATA_FILE) + '.agent2mind.bak.'));
  const backupsBefore = new Set(backupNames());
  const result = S.applyPlan({
    changes: [{ target: 'project:demo', kind: 'fleet.json', file: fleetFile, before, after }]
  }, { confirm: true });
  assert.equal(result.applied, true);
  assert.equal(JSON.parse(fs.readFileSync(fleetFile, 'utf8')).lanes.some((lane) => lane.agent === 'x'), false);
  assert.equal(JSON.parse(fs.readFileSync(P.DATA_FILE, 'utf8')).projects.demo.removed, undefined);
  assert.equal(fs.statSync(P.DATA_FILE).mode & 0o777, 0o640, 'strategy mode preserved');
  const newBackups = backupNames().filter((name) => !backupsBefore.has(name));
  assert.equal(newBackups.length, 1, 'Apply creates exactly one new strategy backup');
  const backup = path.join(strategyDir, newBackups[0]);
  assert.equal(fs.statSync(backup).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(backup, 'utf8'), strategyBefore);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
});

test('write strategy to a new path without creating a backup', (t) => {
  const dir = path.join(TMP, 'new-strategy');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'strategy.json');
  const original = JSON.stringify({ projects: { demo: { agents: [], removed: ['grok'] } } });
  const readFileSync = fs.readFileSync;
  // The exported prune path reads first; mock that one read while keeping the target absent.
  t.mock.method(fs, 'readFileSync', (name, ...args) => (
    path.resolve(String(name)) === path.resolve(file) ? original : readFileSync(name, ...args)
  ));
  const changes = [{ target: 'project:demo', kind: 'fleet.json', file: '/x/fleet.json', after: JSON.stringify({ lanes: [] }) }];

  assert.equal(fs.existsSync(file), false);
  assert.equal(S.pruneRemovedAfterApply(changes, [{ file: '/x/fleet.json' }], file), true);
  assert.equal(fs.existsSync(file), true);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).projects.demo.removed, undefined);
  assert.deepEqual(fs.readdirSync(dir).filter((name) => name.includes('.agent2mind.bak.')), []);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
});

test('applyPlan reports the strategy read error code', () => {
  const dir = path.join(TMP, 'apply-read-error');
  fs.mkdirSync(dir, { recursive: true });
  const fleetFile = path.join(dir, 'fleet.json');
  const before = JSON.stringify({ lanes: [{ agent: 'x' }] });
  const after = JSON.stringify({ lanes: [] });
  fs.writeFileSync(fleetFile, before);
  fs.rmSync(P.DATA_FILE, { force: true });
  const result = S.applyPlan({
    changes: [{ target: 'project:demo', kind: 'fleet.json', file: fleetFile, before, after }]
  }, { confirm: true });
  assert.equal(result.applied, false);
  assert.ok(result.errors.some((entry) => /could not clear.*ENOENT/.test(entry.error)), JSON.stringify(result.errors));
  fs.rmSync(dir, { recursive: true, force: true });
});

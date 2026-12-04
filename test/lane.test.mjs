import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateLane, selectLane, dispatcherHasAgent } from '../src/lane.mjs';

const fleet = {
  runtime: { defaultLane: 'core implementation' },
  lanes: [
    { agent: 'codex', lane: 'core implementation', model: 'gpt-5', flags: '--model gpt-5' },
    { agent: 'pi', lane: 'tests & CI', model: 'pi-model', flags: '--model pi-model' }
  ]
};

const scan = [
  {
    id: 'codex', lane: 'core implementation', bin: 'codex', binPath: '/usr/bin/codex',
    ready: true, dispatchable: true, flag: '--model', flagVerified: true, flagsVar: 'CODEX_FLAGS',
    baseFlags: '--approve-for-me', model: { value: 'gpt-5' }, models: ['gpt-5'], advertised: ['gpt-5']
  },
  {
    id: 'pi', lane: 'tests & CI', bin: 'pi', binPath: null,
    ready: false, dispatchable: true, flag: '--model', flagVerified: false, flagsVar: 'PI_FLAGS',
    baseFlags: '', model: { value: 'pi-model' }, models: ['pi-model'], advertised: ['pi-model']
  }
];

test('a valid lane resolves its agent, model and flags', () => {
  const r = validateLane({ fleet, lane: 'core implementation', scan });
  assert.equal(r.ok, true);
  assert.equal(r.lane.agent, 'codex');
  assert.equal(r.envVar, 'CODEX_FLAGS');
  assert.match(r.flags, /--model gpt-5/);
  assert.equal(r.checks.ready, true);
  assert.equal(r.checks.modelAdvertised, true);
});

test('defaultLane is used when more than one lane exists', () => {
  const r = validateLane({ fleet, scan });
  assert.equal(r.ok, true);
  assert.equal(r.lane.agent, 'codex');
});

test('an unknown project-only agent is refused', () => {
  const r = validateLane({ fleet: { lanes: [{ agent: 'goose', lane: 'core', model: 'x', flags: '' }] }, lane: 'core', scan });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(' '), /not registered/);
});

test('an agent that is not ready is refused', () => {
  const r = validateLane({ fleet, lane: 'tests & CI', scan });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(' '), /not ready/);
});

test('a model the agent does not advertise is refused', () => {
  const r = validateLane({ fleet: { lanes: [{ agent: 'codex', lane: 'core', model: 'invented', flags: '' }] }, lane: 'core', scan });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(' '), /does not advertise/);
});

test('a missing model flag is appended from the lane model', () => {
  const r = validateLane({ fleet: { lanes: [{ agent: 'codex', lane: 'core', model: 'gpt-5', flags: '--approve-for-me' }] }, lane: 'core', scan });
  assert.equal(r.ok, true);
  assert.match(r.flags, /--approve-for-me --model gpt-5/);
});

test('an ambiguous fleet requires a lane selection', () => {
  const bad = { lanes: fleet.lanes };
  const r = validateLane({ fleet: bad, scan });
  assert.equal(r.ok, false);
  assert.match(r.errors.join(' '), /pass --lane/);
  assert.equal(selectLane(bad, { lane: 'tests & CI' }).lane.agent, 'pi');
});


test('a private dispatcher branch can enable an otherwise non-dispatchable agent', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-dispatch-'));
  const file = path.join(dir, 'agent-dispatch');
  fs.writeFileSync(file, 'case $agent in\n  goose) need goose; goose run ${GOOSE_FLAGS:-} ;;\n  codex) need codex ;;\nesac\n');
  const gooseScan = [{
    id: 'goose', lane: 'core implementation', bin: 'goose', binPath: '/usr/bin/goose',
    ready: true, dispatchable: false, flag: '--model', flagVerified: true, flagsVar: 'GOOSE_FLAGS',
    baseFlags: '', model: { value: 'goose-model' }, models: ['goose-model'], advertised: ['goose-model']
  }];
  const gooseFleet = { lanes: [{ agent: 'goose', lane: 'core implementation', model: 'goose-model', flags: '--model goose-model' }] };
  assert.equal(dispatcherHasAgent(file, 'goose'), true);
  assert.equal(dispatcherHasAgent(file, 'kimi'), false);
  const withPrivate = validateLane({ fleet: gooseFleet, lane: 'core implementation', scan: gooseScan, dispatcher: file });
  assert.equal(withPrivate.ok, true);
  assert.equal(withPrivate.checks.dispatchable, true);
  assert.equal(withPrivate.checks.dispatcher, 'branch');
  const shared = validateLane({ fleet: gooseFleet, lane: 'core implementation', scan: gooseScan });
  assert.equal(shared.ok, false);
  assert.match(shared.errors.join(' '), /no agent-dispatch branch/);
  fs.rmSync(dir, { recursive: true, force: true });
});

const ompModel = 'openrouter/tencent/hy4-flash';
const ompFleet = { lanes: [{ agent: 'omp', lane: 'core implementation', model: ompModel }] };
const ompScan = [{
  id: 'omp', bin: 'omp', binPath: '/usr/bin/omp', ready: true,
  dispatchable: true, dispatchVia: 'template', flag: '--model', flagVerified: true,
  flagsVar: 'OMP_FLAGS', model: { value: ompModel }, advertised: [ompModel]
}];

function dispatcherFixture(t, source) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-dispatch-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'agent-dispatch');
  fs.writeFileSync(file, source);
  return file;
}

test('a scanned template agent is accepted by a dispatcher with template support', (t) => {
  const file = dispatcherFixture(t, 'run_template() { :; }\n');
  const r = validateLane({ fleet: ompFleet, scan: ompScan, dispatcher: file });
  assert.equal(r.ok, true);
  assert.equal(r.checks.dispatcher, 'template');
  assert.equal(r.checks.dispatchable, true);
});

test('a scanned template agent is refused by a private dispatcher without template support', (t) => {
  const file = dispatcherFixture(t, 'case $agent in\n  goose) need goose ;;\nesac\n');
  const r = validateLane({ fleet: ompFleet, scan: ompScan, dispatcher: file });
  assert.equal(r.ok, false);
  assert.equal(r.checks.dispatcher, false);
  assert.ok(r.errors.includes(`dispatcher ${file} has no branch for omp and no A2M_RUN_ template`));
});

test('generic dispatcher support alone cannot replace a missing branch', (t) => {
  const file = dispatcherFixture(t, 'run_template() { :; }\n');
  const r = validateLane({ fleet, lane: 'core implementation', scan, dispatcher: file });
  assert.equal(r.ok, false);
  assert.equal(r.checks.dispatcher, false);
  assert.match(r.errors.join(' '), /has no branch for codex and no A2M_RUN_ template/);
});


test('a headless agent with a private branch may keep its model in agent config', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-dispatch-'));
  const file = path.join(dir, 'agent-dispatch');
  fs.writeFileSync(file, 'case $agent in\n  goose) need goose ;;\nesac\n');
  const gooseScan = [{
    id: 'goose', lane: 'core implementation', bin: 'goose', binPath: '/usr/bin/goose',
    ready: true, dispatchable: false, flag: '--model', flagVerified: true, flagsVar: 'GOOSE_FLAGS',
    baseFlags: '', model: { value: null }, models: [], advertised: [],
    headless: { command: 'goose run --no-session --quiet -t "$prompt"' }
  }];
  const gooseFleet = { lanes: [{ agent: 'goose', lane: 'core implementation', model: '', flags: '' }] };
  const r = validateLane({ fleet: gooseFleet, lane: 'core implementation', scan: gooseScan, dispatcher: file });
  assert.equal(r.ok, true);
  assert.equal(r.checks.model, false);
  assert.match(r.warnings.join(' '), /headless config owns provider\/model/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a lane name shared by two agents asks for --agent instead of picking the first', async () => {
  const { selectLane } = await import('../src/lane.mjs');
  const fleet = { lanes: [{ agent: 'codex', lane: 'core implementation' }, { agent: 'qwen', lane: 'core implementation' }] };
  const r = selectLane(fleet, { lane: 'core implementation' });
  assert.equal(r.lane, null);
  assert.match(r.error, /pass --agent \(codex, qwen\)/);
  assert.equal(selectLane(fleet, { lane: 'core implementation', agent: 'qwen' }).lane.agent, 'qwen');
});

test('laneRunModel: an advertised per-project pin beats the global default', async () => {
  const { laneRunModel } = await import('../src/lane.mjs');
  const qwen = { flag: '--model', advertised: ['Qwen4-Max', 'qmodel_latest'], model: { value: 'qwen3.8-flash' } };
  assert.equal(laneRunModel({ model: 'Qwen4-Max' }, qwen), 'Qwen4-Max');
  assert.equal(laneRunModel({ model: 'Qwen3.7-Plus' }, qwen), 'qwen3.8-flash', 'unadvertised pin falls back');
  assert.equal(laneRunModel({ model: 'Qwen4-Max' }, { ...qwen, flag: '' }), 'qwen3.8-flash', 'no model flag, no override');
});

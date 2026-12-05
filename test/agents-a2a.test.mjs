import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-agents-a2a-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
const rosterFile = path.join(dir, 'agents.json');
const dispatcher = path.join(dir, 'agent-dispatch');
Object.assign(process.env, {
  AGENT2MIND_AGENT_HOME: dir,
  AGENT2MIND_STATE: dir,
  AGENT2MIND_DATA: dir,
  AGENT2MIND_DISPATCH: dispatcher,
  AGENT2MIND_PROJECT_ROOTS: dir
});
fs.mkdirSync(path.join(dir, '.local', 'bin'), { recursive: true });
fs.writeFileSync(path.join(dir, '.local', 'bin', 'ar2-cli'), '');
fs.writeFileSync(dispatcher, 'run_agent() {\n  case "$agent" in\n    ar2-cli) ;;\n  esac\n}\n');
fs.writeFileSync(rosterFile, JSON.stringify({ agents: [{ id: 'ar2-cli', bin: 'ar2-cli', catalog: null }] }));

const { addAgent, removeAgent } = await import('../src/agents.mjs');
const { scanAgents, scanAllAsync } = await import('../src/scan.mjs');
const { discoverAgents } = await import('../src/discovery.mjs');
const runtimesFile = path.join(dir, 'runtimes.json');

const pilot = {
  id: 'adk-pilot', runtime: 'a2a', a2a: 'adk-pilot', models: ['gemini-4-hydrogen'], lane: 'review'
};

test('registers and removes an A2A agent without storing a binary', (t) => {
  const agent = addAgent(pilot);
  t.after(() => removeAgent(pilot.id));
  const stored = JSON.parse(fs.readFileSync(rosterFile, 'utf8')).agents.find(({ id }) => id === pilot.id);
  assert.deepEqual(stored, agent);
  for (const [key, value] of Object.entries(pilot)) assert.deepEqual(stored[key], value);
  assert.equal(stored.catalog, null);
  assert.equal(Object.hasOwn(stored, 'bin'), false);
  assert.throws(() => addAgent(pilot), /agent already registered/);
});

test('rejects invalid A2A roster fields', () => {
  assert.throws(() => addAgent({ ...pilot, runtime: 'orca' }), /runtime/);
  for (const a2a of [undefined, 'a', 'A2A', '../pilot', 'a'.repeat(33)]) {
    assert.throws(() => addAgent({ ...pilot, a2a }), /a2a/);
  }
  for (const models of [undefined, 'gemini', [], Array(9).fill('gemini'), Array(1), [123], ['bad model'], ['/bad'], ['a'.repeat(65)]]) {
    assert.throws(() => addAgent({ ...pilot, models }), /models/);
  }
});

test('sync and async scans report the configured A2A endpoint and roster models', async (t) => {
  const models = [...pilot.models, 'google/gemini-4-hydrogen:preview'];
  addAgent({ ...pilot, models });
  t.after(() => removeAgent(pilot.id));
  fs.writeFileSync(runtimesFile, JSON.stringify({
    endpoints: { 'adk-pilot': { url: 'http://127.0.0.1:8702', tokenRef: 'adk-pilot' } }
  }));
  t.after(() => fs.rmSync(runtimesFile));
  const fetch = t.mock.method(globalThis, 'fetch', () => assert.fail('scan must not fetch'));
  const syncRow = scanAgents().find(({ id }) => id === pilot.id);
  const runs = [];
  const { agents } = await scanAllAsync({ run: async (bin, args) => { runs.push([bin, args]); return ''; } });
  assert.deepEqual(runs, [['orca', ['--version']]]);
  assert.equal(fetch.mock.callCount(), 0);
  assert.deepEqual(agents.find(({ id }) => id === pilot.id), syncRow);
  assert.equal(syncRow.binPath, null);
  assert.equal(syncRow.ready, true);
  assert.equal(syncRow.dispatchable, true);
  assert.equal(syncRow.dispatchVia, 'a2a');
  assert.equal(syncRow.runtime, 'a2a');
  assert.equal(syncRow.a2a, pilot.a2a);
  assert.deepEqual(syncRow.models, models);
  assert.deepEqual(syncRow.advertised, models);
  assert.equal(syncRow.model.value, models[0]);
  assert.equal(syncRow.canWrite, true);
});

test('scan explains when the named A2A endpoint is missing', (t) => {
  addAgent({ ...pilot, a2a: 'constructor' });
  t.after(() => removeAgent(pilot.id));
  const pilotRow = () => scanAgents().find(({ id }) => id === pilot.id);
  assert.equal(pilotRow().ready, false);
  fs.writeFileSync(runtimesFile, JSON.stringify({ endpoints: {} }));
  t.after(() => fs.rmSync(runtimesFile));
  const row = pilotRow();
  assert.equal(row.ready, false);
  assert.match(row.note, /endpoint.*constructor.*not configured/i);
  assert.equal(row.dispatchable, true);
});

test('a binless A2A entry leaves CLI scan and discovery results intact', () => {
  const cliRow = () => scanAgents().find(({ id }) => id === 'ar2-cli');
  const before = cliRow();
  assert.equal(before.ready, true);
  assert.equal(before.dispatchVia, 'branch');
  const discovery = {
    known: [{ id: 'local-review', bin: 'local-review' }],
    whichFn: () => '/bin/local-review',
    probeFn: () => null
  };
  addAgent(pilot);
  try {
    assert.deepEqual(cliRow(), before);
    assert.deepEqual(discoverAgents(discovery).map(({ id }) => id), ['local-review']);
  } finally {
    assert.deepEqual(removeAgent(pilot.id), ['ar2-cli']);
  }
  assert.equal(scanAgents().some(({ id }) => id === pilot.id), false);
});

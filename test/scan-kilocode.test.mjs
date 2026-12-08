import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-kilocode-'));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

const dispatch = path.join(home, 'agent-dispatch');
Object.assign(process.env, {
  HOME: home,
  AGENT2MIND_AGENT_HOME: home,
  AGENT2MIND_DATA: home,
  AGENT2MIND_STATE: home,
  AGENT2MIND_DISPATCH: dispatch,
  PATH: path.join(home, '.local', 'bin')
});
fs.writeFileSync(path.join(home, 'agents.json'), JSON.stringify({
  agents: [{ id: 'kilocode', bin: 'kilocode', openrouter: 'vendor' }]
}));

const scan = await import('../src/scan.mjs');
const { buildCapacity } = await import('../src/capacity.mjs');
const { modelRowFromScan } = await import('../src/capabilities.mjs');
const state = JSON.stringify({
  model: {
    plan: { providerID: 'other', modelID: 'planning-model' },
    code: { providerID: 'azure', modelID: 'gpt-6-astra' }
  },
  recent: [{ providerID: 'other', modelID: 'recent-model' }]
});
const fromState = { model: 'azure/gpt-6-astra', source: '~/.local/state/kilo/model.json' };
const fromConfig = { model: 'openrouter/vendor/model', source: '~/.config/kilo/kilo.jsonc' };

function modelFiles(config, savedState) {
  const dir = fs.mkdtempSync(path.join(home, 'model-'));
  const configFile = path.join(dir, 'kilo.jsonc');
  const stateFile = path.join(dir, 'model.json');
  if (config !== undefined) fs.writeFileSync(configFile, config);
  if (savedState !== undefined) fs.writeFileSync(stateFile, savedState);
  return { configFile, stateFile };
}

test('reads the saved code model when there is no config model', () => {
  assert.deepEqual(scan.readKiloModel(modelFiles(undefined, state)), fromState);
  assert.deepEqual(scan.readKiloModel(modelFiles('{"model":"unqualified"}', state)), fromState);
  assert.deepEqual(scan.readKiloModel(modelFiles('{ invalid', state)), fromState);
});

test('the config model overrides the saved code model', () => {
  assert.deepEqual(scan.readKiloModel(modelFiles(JSON.stringify({ model: fromConfig.model }), state)), fromConfig);
});

test('config accepts line and block comments and preserves strings', () => {
  const config = String.raw`{
    // Kilo config
    "$schema": "https://kilo.example/config.json",
    "description": "escaped quote: \" // literal /* text */",
    /* selected model */
    "model": "openrouter/vendor/model" // end of line
  }`;
  assert.deepEqual(scan.readKiloModel(modelFiles(config, state)), fromConfig);
});

test('missing, invalid or incomplete files report no model', () => {
  const noModel = { model: null, source: null };
  assert.deepEqual(scan.readKiloModel(modelFiles()), noModel);
  assert.deepEqual(scan.readKiloModel(modelFiles('{ invalid', '{ invalid')), noModel);
  assert.deepEqual(scan.readKiloModel(modelFiles('null', '{"model":{"code":{"providerID":"azure"}}}')), noModel);
});

test('scan advertises the saved Kilo model and capacity recognizes Azure', () => {
  const stateFile = path.join(home, '.local', 'state', 'kilo', 'model.json');
  const bin = path.join(home, '.local', 'bin');
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.mkdirSync(bin, { recursive: true });
  fs.writeFileSync(stateFile, state);
  fs.writeFileSync(path.join(bin, 'kilocode'), '', { mode: 0o700 });
  fs.writeFileSync(dispatch, 'run_agent() {\n  case "$agent" in\n    kilocode) : ;;\n  esac\n}\n');

  const [agent] = scan.scanAgents();
  assert.deepEqual(agent.model, { value: fromState.model, source: fromState.source });
  assert.ok(agent.advertised.includes(fromState.model));
  assert.equal(modelRowFromScan(agent, fromState.model).available, true);
  const { kilocode } = buildCapacity({ agents: [agent], processLines: [], codex: null, goose: null, overrides: {} });
  assert.equal(kilocode.provider, 'azure');
  assert.equal(kilocode.providerSource, 'model prefix');

  const flagsFile = path.join(home, 'env.sh');
  fs.writeFileSync(flagsFile, 'export KILOCODE_FLAGS="--model azure/from-flag"\n');
  const [withFlags] = scan.scanAgents();
  assert.deepEqual(withFlags.model, { value: 'azure/from-flag', source: flagsFile });
});

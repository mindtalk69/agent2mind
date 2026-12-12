import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-pi-models-'));
test.after(() => fs.rmSync(home, { recursive: true, force: true }));

Object.assign(process.env, {
  AGENT2MIND_AGENT_HOME: home,
  AGENT2MIND_STATE: home,
  AGENT2MIND_DATA: home,
  AGENT2MIND_DISPATCH: path.join(home, 'agent-dispatch'),
  PATH: path.join(home, '.local', 'bin')
});
fs.writeFileSync(path.join(home, 'agents.json'), JSON.stringify({
  agents: [{ id: 'pi', bin: 'pi', catalog: 'pi' }]
}));

const modelsFile = path.join(home, '.pi', 'agent', 'models.json');
const settingsFile = path.join(home, '.pi', 'agent', 'settings.json');
fs.mkdirSync(path.dirname(modelsFile), { recursive: true });

const { readPiModels, scanAgents } = await import('../src/scan.mjs');

test('reads qualified Pi model ids in provider and file order', () => {
  fs.writeFileSync(modelsFile, JSON.stringify({
    providers: {
      azure: { models: [{ id: 'gpt-6.1-sol' }, { id: 'gpt-6-astra' }] },
      other: { models: [{ id: 'model-a' }] }
    }
  }));
  assert.deepEqual(readPiModels(modelsFile), ['azure/gpt-6.1-sol', 'azure/gpt-6-astra', 'other/model-a']);
});

test('skips invalid Pi model declarations without exposing provider configuration', () => {
  fs.writeFileSync(modelsFile, JSON.stringify({
    providers: {
      azure: {
        baseUrl: 'https://private.example',
        apiKey: 'secret-reference',
        models: [{ id: 'gpt-6-luna', baseUrl: 'https://also-private.example', apiKey: 'another-secret' }, {}, { id: 42 }]
      },
      invalid: null
    }
  }));
  const models = readPiModels(modelsFile);
  assert.deepEqual(models, ['azure/gpt-6-luna']);
  assert.deepEqual(models, models.map((id) => id));
  assert.equal(JSON.stringify(models).includes('private'), false);
  assert.equal(JSON.stringify(models).includes('secret'), false);
});

test('returns no Pi models for missing files, invalid JSON, or invalid shapes', () => {
  assert.deepEqual(readPiModels(path.join(home, 'missing.json')), []);
  fs.writeFileSync(modelsFile, '{ invalid');
  assert.deepEqual(readPiModels(modelsFile), []);
  fs.writeFileSync(modelsFile, JSON.stringify({ providers: [] }));
  assert.deepEqual(readPiModels(modelsFile), []);
  fs.writeFileSync(modelsFile, JSON.stringify({ providers: { azure: { models: [{}, { id: null }] } } }));
  assert.deepEqual(readPiModels(modelsFile), []);
});

test('scan advertises models declared in Pi models.json when a different default is selected', () => {
  fs.writeFileSync(settingsFile, JSON.stringify({ defaultProvider: 'azure', defaultModel: 'grok-4.7' }));
  fs.writeFileSync(modelsFile, JSON.stringify({
    providers: { azure: { models: [{ id: 'grok-4.7' }, { id: 'gpt-6-astra' }] } }
  }));

  const pi = scanAgents().find((agent) => agent.id === 'pi');
  assert.equal(pi.model.value, 'azure/grok-4.7');
  assert.ok(pi.advertised.includes('azure/gpt-6-astra'));
  assert.equal(pi.advertised.filter((id) => id === 'azure/grok-4.7').length, 1);
});

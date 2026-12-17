import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-scan-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, { AGENT2MIND_AGENT_HOME: dir, AGENT2MIND_STATE: dir, AGENT2MIND_DATA: dir });
fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify({ agents: [
  { id: 'pi', bin: 'pi', catalog: 'pi' },
  { id: 'aider', bin: 'aider', flag: '--model' }
] }));
const settings = path.join(dir, '.pi', 'agent', 'settings.json');
fs.mkdirSync(path.dirname(settings), { recursive: true });

const { providerModels } = await import('../src/providers.mjs');
const { scanAgents } = await import('../src/scan.mjs');
const { compose, envFileContent, loadStrategy, saveStrategy } = await import('../src/strategy.mjs');

const strategyFile = path.join(dir, 'strategy.json');
const envFile = path.join(dir, 'env.sh');

test('dsh provider catalog lists deepseek-flash first as the scan default', () => {
  assert.deepEqual(providerModels('dsh'), ['deepseek-flash', 'deepseek-v4-pro']);
});

for (const [defaultProvider, defaultModel, expected] of [
  ['azure', 'grok-4.7', 'azure/grok-4.7'],
  ['openrouter', 'nvidia/nemotron-3-ultra-550b-a55b:free', 'nvidia/nemotron-3-ultra-550b-a55b:free'],
]) {
  test(`Pi scan reports and advertises ${expected} from settings`, () => {
    fs.writeFileSync(settings, JSON.stringify({ defaultProvider, defaultModel }));
    const pi = scanAgents().find((agent) => agent.id === 'pi');
    assert.equal(pi.model.value, expected);
    assert.ok(pi.advertised.includes(expected));
  });
}

for (const [storedFlag, expectedFlag] of [
  ['--model', '--model'],
  ['--llm', '--llm'],
  ['gpt-5.5', '--model'],
]) {
  test(`compose, scan and load keep aider flags stable from stored ${storedFlag}`, () => {
    const model = 'azure/gpt-5.5';
    const baseFlags = `--no-stream --read ${model}`;
    const stored = { id: 'aider', enabled: true, model, modelFlag: storedFlag, baseFlags, note: 'Keep this note.' };
    const strategy = { agents: [stored], projects: {} };
    fs.writeFileSync(strategyFile, JSON.stringify(strategy));
    if (storedFlag !== expectedFlag) {
      // A previous Apply may already have written several copies of the malformed pair.
      const legacy = `${baseFlags} ${storedFlag} ${model} ${storedFlag} ${model}`;
      fs.writeFileSync(envFile, 'export AIDER_FLAGS="${AIDER_FLAGS-' + legacy + '}"\n');
    } else {
      fs.writeFileSync(envFile, envFileContent(strategy));
    }

    const expected = `${baseFlags} ${expectedFlag} ${model}`;
    for (let cycle = 0; cycle < 3; cycle++) {
      const agents = scanAgents();
      const seen = agents.find((agent) => agent.id === 'aider');
      if (cycle > 0 || storedFlag === expectedFlag) assert.equal(seen.observedFlags, expected);
      const loaded = loadStrategy({ agents, projects: [] });
      const aider = loaded.agents.find((agent) => agent.id === 'aider');
      assert.equal(aider.modelFlag, expectedFlag);
      assert.equal(aider.baseFlags, baseFlags);
      assert.match(aider.note, /Keep this note\./);
      if (storedFlag !== expectedFlag) assert.match(aider.note, /modelFlag.*gpt-5\.5.*--model/);
      assert.equal(compose(aider), expected);
      if (cycle === 0) assert.equal(JSON.parse(fs.readFileSync(strategyFile, 'utf8')).agents[0].modelFlag, storedFlag);
      saveStrategy(loaded);
      fs.writeFileSync(envFile, envFileContent(loaded));
    }
  });
}

test('load repairs the model flag while preserving operator-edited base flags', () => {
  const aider = {
    id: 'aider', model: 'azure/gpt-5.5', modelFlag: 'gpt-5.5',
    baseFlags: '--no-stream', baseFlagsEdited: true
  };
  fs.writeFileSync(strategyFile, JSON.stringify({ agents: [aider] }));
  fs.writeFileSync(envFile, 'export AIDER_FLAGS="gpt-5.5 azure/gpt-5.5"\n');
  const loaded = loadStrategy({ agents: scanAgents(), projects: [] }).agents[0];
  assert.equal(loaded.modelFlag, '--model');
  assert.equal(loaded.baseFlags, aider.baseFlags);
});

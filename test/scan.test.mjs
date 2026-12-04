import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-scan-'));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
Object.assign(process.env, { AGENT2MIND_AGENT_HOME: dir, AGENT2MIND_STATE: dir, AGENT2MIND_DATA: dir });
fs.writeFileSync(path.join(dir, 'agents.json'), JSON.stringify({ agents: [{ id: 'pi', bin: 'pi', catalog: 'pi' }] }));
const settings = path.join(dir, '.pi', 'agent', 'settings.json');
fs.mkdirSync(path.dirname(settings), { recursive: true });

const { providerModels } = await import('../src/providers.mjs');
const { scanAgents } = await import('../src/scan.mjs');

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

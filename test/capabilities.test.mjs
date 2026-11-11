import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildCapabilities, recommendFromCapabilities, writeCapabilitiesSnapshot } from '../src/capabilities.mjs';

const scan = {
  agents: [
    { id: 'codex', lane: 'core implementation', ready: true, dispatchable: true, flag: '--model', flagVerified: true, models: ['gpt-5'], model: { value: 'gpt-5' } },
    { id: 'dsh', lane: 'long-tail fixes', ready: true, dispatchable: true, flag: '--model', flagVerified: false, models: ['deepseek-v4-pro'], model: { value: 'deepseek-v4-pro' } },
    { id: 'codebuddy', lane: 'review', ready: true, dispatchable: true, flag: '--model', flagVerified: false, models: [], model: { value: null } }
  ],
  projects: [{
    name: 'demo', hasFleet: true, fleetUpdated: '2026-01-01T00:00:00.000Z',
    fleet: { policy: { maxConcurrent: 2, maxConcurrentCeiling: 8 }, lanes: [
      { agent: 'codex', lane: 'core implementation', model: 'gpt-5', dispatches: false },
      { agent: 'dsh', lane: 'long-tail fixes', model: 'deepseek-v4-pro', usedHere: true }
    ] }
  }]
};
const strategy = { agents: [
  { id: 'codex', enabled: true, model: 'gpt-5' },
  { id: 'dsh', enabled: true, model: 'deepseek-v4-pro' },
  { id: 'codebuddy', enabled: true, model: '' }
] };
const openrouter = { models: { models: [
  { id: 'openai/gpt-5', context: 200000, promptPerM: 1, completionPerM: 4, free: false },
  { id: 'deepseek/deepseek-v4-pro', context: 128000, promptPerM: 0.2, completionPerM: 0.8, free: false }
] } };
const policy = { maxAgents: 3, coordinators: ['claude'], rules: { core: ['codex'], tail: ['dsh'] } };
const caps = buildCapabilities({ scan, strategy, health: { agents: { codex: { score: 90, dispatches: 10 }, dsh: { score: 50, dispatches: 2 } } }, openrouter, policy, generatedAt: '2026-01-01T00:00:00.000Z' });

test('capability matrix includes each agent and model with live availability', () => {
  assert.equal(caps.agents.length, 3);
  const codex = caps.agents.find((a) => a.id === 'codex');
  assert.equal(codex.models[0].id, 'gpt-5');
  assert.equal(codex.models[0].available, true);
  assert.equal(codex.models[0].verified, true);
  assert.equal(codex.health.score, 90);
  const managed = caps.agents.find((a) => a.id === 'codebuddy');
  assert.equal(managed.managed, true);
  assert.equal(managed.models[0].id, null);
});

test('project lanes distinguish assignment history from machine dispatchability', () => {
  assert.equal(caps.projects.length, 1);
  const demo = caps.projects[0];
  assert.equal(demo.name, 'demo');
  assert.equal(demo.hasFleet, true);
  assert.equal(demo.lanes.find((l) => l.agent === 'codex').usedHere, false);
  assert.equal(demo.lanes.find((l) => l.agent === 'dsh').usedHere, true);
  assert.equal(demo.maxConcurrent, 2);
  assert.equal(demo.maxConcurrentCeiling, 8);
  assert.equal(caps.agents.find((a) => a.id === 'codex').dispatchable, true);
});

test('recommendation respects task policy and availability', () => {
  const core = recommendFromCapabilities(caps, { taskType: 'core' });
  assert.deepEqual(core.map((r) => r.agent), ['codex']);
  const tail = recommendFromCapabilities(caps, { taskType: 'tail' });
  assert.deepEqual(tail.map((r) => r.agent), ['dsh']);
  assert.ok(tail[0].reasons.some((r) => r.includes('flag unverified')));
  assert.deepEqual(caps.recommendations.core.map((r) => r.agent), ['codex']);
});

test('snapshot writer produces readable JSON', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-cap-'));
  const file = path.join(dir, 'capabilities.json');
  writeCapabilitiesSnapshot(caps, file);
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(parsed.schema, 1);
  assert.equal(parsed.agents.length, 3);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('a current model the agent does not advertise is not recommended', () => {
  const custom = buildCapabilities({
    scan: { agents: [{ id: 'rogue', lane: 'core', ready: true, dispatchable: true, flag: '--model', flagVerified: true, models: ['good'], model: { value: 'custom' } }] },
    strategy: { agents: [{ id: 'rogue', enabled: true, model: 'custom' }] },
    health: { agents: {} },
    openrouter: { models: { models: [] } },
    policy: { rules: { core: ['rogue'] } }
  });
  const rogue = custom.agents[0];
  const customModel = rogue.models.find((m) => m.id === 'custom');
  assert.equal(customModel.verified, false);
  assert.equal(customModel.available, false);
  const rec = recommendFromCapabilities(custom, { taskType: 'core' });
  assert.equal(rec.some((r) => r.model === 'custom'), false);
});

test('observed model evidence is attached without replacing the configured model', () => {
  const withObs = buildCapabilities({
    scan, strategy,
    health: { agents: {} },
    openrouter, policy,
    observed: { byAgent: { codex: { lastModel: 'gpt-5', lastAt: '2026-01-02T00:00:00.000Z', models: { 'gpt-5': 3 } } } },
    generatedAt: '2026-01-02T00:00:00.000Z'
  });
  const codex = withObs.agents.find((a) => a.id === 'codex');
  assert.equal(codex.currentModel, 'gpt-5');
  assert.equal(codex.observedModel, 'gpt-5');
  assert.equal(codex.observedAt, '2026-01-02T00:00:00.000Z');
  assert.equal(codex.modelMatches, true);
  const rec = recommendFromCapabilities(withObs, { taskType: 'core' });
  assert.equal(rec[0].observedModel, 'gpt-5');
  assert.equal(rec[0].modelMatches, true);
});

test('an explicit null ceiling is preserved instead of falling back to the effective limit', () => {
  const c = buildCapabilities({
    scan: {
      agents: [],
      projects: [{ name: 'p', hasFleet: true, fleet: { policy: { maxConcurrent: 4, maxConcurrentCeiling: null }, lanes: [] } }]
    },
    strategy: { agents: [] },
    health: { agents: {} },
    openrouter: { models: { models: [] } },
    policy: { maxAgents: 0, coordinators: [], rules: {} },
    generatedAt: '2026-01-01T00:00:00.000Z'
  });
  assert.equal(c.projects[0].maxConcurrent, 4);
  assert.equal(c.projects[0].maxConcurrentCeiling, null);
});

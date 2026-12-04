import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as capacity from '../src/capacity.mjs';
import { buildCapabilities, findModelAvailabilityRow, recommendFromCapabilities } from '../src/capabilities.mjs';
import { buildSnapshot, buildWorkerProfile, jevEvidence } from '../src/capability-registry.mjs';
import { capabilitiesHash, localEligibility, readProjectFleet } from '../src/assessment.mjs';

const NOW = Date.parse('2026-11-30T12:00:00Z');
const daysAgo = (days) => new Date(NOW - days * 86400000).toISOString();
const model = 'mai-code-2';
const freshLane = { agent: 'copilot', lane: 'core', model, verifiedAt: daysAgo(1), permissions: [] };
const scanAgent = { id: 'copilot', ready: true, dispatchable: true, advertised: [], models: [model], model: { value: model } };
const hiddenModel = 'gpt-5.6-sol';
const codexAgent = {
  id: 'codex', ready: true, dispatchable: true,
  models: [{ id: 'gpt-6.1-sol', available: true, verified: true }],
  runnable: [hiddenModel]
};

function snapshot(lane = freshLane, agent = scanAgent, policy = {}) {
  return buildCapabilities({
    scan: { agents: [agent], projects: [{ name: 'demo', hasFleet: true, fleet: { lanes: [lane], policy } }] },
    policy: { rules: {} }, generatedAt: daysAgo(0)
  });
}

function eligibility(caps, lane) {
  return localEligibility({
    task: { id: 'M1', project: 'demo', taskType: 'core', permissions: [], files: [] },
    caps, fleet: { ok: true, assignmentSource: 'local', lanes: [lane], policy: {} }, now: NOW
  });
}

test('a hidden Codex model supported by the API is available for its pin', () => {
  assert.deepEqual(findModelAvailabilityRow(codexAgent, hiddenModel), {
    id: hiddenModel, available: true, verified: false, hidden: true,
    reason: 'hidden in the agent picker; supported by its API'
  });
});

test('an unknown Codex model stays unavailable', () => {
  assert.deepEqual(findModelAvailabilityRow(codexAgent, 'gpt-9-unknown'), {
    available: false, reason: 'not advertised by this agent'
  });
});

test('a hidden Codex model requires agent readiness and dispatchability', () => {
  for (const blocked of [{ ready: false }, { dispatchable: false }]) {
    assert.deepEqual(findModelAvailabilityRow({ ...codexAgent, ...blocked }, hiddenModel), {
      available: false, reason: 'agent is not ready or not dispatchable'
    });
  }
});

test('an existing model availability row takes precedence over runnable IDs', () => {
  const row = { id: hiddenModel, available: false, verified: false };
  assert.equal(findModelAvailabilityRow({ ...codexAgent, models: [row] }, hiddenModel), row);
});

test('the availability helper honors explicit model rows before lane verification', () => {
  for (const [modelRow, source] of [
    [{ available: true }, 'advertised'],
    [{ available: false, reason: 'not advertised by this agent' }, 'not-advertised'],
    [{ available: false, reason: 'agent is not ready' }, 'not-ready']
  ]) {
    const result = capacity.laneModelAvailability({ lane: freshLane, model, modelRow, now: NOW });
    assert.equal(result.available, modelRow.available);
    assert.equal(result.source, source);
    assert.ok(result.reason);
  }
});

test('only fresh verification of the exact pin resolves an unknown model', () => {
  const result = capacity.laneModelAvailability({ lane: freshLane, model, modelRow: { available: null }, now: NOW });
  assert.equal(result.available, true);
  assert.equal(result.source, 'lane-verified');
  assert.equal(capacity.laneModelAvailability({ lane: freshLane, model, now: NOW }).available, true);
  for (const lane of [
    { ...freshLane, verifiedAt: daysAgo(20) },
    { ...freshLane, verifiedAt: undefined },
    { ...freshLane, verifiedAt: daysAgo(-1) },
    { ...freshLane, model: 'another-model' },
    null
  ]) {
    const unknown = capacity.laneModelAvailability({ lane, model, now: NOW });
    assert.equal(unknown.available, null);
    assert.equal(unknown.source, 'unknown');
  }
});

test('an agent without a model list reports unknown unless it cannot dispatch', () => {
  const [row] = snapshot().agents[0].models;
  assert.equal(row.available, null);
  assert.equal(row.reason, 'agent publishes no model list');
  for (const unavailable of [{ ready: false }, { dispatchable: false }]) {
    const [blockedRow] = snapshot(freshLane, { ...scanAgent, ...unavailable }).agents[0].models;
    assert.equal(blockedRow.available, false);
  }
});

test('a fresh Copilot pin is available in the registry and ranked for assessment', () => {
  const caps = snapshot();
  assert.equal(buildWorkerProfile({ project: 'demo', lane: freshLane, agent: caps.agents[0], now: NOW }).readiness.modelAvailable, true);
  const registry = buildSnapshot({ caps, now: NOW });
  assert.equal(jevEvidence(registry, 'demo', ['copilot']).candidates[0].canRunConfiguredModel, true);
  const local = eligibility(caps, freshLane);
  assert.equal(local.status, 'eligible');
  assert.equal(local.proposed.model, model);
  assert.equal(local.proposed.rank, 1);
  assert.deepEqual(recommendFromCapabilities(caps, { now: NOW }), []);
});

test('an unverified Copilot pin remains unknown and is excluded from assessment', () => {
  const lane = { ...freshLane, verifiedAt: undefined };
  const caps = snapshot(lane);
  assert.equal(buildWorkerProfile({ project: 'demo', lane, agent: caps.agents[0], now: NOW }).readiness.modelAvailable, null);
  assert.equal(buildWorkerProfile({ project: 'demo', lane: freshLane, now: NOW }).readiness.modelAvailable, null);
  const local = eligibility(caps, lane);
  assert.equal(local.status, 'blocked');
  assert.deepEqual(local.ineligible[0].reasons, [`model ${model} availability unknown (the agent publishes no model list); re-verify the lane`]);
  assert.deepEqual(recommendFromCapabilities(caps, { lanes: [lane], now: NOW }), []);
});

test('a pin excluded by the published list stays unavailable even with fresh verification', () => {
  const lane = { ...freshLane, model: 'c' };
  for (const models of [['a', 'b', 'c'], ['a', 'b']]) {
    const caps = snapshot(lane, { ...scanAgent, advertised: ['a', 'b'], models, model: { value: 'a' } });
    assert.equal(buildWorkerProfile({ project: 'demo', lane, agent: caps.agents[0], now: NOW }).readiness.modelAvailable, false);
    assert.deepEqual(eligibility(caps, lane).ineligible[0].reasons, ['model c is not available']);
  }
});

test('real fleet reads preserve the verification time and the project freshness window', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'model-availability-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'docs', 'agents');
  fs.mkdirSync(dir, { recursive: true });
  const lane = { ...freshLane, verifiedAt: daysAgo(20) };
  const policy = { freshnessDays: 30 };
  fs.writeFileSync(path.join(dir, 'fleet.json'), JSON.stringify({ lanes: [lane], policy }));
  const caps = snapshot(lane, scanAgent, policy);
  const local = localEligibility({
    task: { id: 'M1', project: 'demo', taskType: 'core', permissions: [], files: [] },
    caps, fleet: readProjectFleet(root), now: NOW
  });
  assert.equal(local.proposed?.rank, 1);
  assert.equal(buildSnapshot({ caps, now: NOW }).workers[0].readiness.modelAvailable, true);
});

test('the capability hash changes when unknown becomes available or unavailable', () => {
  const caps = snapshot();
  const unknown = capabilitiesHash(caps);
  for (const available of [true, false]) {
    caps.agents[0].models[0].available = available;
    assert.notEqual(capabilitiesHash(caps), unknown);
  }
});

test('review N2: a null model never counts as lane-verified', () => {
  const lane = { model: null, verifiedAt: daysAgo(1) };
  for (const model of [null, undefined, '']) {
    const got = capacity.laneModelAvailability({ lane, model, now: NOW });
    assert.equal(got.available, null);
    assert.equal(got.source, 'unknown');
  }
});

test('review N1: re-verifying a lane changes the registry lanes fingerprint', async () => {
  const { lanesFingerprint } = await import('../src/capability-registry.mjs');
  const caps = (verifiedAt) => ({ projects: [{ name: 'p', lanes: [{ agent: 'copilot', model: 'mai-code-2', verifiedAt }] }] });
  assert.notEqual(lanesFingerprint(caps(daysAgo(20))), lanesFingerprint(caps(daysAgo(0))));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { checkDecision, decisionEvidence } from '../src/jev.mjs';
import { buildSnapshot, jevEvidence } from '../src/capability-registry.mjs';

function productionEvidence() {
  const lanes = [
    { agent: 'codex', lane: 'core implementation', model: 'core-pin', capabilities: ['core', 'docs'] },
    { agent: 'codebuddy', lane: 'review & second opinion', model: 'review-pin', capabilities: ['review'] },
    { agent: 'qwen', lane: 'core implementation', model: 'docs-pin', capabilities: ['core', 'docs'] }
  ];
  const agents = lanes.map((lane, i) => ({
    id: lane.agent, currentModel: lane.model, observedModel: ['different-live-model', lane.model, undefined][i],
    ready: i !== 1, dispatchable: true, models: [{ id: lane.model, available: i === 2 ? null : true }],
    capacity: { status: 'idle', activeRuns: 0, tokenHeadroom: null }
  }));
  const snapshot = buildSnapshot({
    caps: { agents, projects: [{ name: 'fixture', fleet: { lanes } }] },
    now: Date.parse('2026-11-28T12:00:00Z')
  });
  snapshot.version = 'abcabcabcabc';
  return {
    ...jevEvidence(snapshot, 'fixture', lanes.map((lane) => lane.agent)),
    taskType: 'core', capabilities: ['core'], lanes, agents
  };
}

// Capture the real request boundary. No network or paid JEV calls are made.
async function capturePayload(t, evidence) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-jev-evidence-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'events.jsonl');
  t.mock.method(globalThis, 'fetch', async (_url, init) => {
    payload = JSON.parse(init.body);
    return { ok: true, json: async () => ({ answers: {} }) };
  });
  for (const [name, value] of Object.entries({
    TYPESAFE_API_KEY: 'test-only', AGENT2MIND_COORDINATION_LOG: file,
    AGENT2MIND_SHARED_COORDINATION_LOG: path.join(dir, 'shared.jsonl')
  })) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  let payload;
  await checkDecision({ task: 'Implement bounded change', decision: 'Assign codex/core-pin', evidence });
  const requested = JSON.parse(fs.readFileSync(file, 'utf8').split('\n')[0]);
  return { payload, requested };
}

test('production-shaped registry and lane evidence both reach JEV intact', async (t) => {
  const evidence = productionEvidence();
  const original = structuredClone(evidence);
  const { payload, requested } = await capturePayload(t, evidence);
  const shown = payload.state.evidence;
  assert.equal(shown.capabilitySnapshot, 'abcabcabcabc');
  assert.deepEqual(shown.candidates, evidence.candidates);
  for (const candidate of shown.candidates) {
    assert.equal(candidate.modelMatch, 'not-required');
    assert.equal(candidate.observedModel, null);
  }
  assert.equal(shown.candidates[0].observedModelNote,
    'last run used different-live-model; any model that runs and completes the task is acceptable');
  assert.equal(shown.candidates[1].observedModelNote, 'last run used the configured model');
  assert.equal(Object.hasOwn(shown.candidates[2], 'observedModelNote'), false);
  assert.equal(shown.taskType, 'core');
  assert.deepEqual(shown.capabilities, ['core']);
  assert.equal(shown.lanes.length, 3);
  assert.deepEqual(evidence, original, 'projection must not mutate caller evidence');
  const instructions = payload.questions.best.instructions;
  assert.doesNotMatch(instructions, /modelMatch/);
  assert.match(instructions, /does not matter as long as it can run and is ready; prefer candidates whose logged outcomes show completed work/);
  assert.match(instructions, /cannot run its configured model or is not ready is wrong/);
  assert.equal(requested.data.evidence.sha256, createHash('sha256').update(JSON.stringify(shown)).digest('hex'));
});

test('lane rows distinguish pinned and live model and include declared capabilities', () => {
  const evidence = productionEvidence();
  evidence.agents[0].currentModel = 'different-live-model';
  const lane = decisionEvidence(evidence).lanes[0];
  assert.equal(lane.model, 'different-live-model');
  assert.equal(lane.pinnedModel, 'core-pin');
  assert.deepEqual(lane.capabilities, ['core', 'docs']);
  const missing = decisionEvidence({ lanes: [{ agent: 'unknown' }] }).lanes[0];
  assert.equal(missing.pinnedModel, 'unavailable');
  assert.equal(missing.capabilities, 'unavailable');
});

test('history matches agent and canonical lane types, sorts dates and honors the limit', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-jev-history-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'tasks'));
  fs.writeFileSync(path.join(root, 'tasks', 'ROUTING-LOG.md'), [
    '2026-11-28 | codex | core (roster) | src/a | done | newest',
    '2026-11-26 | codex | core | src/b | merged | oldest',
    '2026-11-27 | codex | core fix | src/c | failed | middle',
    '2026-11-28 | codex | review | src/d | done | wrong type',
    '2026-11-28 | codebuddy | core | src/e | done | wrong agent',
    '2026-11-28 | codebuddy | review | src/f | reject | review result',
    '2026-11-28 | qwen | docs | docs/a | merged | docs result'
  ].join('\n'));
  const evidence = { ...productionEvidence(), projectRoot: root };
  const shown = decisionEvidence(evidence);
  assert.deepEqual(shown.lanes[0].dispatchOutcomes.map((row) => row.note), ['oldest', 'middle', 'newest']);
  assert.deepEqual(shown.lanes[1].dispatchOutcomes.map((row) => row.note), ['review result']);
  assert.equal(shown.lanes[2].dispatchOutcomes, 'unavailable', 'capability alone is not matching lane history');
  assert.deepEqual(decisionEvidence({ ...evidence, historyLimit: 2 }).lanes[0].dispatchOutcomes.map((row) => row.note), ['middle', 'newest']);
  assert.equal(decisionEvidence({ ...evidence, projectRoot: path.join(root, 'missing') }).lanes[0].dispatchOutcomes, 'unavailable');
});

test('verbose lane history is trimmed before measured candidate facts', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-jev-budget-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, 'tasks'));
  fs.writeFileSync(path.join(root, 'tasks', 'ROUTING-LOG.md'),
    `2026-11-28 | codex | core | src/a | failed | ${'long explanation '.repeat(2000)}`);
  const evidence = { ...productionEvidence(), projectRoot: root };
  const shown = decisionEvidence(evidence);
  assert.ok(JSON.stringify(shown).length <= 12000);
  assert.equal(shown.truncated, true);
  assert.deepEqual(shown.candidates.map((c) => c.facts), evidence.candidates.map((c) => c.facts));
  assert.equal(shown.lanes[0].dispatchOutcomes[0].result, 'failed');
});

test('oversized measured facts can be omitted without dropping false or unknown safety facts', () => {
  const evidence = productionEvidence();
  evidence.candidates[0].facts = { oversized: 'x'.repeat(12000) };
  const shown = decisionEvidence(evidence);
  assert.ok(JSON.stringify(shown).length <= 12000);
  assert.equal(shown.truncated, true);
  for (let i = 0; i < evidence.candidates.length; i++) {
    for (const key of ['canRunConfiguredModel', 'ready', 'modelMatch']) {
      assert.equal(shown.candidates[i][key], evidence.candidates[i][key]);
    }
  }
  assert.equal(evidence.candidates[0].facts.oversized.length, 12000);
});

test('lane-only evidence respects the same budget', () => {
  const evidence = productionEvidence();
  delete evidence.candidates; delete evidence.capabilitySnapshot;
  evidence.agents[0].health = { explanation: 'x'.repeat(12000) };
  const shown = decisionEvidence(evidence);
  assert.ok(JSON.stringify(shown).length <= 12000);
  assert.equal(shown.lanes[0].pinnedModel, 'core-pin');
  assert.deepEqual(shown.lanes[0].capabilities, ['core', 'docs']);
  assert.equal(shown.lanes[1].ready, false);
});

test('irreducible oversized safety evidence fails rather than sending partial JSON', () => {
  assert.throws(() => decisionEvidence({ candidates: [{
    worker: 'x'.repeat(12000), canRunConfiguredModel: false, ready: null, modelMatch: 'unknown'
  }] }), /exceeds 12000 characters/);
});

for (const snapshotOnly of [false, true]) {
  test(`oversized ${snapshotOnly ? 'registry-only' : 'mixed'} evidence stays valid within 12k without losing candidate safety facts`, async (t) => {
    const evidence = productionEvidence();
    evidence.candidates = Array.from({ length: 8 }, (_, i) => ({
      ...evidence.candidates[i % 3], worker: `worker-${i}`,
      canRunConfiguredModel: [true, false, null][i % 3], ready: [false, null, true][i % 3],
      modelMatch: ['match', 'drift', 'unknown'][i % 3],
      caveats: ['verbose caveat '.repeat(2000)], untested: ['verbose test gap '.repeat(2000)]
    }));
    if (snapshotOnly) {
      delete evidence.lanes; delete evidence.agents; delete evidence.taskType; delete evidence.capabilities;
    }
    const original = structuredClone(evidence);
    const { payload } = await capturePayload(t, evidence);
    const text = typeof payload.state.evidence === 'string' ? payload.state.evidence : JSON.stringify(payload.state.evidence);
    assert.ok(text.length <= 12000, `evidence size ${text.length}`);
    const shown = JSON.parse(text);
    assert.equal(shown.capabilitySnapshot, 'abcabcabcabc');
    assert.equal(shown.candidates.length, 8);
    for (let i = 0; i < 8; i++) {
      for (const key of ['worker', 'configuredModel', 'canRunConfiguredModel', 'ready', 'modelMatch', 'facts', 'conflictingFacts', 'catalogFacts']) {
        assert.deepEqual(shown.candidates[i][key], evidence.candidates[i][key], `${i}:${key}`);
      }
    }
    if (!snapshotOnly) assert.equal(shown.lanes[0].pinnedModel, 'core-pin');
    assert.deepEqual(evidence, original);
  });
}

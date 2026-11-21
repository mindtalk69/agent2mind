/*
 * Acceptance test for the trial-review fixes (reports/review-advise-workers.md), lead-written
 * before the change. Each test names the finding it covers.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { requestedIdentity } from '../src/model-evidence.mjs';
import { buildSnapshot, buildModelProfile, adviseWorkers, catalogChecks } from '../src/capability-registry.mjs';

const NOW = Date.parse('2026-11-17T12:00:00Z');
const H = 3600e3;
const ev = (source, metrics, extra = {}) => ({ source, status: 'matched', fetchedAt: new Date(NOW - H).toISOString(), metrics, limitations: [], ...extra });
const snap = (lanes, agents, evidenceByModel = {}) => { const s = buildSnapshot({ caps: { agents, projects: [{ name: 'p', lanes }] }, now: NOW, evidenceByModel }); s.version = 'abcabcabcabc'; return s; };
const agent = (id, extra = {}) => ({ id, ready: true, dispatchable: true, models: [{ id: 'm', available: true }], ...extra });
const lane = (a, extra = {}) => ({ agent: a, lane: 'core implementation', model: 'm', ...extra });

test('H1: a lane marked ready:false or dispatchable:false is excluded even if the agent is ready', () => {
  const s = snap([lane('a', { ready: false }), lane('b', { dispatchable: false }), lane('c')], [agent('a'), agent('b'), agent('c')]);
  const r = adviseWorkers(s, 'p', {});
  assert.equal(r.selected.worker, 'c');
  assert.deepEqual(r.excluded.map((e) => e.worker).sort(), ['a', 'b']);
});

test('M1: a missing ready/dispatchable/available field is unknown, never false', () => {
  const s = snap([lane('a')], [{ id: 'a', models: [{ id: 'm' }] }]);
  const w = s.workers[0];
  assert.equal(w.readiness.ready, null);
  assert.equal(w.readiness.dispatchable, null);
  assert.equal(w.readiness.modelAvailable, null);
  const r = adviseWorkers(s, 'p', {});
  assert.equal(r.selected.worker, 'a', 'unknown keeps the worker, as an uncertainty');
  assert.ok(r.selected.uncertainties.length > 0);
});

test('M2: exhausted token capacity excludes; low capacity is an uncertainty', () => {
  const s = snap([lane('a'), lane('b')], [agent('a', { capacity: { tokenHeadroom: 'exhausted' } }), agent('b', { capacity: { tokenHeadroom: 'low' } })]);
  const r = adviseWorkers(s, 'p', {});
  assert.deepEqual(r.excluded.map((e) => e.worker), ['a']);
  assert.match(r.excluded[0].reasons.join(), /capacity exhausted/i);
  assert.ok(r.selected.uncertainties.some((u) => /capacity low/i.test(u)));
});

test('M3: a stale value never decides a hard exclusion', () => {
  const old = new Date(NOW - 48 * H).toISOString();
  const s = snap([lane('a')], [agent('a')], { m: [ev('openrouter', [{ metric: 'context_length_tokens', value: 1000 }], { fetchedAt: old })] });
  const r = adviseWorkers(s, 'p', { minContext: 100000 });
  assert.equal(r.selected && r.selected.worker, 'a');
  assert.ok(r.selected.uncertainties.some((u) => /stale/i.test(u)));
});

test('H2: the price check also reads the Artificial Analysis price field', () => {
  const s = snap([lane('a')], [agent('a')], { m: [ev('artificial-analysis', [{ metric: 'price_1m_input_tokens_usd', value: 9 }])] });
  const r = adviseWorkers(s, 'p', { maxInputPricePerM: 1 });
  assert.equal(r.none, true);
  assert.match(r.excluded[0].reasons.join(), /input price 9/);
});

test('M4: a source that reports null does not create a conflict with one that reports a value', () => {
  const id = requestedIdentity({ model: 'm' });
  const m = buildModelProfile(id, [ev('artificial-analysis', [{ metric: 'artificial_analysis_coding_index', value: null }]), ev('openrouter', [{ metric: 'artificial_analysis_coding_index', value: 61 }])], { now: NOW });
  assert.equal(m.fields.artificial_analysis_coding_index.conflict, false);
  assert.equal(m.fields.artificial_analysis_coding_index.value, 61);
});

test('M5: when the observed model differs, the configured model\'s benchmark earns no points', () => {
  const s = snap([lane('a')], [agent('a', { observedModel: 'other' })], { m: [ev('openrouter', [{ metric: 'artificial_analysis_coding_index', value: 60 }])] });
  const r = adviseWorkers(s, 'p', { taskType: 'core' });
  assert.ok(!r.selected.points.some((p) => /coding_index/.test(p.factor) && p.points > 0));
  assert.ok(r.selected.uncertainties.some((u) => /benchmark .*not.* running|differs/i.test(u)));
});

test('M6: a worker with no configured model is excluded', () => {
  const s = snap([{ agent: 'a', lane: 'core implementation', model: null }], [{ id: 'a', ready: true, dispatchable: true, models: [] }]);
  const r = adviseWorkers(s, 'p', {});
  assert.equal(r.none, true);
  assert.match(r.excluded[0].reasons.join(), /no configured model/);
});

test('L: equal scores are ordered by worker id (deterministic)', () => {
  const s = snap([lane('zed'), lane('amy')], [agent('zed'), agent('amy')]);
  assert.deepEqual([adviseWorkers(s, 'p', {}).selected.worker], ['amy']);
});

test('L: requirements are normalized; a partial snapshot does not throw', () => {
  const s = snap([lane('a')], [agent('a')]);
  assert.doesNotThrow(() => adviseWorkers(s, 'p', { tools: undefined }));
  assert.doesNotThrow(() => adviseWorkers(s, 'p', { tools: 'shell' }));
  assert.equal(adviseWorkers(s, 'p', { tools: 'shell' }).selected.uncertainties.filter((u) => /tool "s"/.test(u)).length, 0, 'a string is not iterated by character');
  const partial = { version: 'x', models: {}, workers: [{ project: 'p', worker: 'a', key: 'p/a', lane: '', configured: { model: 'm' }, observed: {}, advertised: { tools: {} }, outcomes: {} }] };
  assert.doesNotThrow(() => adviseWorkers(partial, 'p', {}));
  assert.doesNotThrow(() => catalogChecks(partial, 'p/a', {}));
});

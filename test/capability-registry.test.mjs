import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { requestedIdentity } from '../src/model-evidence.mjs';
import { buildModelProfile, buildSnapshot, catalogChecks, createRegistryStore, refreshRegistry, describeWorker, originOf, createRegistryScheduler } from '../src/capability-registry.mjs';
import { buildCapabilities } from '../src/capabilities.mjs';

const NOW = Date.parse('2026-11-17T12:00:00Z');
const H = 3600e3;
const id = requestedIdentity({ model: 'gpt-6.1-sol' });
const ev = (source, metrics, extra = {}) => ({ source, status: 'matched', fetchedAt: new Date(NOW - H).toISOString(), metrics, limitations: [], ...extra });
const down = (source) => ({ source, status: 'unavailable', fetchedAt: null, metrics: [], limitations: ['lookup failed'] });
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'capreg-'));
const noRanking = async () => ({ ok: false });

const caps = (lanes, agents = []) => ({ agents, projects: lanes.map(([name, ls]) => ({ name, fleet: { lanes: ls } })) });
const lane = (agent, model, extra = {}) => ({ agent, lane: 'core', model, ...extra });

test('republished benchmark is one origin, not two confirmations', () => {
  const m = buildModelProfile(id, [
    ev('artificial-analysis', [{ metric: 'artificial_analysis_coding_index', value: 61 }]),
    ev('modelgrep', [{ metric: 'artificial_analysis_coding_index', value: 61 }], { derivedFrom: ['artificial-analysis'] })
  ], { now: NOW });
  const f = m.fields.artificial_analysis_coding_index;
  assert.deepEqual(f.independentOrigins, ['artificial-analysis']);
  assert.deepEqual(f.republished, ['modelgrep']);
  assert.equal(f.value, 61);
  assert.equal(originOf('modelgrep', 'artificial_analysis_x'), 'artificial-analysis');
});

test('the original benchmark determines the field even when a republished score differs', () => {
  const metric = 'artificial_analysis_intelligence_index';
  const official = ev('artificial-analysis', [{ metric, value: 55, version: 'v5' }]);
  const copy = ev('openrouter', [{ metric, value: 57 }]);
  const config = { expiryBySource: { 'artificial-analysis': 2 * H } };
  for (const records of [[copy, official], [official, copy]]) {
    const snapshot = buildSnapshot({
      caps: caps([['p', [lane('codex', 'gpt-6.2-sol', { effort: 'high' })]]]),
      evidenceByModel: { 'gpt-6-2-sol-high': records }, now: NOW, config
    });
    const f = snapshot.models['gpt-6-2-sol-high'].fields[metric];
    assert.equal(f.conflict, false);
    assert.equal(f.value, 55);
    assert.equal(f.benchmarkVersion, 'v5');
    assert.equal(f.expiresAt, new Date(NOW + H).toISOString());
    assert.deepEqual(f.republishedDiffers, [{ source: 'openrouter', value: 57 }]);
    assert.equal(f.observations.length, 2);
    assert.equal(catalogChecks(snapshot, 'p/codex').checks.find((c) => c.id === 'contradictions').status, 'pass');
  }
});

test('conflicting republishers of an absent origin pick no winner', () => {
  const metric = 'artificial_analysis_intelligence_index';
  const m = buildModelProfile(id, [ev('openrouter', [{ metric, value: 55 }]), ev('modelgrep', [{ metric, value: 57 }])], { now: NOW });
  const f = m.fields[metric];
  assert.deepEqual(f.independentOrigins, ['artificial-analysis']);
  assert.equal(f.conflict, true);
  assert.equal(f.value, null);
  assert.deepEqual(f.republishedDiffers ?? [], []);
});

test('conflicting origins keep every observation and pick no winner', () => {
  const metric = 'modelgrep_coding_composite';
  const m = buildModelProfile(id, [ev('modelgrep-ranking', [{ metric, value: 55 }]), ev('other', [{ metric, value: 57 }])], { now: NOW });
  const f = m.fields[metric];
  assert.equal(f.conflict, true);
  assert.equal(f.value, null);
  assert.equal(f.observations.length, 2);
});

test('missing data stays null, not zero or verified', () => {
  const m = buildModelProfile(id, [ev('artificial-analysis', [{ metric: 'price_1m_input_tokens_usd', value: null }])], { now: NOW });
  assert.equal(m.fields.price_1m_input_tokens_usd.value, null);
  const none = buildModelProfile(id, [{ source: 'modelgrep', status: 'unmatched', metrics: [], limitations: [] }], { now: NOW });
  assert.deepEqual(none.fields, {});
});

test('evidence past its expiry is labelled stale; field expiry overrides source expiry', () => {
  const old = ev('modelgrep', [{ metric: 'context_length_tokens', value: 1 }, { metric: 'max_output_tokens', value: 2 }], { fetchedAt: new Date(NOW - 5 * H).toISOString() });
  const m = buildModelProfile(id, [old], { now: NOW, config: { expiryBySource: { modelgrep: 6 * H }, expiryByField: { max_output_tokens: 4 * H } } });
  assert.equal(m.fields.context_length_tokens.freshness, 'fresh');
  assert.equal(m.fields.max_output_tokens.freshness, 'stale');
});

test('an agreeing fresh independent origin keeps the chosen value fresh in either order', () => {
  const metric = 'modelgrep_coding_composite';
  const metrics = [{ metric, value: 68 }];
  const stale = ev('modelgrep-ranking', metrics, { stale: true });
  const expired = ev('modelgrep-ranking', metrics, { fetchedAt: new Date(NOW - 25 * H).toISOString() });
  const fresh = ev('other', metrics);
  const field = (records) => buildModelProfile(id, records, { now: NOW }).fields[metric];

  for (const old of [stale, expired]) {
    assert.equal(field([old]).stale, true);
    for (const records of [[old, fresh], [fresh, old]]) {
      const resolved = field(records);
      assert.equal(resolved.value, 68);
      assert.equal(resolved.freshness, 'fresh');
      assert.equal(resolved.stale, false);
    }
  }
});

test('source outage carries last good fields forward as stale', () => {
  const first = buildModelProfile(id, [ev('artificial-analysis', [{ metric: 'artificial_analysis_coding_index', value: 61 }])], { now: NOW });
  const second = buildModelProfile(id, [down('artificial-analysis')], { now: NOW + H, previous: first });
  const f = second.fields.artificial_analysis_coding_index;
  assert.equal(f.value, 61);
  assert.equal(f.stale, true);
  assert.match(f.staleReason, /artificial-analysis/);
});

test('model drift: configured vs observed; unknown observed stays unknown', () => {
  const agents = [{ id: 'codex', observedModel: 'gpt-6.0', ready: true }, { id: 'pi', ready: true }];
  const s = buildSnapshot({ caps: caps([['p', [lane('codex', 'gpt-6.1-sol'), lane('pi', 'x')]]], agents), now: NOW });
  assert.equal(s.workers.find((w) => w.worker === 'codex').modelMatch, 'differs');
  assert.equal(s.workers.find((w) => w.worker === 'pi').modelMatch, 'unknown');
});

test('identity: a different reasoning setting is a different model key', () => {
  const s = buildSnapshot({ caps: caps([['p', [lane('a', 'm', { effort: 'high' }), lane('b', 'm', { effort: 'low' })]]]), now: NOW });
  assert.equal(Object.keys(s.models).length, 2);
});

test('project isolation: same worker, different models per project', () => {
  const s = buildSnapshot({ caps: caps([['p1', [lane('codex', 'm1')]], ['p2', [lane('codex', 'm2')]]]), now: NOW });
  assert.deepEqual(s.workers.map((w) => [w.key, w.configured.model]), [['p1/codex', 'm1'], ['p2/codex', 'm2']]);
});

test('required tools: false is missing, absent is unknown, and a user note is untouched', () => {
  const s = buildSnapshot({ caps: caps([['p', [lane('a', 'm', { shell: false, userNote: 'keep me' }), lane('b', 'm')]]]), now: NOW });
  const [a, b] = s.workers;
  assert.deepEqual(a.description.suitability.missingTools, ['shell']);
  assert.deepEqual(b.description.suitability.unknownTools, ['shell']);
  assert.equal(a.description.userNote, 'keep me');
  assert.equal(b.description.suitability.testedOutcomes, 'none logged');
  assert.equal(describeWorker(a, null).evidenceFreshness, 'no catalog evidence');
});

test('versions: model change makes a new version, old one superseded and readable; same facts do not', async () => {
  const store = createRegistryStore({ dir: tmp() });
  const quiet = { openrouter: async () => ({ ok: false, error: 'x' }), aa: async () => ({ ok: false, error: 'no_credentials' }), modelgrep: async () => ({ ok: false, error: 'x' }), ranking: noRanking, cache: { get: () => null, put() {}, fail() {} } };
  const a = await refreshRegistry({ caps: caps([['p', [lane('codex', 'm1')]]]), store, now: NOW, ...quiet });
  assert.equal(a.changed, true);
  const same = await refreshRegistry({ caps: caps([['p', [lane('codex', 'm1')]]]), store, now: NOW + H, ...quiet });
  assert.equal(same.changed, false);
  assert.equal(same.snapshot.version, a.snapshot.version);
  const b = await refreshRegistry({ caps: caps([['p', [lane('codex', 'm2')]]]), store, now: NOW + 2 * H, ...quiet });
  assert.equal(b.changed, true);
  assert.equal(b.snapshot.previous, a.snapshot.version);
  const old = store.get(a.snapshot.version);
  assert.equal(old.supersededBy, b.snapshot.version);
  assert.equal(old.workers[0].configured.model, 'm1');
  assert.equal(store.current().version, b.snapshot.version);
  assert.equal(store.get('../etc/passwd'), null);
});

test('concurrent refreshes share one run', async () => {
  let calls = 0;
  const opts = { caps: caps([['p', [lane('codex', 'm1')]]]), store: createRegistryStore({ dir: tmp() }), now: NOW, openrouter: async () => ({ ok: false, error: 'x' }), cache: { get: () => null, put() {}, fail() {} }, modelgrep: async () => ({ ok: false, error: 'x' }), ranking: noRanking, aa: async () => { calls += 1; return { ok: false, error: 'no_credentials' }; } };
  await Promise.all([refreshRegistry(opts), refreshRegistry(opts)]);
  assert.equal(calls, 1);
});

test('reads lanes from the real capabilities shape, including shell and effort', () => {
  const real = buildCapabilities({
    scan: { agents: [{ id: 'pi', ready: true, models: ['m'], model: { value: 'm' } }], projects: [{ name: 'p', hasFleet: true, fleet: { lanes: [{ agent: 'pi', lane: 'tests', model: 'm', shell: true, effort: 'high', caveats: ['402 on big max_tokens'] }] } }] },
    strategy: { agents: [] }, health: {}, openrouter: {}, policy: { rules: {} }
  });
  const s = buildSnapshot({ caps: real, now: NOW });
  assert.equal(s.workers.length, 1);
  assert.equal(s.workers[0].advertised.tools.shell, true);
  assert.equal(s.workers[0].configured.reasoning, 'high');
  assert.deepEqual(s.workers[0].readiness.caveats, ['402 on big max_tokens']);
});

test('scheduler: no calls on restart or idle ticks, one on model change, daily pass, manual cooldown', async () => {
  let t = NOW;
  const runs = [];
  const store = createRegistryStore({ dir: tmp() });
  const fake = async ({ caps: c }) => { runs.push(c.projects[0].fleet.lanes[0].model); return { changed: true, snapshot: { version: 'v' } }; };
  // a stored snapshot from 1 h ago: a restart must not refresh
  store.commit(buildSnapshot({ caps: caps([['p', [lane('a', 'm1')]]]), now: NOW - H }), NOW - H);
  const s = createRegistryScheduler({ store, refresh: fake, refreshMs: 24 * H, cooldownMs: 10 * 60e3, clock: () => t });
  assert.equal(s.tick(caps([['p', [lane('a', 'm1')]]])), null);
  assert.equal(s.tick(caps([['p', [lane('a', 'm1')]]])), null);
  assert.equal(runs.length, 0);
  await s.tick(caps([['p', [lane('a', 'm2')]]]));
  assert.deepEqual(runs, ['m2']);
  t += 23 * H; assert.equal(s.tick(caps([['p', [lane('a', 'm2')]]])), null);
  t += 2 * H; await s.tick(caps([['p', [lane('a', 'm2')]]]));
  assert.equal(runs.length, 2);
  assert.equal((await s.manual(caps([['p', [lane('a', 'm2')]]]))).ok, true);
  const again = await s.manual(caps([['p', [lane('a', 'm2')]]]));
  assert.equal(again.error, 'cooldown');
  assert.equal(runs.length, 3);
  assert.equal(s.status().refreshHours, 24);
});

test('modelgrep live shape: boolean pricing flag is not a price, capabilities stay booleans, AA republish dedupes', async () => {
  const { modelgrepEvidence } = await import('../src/model-evidence.mjs');
  // trimmed from a live https://modelgrep.com/api/v1/models response, 2026-11-17
  const lookup = { ok: true, fetchedAt: new Date(NOW - H).toISOString(), model: {
    id: 'x/m', context_length: 1000000, pricing: { input: 8, output: 40, caching: false, unit: 'usd_per_million_tokens' },
    capabilities: { tools: true, audio_in: false }, benchmarks: { artificial_analysis: { intelligence: 64.6, coding: null }, design_arena: { elo: 1499, category: '3d' } } } };
  const mg = modelgrepEvidence(requestedIdentity({ model: 'x/m' }), lookup, { now: NOW });
  const names = mg.metrics.map((m) => m.metric);
  assert.ok(!names.includes('pricing.caching'));
  assert.equal(mg.metrics.find((m) => m.metric === 'pricing.input').unit, 'usd_per_million_tokens');
  assert.ok(!names.includes('artificial_analysis_coding_index'));
  const prof = buildModelProfile(id, [ev('artificial-analysis', [{ metric: 'artificial_analysis_intelligence_index', value: 64.6 }]), mg], { now: NOW });
  assert.equal(prof.fields['capability.audio_in'].value, false);
  assert.equal(prof.fields['capability.audio_in'].observations[0].kind, 'advertised');
  assert.deepEqual(prof.fields.artificial_analysis_intelligence_index.independentOrigins, ['artificial-analysis']);
  assert.deepEqual(prof.fields.design_arena_elo.independentOrigins, ['design-arena']);
});

test('new lane missing from an old cached AA catalog asks AA again once; a fresh catalog does not', async () => {
  const run = async (ageMs) => {
    const calls = [];
    const aa = async ({ cache }) => {
      const hit = cache.get('aa:catalog:aa_language_models_free', NOW);
      calls.push(hit ? 'cached' : 'fetched');
      return hit ? { ok: true, cached: true, ageMs, fetchedAt: new Date(NOW - ageMs).toISOString(), entries: [] }
                 : { ok: true, cached: false, fetchedAt: new Date(NOW).toISOString(), entries: [{ slug: 'brand-new', name: 'Brand New' }] };
    };
    const cache = { get: () => ({ fresh: true, at: new Date(NOW - ageMs).toISOString() }), put() {}, fail() {} };
    const out = await refreshRegistry({ caps: caps([['p', [lane('a', 'brand-new')]]]), store: createRegistryStore({ dir: tmp() }), cache, aa, openrouter: async () => ({ ok: false, error: 'x' }), modelgrep: async () => ({ ok: false, error: 'x' }), ranking: noRanking, now: NOW });
    return { calls, status: Object.values(out.snapshot.models)[0].sources[0].status };
  };
  assert.deepEqual(await run(7 * H), { calls: ['cached', 'fetched'], status: 'matched' });
  assert.deepEqual(await run(1 * H), { calls: ['cached'], status: 'unmatched' });
});

test('a lane without a model uses the agent model in both refresh and snapshot', async () => {
  const seen = [];
  const out = await refreshRegistry({ caps: { agents: [{ id: 'cb', currentModel: 'hy3' }], projects: [{ name: 'p', lanes: [{ agent: 'cb', model: null }] }] },
    store: createRegistryStore({ dir: tmp() }), cache: { get: () => null, put() {}, fail() {} },
    openrouter: async () => ({ ok: false, error: 'x' }), aa: async () => ({ ok: false, error: 'no_credentials' }), modelgrep: async (m) => { seen.push(m); return { ok: false, error: 'x' }; }, ranking: noRanking, now: NOW });
  assert.deepEqual(seen, ['hy3']);
  assert.equal(out.snapshot.models.hy3.sources.length, 3);
});

test('refresh fetches the coding ranking once and records scores only for matching model ids', async () => {
  const calls = [];
  const fetchedAt = new Date(NOW - H).toISOString();
  const opts = {
    caps: caps([['p', [lane('a', 'openai/gpt-6.2-sol'), lane('b', 'z-ai/glm-5.3-flash'), lane('c', 'alpha'), lane('d', 'beta')]]]),
    store: createRegistryStore({ dir: tmp() }), cache: { get: () => null }, now: NOW,
    aa: noRanking, openrouter: noRanking, modelgrep: noRanking,
    ranking: async (collection) => {
      calls.push(collection);
      const data = [
        { id: 'openai/gpt-6.2-sol', metric_value: 68 },
        { id: 'z-ai/glm-5.3', metric_value: 73 },
        { id: 'provider/alpha', metric_value: 0 },
        { id: 'provider/beta', metric_value: 101 }
      ];
      return { ok: true, count: data.length, fetchedAt, stale: true, staleAt: fetchedAt, data };
    }
  };
  const { snapshot: { models } } = await refreshRegistry(opts);
  assert.deepEqual(calls, ['coding']);
  const field = models['gpt-6-2-sol'].fields.modelgrep_coding_composite;
  assert.equal(field.value, 68);
  assert.equal(field.stale, true, 'a failed ranking refresh marks even a recent score stale');
  assert.equal(field.observations[0].source, 'modelgrep-ranking');
  assert.equal(field.observations[0].retrievedAt, fetchedAt);
  assert.equal(models['glm-5-3-flash'].fields.modelgrep_coding_composite, undefined);
  assert.equal(models.alpha.fields.modelgrep_coding_composite.value, 0);
  assert.equal(models.beta.fields.modelgrep_coding_composite, undefined);

  const { snapshot } = await refreshRegistry({ ...opts, ranking: noRanking });
  assert.equal(snapshot.models['gpt-6-2-sol'].fields.modelgrep_coding_composite, undefined);
});

test('openrouter: exact id only, per-token prices become per-million, modelgrep copy of the price is not a second origin', async () => {
  const { openrouterEvidence, modelgrepEvidence } = await import('../src/model-evidence.mjs');
  const cat = { ok: true, fetchedAt: new Date(NOW - H).toISOString(), models: [{ id: 'deepseek/deepseek-v4-pro-0813', pricing: { prompt: '0.000000111', completion: '0.00000444' }, supported_parameters: ['tools'], architecture: { input_modalities: ['text'] }, reasoning: { supported_efforts: ['high', 'low'] } }] };
  assert.equal(openrouterEvidence(requestedIdentity({ model: 'deepseek-v4-pro' }), cat).status, 'unmatched');
  const idm = requestedIdentity({ model: 'deepseek/deepseek-v4-pro-0813', reasoning: 'xhigh' });
  const or = openrouterEvidence(idm, cat);
  assert.equal(or.metrics.find((m) => m.metric === 'pricing.input').value, 0.111);
  assert.equal(or.metrics.find((m) => m.metric === 'capability.vision').value, false);
  assert.ok(or.limitations.some((l) => /xhigh/.test(l)));
  const mg = modelgrepEvidence(idm, { ok: true, fetchedAt: or.fetchedAt, model: { id: 'deepseek/deepseek-v4-pro-0813', pricing: { input: 0.111, unit: 'usd_per_million_tokens' } } });
  const prof = buildModelProfile(idm, [or, mg], { now: NOW });
  assert.deepEqual(prof.fields['pricing.input'].independentOrigins, ['openrouter']);
  assert.deepEqual(prof.fields['pricing.input'].republished, ['modelgrep']);
  const mg2 = modelgrepEvidence(idm, { ok: true, fetchedAt: or.fetchedAt, model: { id: 'deepseek/deepseek-v4-pro-0813', pricing: { input: 0.2 } } });
  const price = buildModelProfile(idm, [mg2, or], { now: NOW }).fields['pricing.input'];
  assert.equal(price.conflict, false);
  assert.equal(price.value, 0.111);
  assert.deepEqual(price.republishedDiffers, [{ source: 'modelgrep', value: 0.2 }]);
});

test('coordination events carry a valid snapshot version only; never invented', async () => {
  const { normalizeCoordinationEvent } = await import('../src/coordination.mjs');
  const ok = normalizeCoordinationEvent({ type: 'jev.check.requested', capabilitySnapshot: '5c60c0134c58' });
  assert.equal(ok.event.capabilitySnapshot, '5c60c0134c58');
  assert.equal(normalizeCoordinationEvent({ type: 'jev.check.requested', capabilitySnapshot: 'latest' }).event.capabilitySnapshot, undefined);
  assert.equal(normalizeCoordinationEvent({ type: 'jev.check.requested' }).event.capabilitySnapshot, undefined);
});

test('catalog checks: scoped, never executed, unknown is not pass, untested listed', async () => {
  const { catalogChecks } = await import('../src/capability-registry.mjs');
  const configured = 'gpt-6.1-sol';
  const observedModel = 'gpt-6.2-sol';
  const snapshot = (available) => buildSnapshot({
    caps: caps([['p', [lane('pi', configured, { shell: true })]]], [
      { id: 'pi', ready: true, dispatchable: true, observedModel, models: [{ id: configured, available }] }
    ]),
    now: NOW,
    evidenceByModel: { 'gpt-6-1-sol': [ev('openrouter', [{ metric: 'capability.tools', value: true, kind: 'advertised' }, { metric: 'context_length_tokens', value: 1 }]), ev('modelgrep', [{ metric: 'context_length_tokens', value: 2 }])] }
  });
  const snap = snapshot(true);
  snap.version = 'abcabcabcabc';
  const r = catalogChecks(snap, 'p/pi', { requiredTools: ['shell', 'browser'] });
  const st = Object.fromEntries(r.checks.map((c) => [c.id, c.status]));
  assert.equal(r.scope, 'catalog-consistency');
  assert.equal(r.executed, false);
  assert.equal(r.snapshot, 'abcabcabcabc');
  assert.equal(st.identity, 'pass');
  assert.equal(st.configuration, 'pass');
  assert.equal(r.checks.find((c) => c.id === 'configuration').detail,
    'configured gpt-6.1-sol; last run used gpt-6.2-sol (any model that runs is acceptable)');
  for (const [available, expected] of [[false, 'fail'], [null, 'unknown']]) {
    const checks = catalogChecks(snapshot(available), 'p/pi').checks;
    assert.equal(checks.find((c) => c.id === 'configuration').status, expected);
    assert.equal(checks.find((c) => c.id === 'model-available').status, expected);
  }
  assert.equal(st.contradictions, 'fail');
  assert.equal(st['tool:shell'], 'pass');
  assert.equal(st['tool:browser'], 'unknown');
  assert.equal(r.ok, false);
  assert.ok(r.untested.includes('task success with this exact configuration'));
  assert.ok(r.untested.some((u) => u.startsWith('tools (advertised')));
  assert.equal(catalogChecks(snap, 'p/nobody').error, 'worker not in this snapshot');
  assert.equal(catalogChecks(null, 'p/pi').error, 'no snapshot');
});

test('advice: hard requirements exclude only on known failing values; unknown is an uncertainty', async () => {
  const { adviseWorkers } = await import('../src/capability-registry.mjs');
  const agents = [
    { id: 'codex', ready: true, dispatchable: true, currentModel: 'big', observedModel: 'big', health: { score: 90, dispatches: 40 } },
    { id: 'pi', ready: true, dispatchable: true, currentModel: 'small', observedModel: 'glm', health: { score: 60, dispatches: 4 } },
    { id: 'off', ready: false, dispatchable: true, currentModel: 'big' }
  ];
  const projects = [
    ['p', [lane('codex', 'big', { lane: 'core implementation', shell: true }), lane('pi', 'small', { lane: 'tests & CI' }), lane('off', 'big', { shell: true })]],
    ['q', [lane('codex', 'small', { lane: 'core implementation', shell: false })]]
  ];
  const evidenceByModel = {
    big: [ev('openrouter', [{ metric: 'context_length_tokens', value: 400000 }, { metric: 'artificial_analysis_coding_index', value: 60 }])],
    small: [ev('openrouter', [{ metric: 'context_length_tokens', value: 32000 }, { metric: 'artificial_analysis_coding_index', value: 40 }])]
  };
  const snap = buildSnapshot({ caps: caps(projects, agents), now: NOW, evidenceByModel });
  snap.version = 'feedfeedfeed';
  const a = adviseWorkers(snap, 'p', { taskType: 'core', tools: ['shell'], minContext: 100000 });
  assert.equal(a.snapshot, 'feedfeedfeed');
  assert.equal(a.selected.worker, 'codex');
  assert.ok(a.selected.points.some((p) => p.factor === 'lane matches task type' && p.points === 15));
  assert.ok(a.selected.points.some((p) => /coding_index 60/.test(p.factor) && p.points === 12));
  const ex = Object.fromEntries(a.excluded.map((e) => [e.worker, e.reasons.join('; ')]));
  assert.match(ex.pi, /context 32000 < 100000/);
  assert.match(ex.off, /not ready/);
  assert.ok(!('pi' in Object.fromEntries(a.alternatives.map((x) => [x.worker, 1]))));
  const piAdvice = (snapshot) => {
    const b = adviseWorkers(snapshot, 'p', { taskType: 'tests', tools: ['shell'] });
    return [b.selected, ...b.alternatives].find((x) => x.worker === 'pi');
  };
  const pi = piAdvice(snap);
  assert.deepEqual(pi.uncertainties, ['model availability for this agent unknown', 'tool "shell" not declared']);
  assert.ok(pi.points.some((p) => p.factor.endsWith('coding_index 40') && p.points === 8));
  for (const observedModel of ['small', undefined]) {
    const peers = agents.map((agent) => agent.id === 'pi' ? { ...agent, observedModel } : agent);
    const other = buildSnapshot({ caps: caps(projects, peers), now: NOW, evidenceByModel });
    assert.deepEqual(piAdvice(other), pi);
  }
  // project isolation: in q, codex has shell false and is excluded
  const c = adviseWorkers(snap, 'q', { tools: ['shell'] });
  assert.equal(c.none, true);
  assert.equal(c.reason, 'no registered worker meets the hard requirements');
  assert.equal(adviseWorkers(snap, 'nope', {}).none, true);
  assert.equal(adviseWorkers(null, 'p', {}).reason, 'no capability snapshot');
});

test('advice prefers AA coding, then modelgrep coding, then half-weight general intelligence for code tasks', async () => {
  const { adviseWorkers } = await import('../src/capability-registry.mjs');
  const coding = ev('artificial-analysis', [{ metric: 'artificial_analysis_coding_index', value: 50 }]);
  const composite = ev('modelgrep-ranking', [{ metric: 'modelgrep_coding_composite', value: 68 }]);
  const general = ev('artificial-analysis', [{ metric: 'artificial_analysis_intelligence_index', value: 60 }]);
  const agent = { id: 'a', ready: true, dispatchable: true, currentModel: 'alpha', observedModel: 'alpha' };
  const capability = caps([['p', [lane('a', 'alpha')]]], [agent]);
  for (const [taskType, evidence, factor, points] of [
    ['core', [coding, composite, general], /artificial_analysis_coding_index/, 10],
    ['core', [composite, general], /modelgrep_coding_composite/, 14],
    ['core', [{ ...composite, stale: true }, general], /modelgrep_coding_composite.*stale/, 7],
    ['core', [general], /general intelligence index/, 6],
    ['docs', [composite, general], /general intelligence index/, 6]
  ]) {
    const snap = buildSnapshot({ caps: capability, now: NOW, evidenceByModel: { alpha: evidence } });
    const benchmarks = adviseWorkers(snap, 'p', { taskType }).selected.points
      .filter((p) => /index|composite/.test(p.factor));
    assert.equal(benchmarks.length, 1);
    assert.match(benchmarks[0].factor, factor);
    assert.equal(benchmarks[0].points, points);
  }
});

test('advice excludes a worker whose agent cannot run its configured model (e2e finding)', async () => {
  const { adviseWorkers } = await import('../src/capability-registry.mjs');
  const agents = [{ id: 'pi', ready: true, dispatchable: true, models: [{ id: 'nemo', available: true }] }];
  const s1 = buildSnapshot({ caps: caps([['p', [lane('pi', 'nemo', { lane: 'tests & CI' })]]], agents), now: NOW });
  assert.equal(s1.workers[0].readiness.modelAvailable, true);
  assert.equal(adviseWorkers(s1, 'p', { taskType: 'tests' }).selected.worker, 'pi');
  const s2 = buildSnapshot({ caps: caps([['p', [lane('pi', 'deepseek/x', { lane: 'tests & CI' })]]], agents), now: NOW });
  const a = adviseWorkers(s2, 'p', { taskType: 'tests' });
  assert.equal(a.none, true);
  assert.match(a.excluded[0].reasons.join(), /does not advertise its configured model deepseek\/x/);
  const s3 = buildSnapshot({ caps: caps([['p', [lane('ghost', 'm')]]], []), now: NOW });
  assert.ok(adviseWorkers(s3, 'p', {}).selected.uncertainties.includes('model availability for this agent unknown'));
});

test('catalog check reports whether the agent can run its configured model', async () => {
  const { catalogChecks } = await import('../src/capability-registry.mjs');
  const agents = [{ id: 'pi', ready: true, dispatchable: true, models: [{ id: 'nemo', available: true }] }];
  const s = buildSnapshot({ caps: caps([['p', [lane('pi', 'other')]]], agents), now: NOW });
  const c = catalogChecks(s, 'p/pi').checks.find((x) => x.id === 'model-available');
  assert.equal(c.status, 'fail');
});

test('jevEvidence: real values per candidate, null for unknown, conflicts named', async () => {
  const { jevEvidence } = await import('../src/capability-registry.mjs');
  const agents = [{ id: 'pi', ready: true, dispatchable: true, observedModel: 'glm', models: [{ id: 'm1', available: true }], health: { score: 78, dispatches: 44 } }];
  const snap = buildSnapshot({ caps: caps([['p', [lane('pi', 'm1', { shell: true })]]], agents), now: NOW,
    evidenceByModel: { m1: [ev('openrouter', [{ metric: 'context_length_tokens', value: 1 }, { metric: 'capability.tools', value: true }]), ev('modelgrep', [{ metric: 'context_length_tokens', value: 2 }])] } });
  snap.version = 'abcabcabcabc';
  const e = jevEvidence(snap, 'p', ['pi', 'ghost']);
  assert.equal(e.capabilitySnapshot, 'abcabcabcabc');
  const pi = e.candidates[0];
  assert.equal(pi.canRunConfiguredModel, true);
  assert.equal(pi.facts.contextTokens, null, 'conflicting value is not picked');
  assert.deepEqual(pi.conflictingFacts, ['context_length_tokens']);
  assert.equal(pi.facts.tools, true);
  assert.equal(pi.facts.priceInputUsdPerM, null);
  assert.equal(pi.loggedOutcomes.dispatches, 44);
  assert.ok(pi.catalogChecks.includes('configuration:pass'));
  assert.equal(pi.modelMatch, 'not-required');
  assert.equal(pi.observedModel, null);
  assert.equal(pi.observedModelNote, 'last run used glm; any model that runs and completes the task is acceptable');
  assert.deepEqual(e.candidates[1], { worker: 'ghost', registered: false, modelMatch: 'not-required', observedModel: null });
  assert.equal(jevEvidence(null, 'p', ['pi']).capabilitySnapshot, null);
});

test('checkDecision sends the evidence and treats a malformed reply as failed, not a verdict', async () => {
  const dir = tmp();
  process.env.AGENT2MIND_COORDINATION_LOG = path.join(dir, 'c.jsonl');
  process.env.AGENT2MIND_SHARED_COORDINATION_LOG = path.join(dir, 's.jsonl');
  process.env.TYPESAFE_API_KEY = 'test-key';
  const { checkDecision } = await import('../src/jev.mjs');
  const realFetch = globalThis.fetch;
  let sent = null;
  try {
    globalThis.fetch = async (url, init) => { sent = JSON.parse(init.body); return { ok: true, status: 200, json: async () => ({ answers: { best: {} } }) }; };
    const r = await checkDecision({ task: 't', decision: 'd', candidates: ['pi'], evidence: { capabilitySnapshot: 'abcabcabcabc', candidates: [{ worker: 'pi' }] }, coordination: { capabilitySnapshot: 'abcabcabcabc' } });
    assert.equal(r.ok, false);
    assert.equal(r.error, 'malformed_reply');
    assert.match(sent.state.evidence, /abcabcabcabc/);
    assert.match(sent.questions.best.instructions, /state\.evidence/);
    globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({ answers: { best: { probabilities: { a: 0.9 }, legend: { a: 'best' }, confidence: 0.8 }, safe: { noul: 0.9 } } }) });
    const ok = await checkDecision({ task: 't', decision: 'd', candidates: ['pi'] });
    assert.equal(ok.verdict, 'accept');
    const log = fs.readFileSync(process.env.AGENT2MIND_COORDINATION_LOG, 'utf8');
    assert.match(log, /"sha256"/);
    assert.match(log, /jev\.check\.failed/);
  } finally {
    globalThis.fetch = realFetch;
    delete process.env.TYPESAFE_API_KEY; delete process.env.AGENT2MIND_COORDINATION_LOG; delete process.env.AGENT2MIND_SHARED_COORDINATION_LOG;
  }
});

test('catalogModel maps an alias to an exact catalog id; the sent name still decides availability', async () => {
  const agents = [{ id: 'dsh', ready: true, dispatchable: true, models: [{ id: 'deepseek-flash', available: true }] }];
  const seen = [];
  const out = await refreshRegistry({
    caps: { agents, projects: [{ name: 'p', lanes: [{ agent: 'dsh', model: 'deepseek-flash', catalogModel: 'deepseek/deepseek-v4.1-flash-1017' }] }] },
    store: createRegistryStore({ dir: tmp() }), cache: { get: () => null, put() {}, fail() {} },
    aa: async () => ({ ok: false, error: 'no_credentials' }), openrouter: async () => ({ ok: false, error: 'x' }),
    modelgrep: async (m) => { seen.push(m); return { ok: false, error: 'x' }; }, ranking: noRanking, now: NOW
  });
  const w = out.snapshot.workers[0];
  assert.deepEqual(seen, ['deepseek/deepseek-v4.1-flash-1017'], 'evidence is looked up by the catalog id');
  assert.equal(w.configured.model, 'deepseek-flash');
  assert.equal(w.configured.catalogModel, 'deepseek/deepseek-v4.1-flash-1017');
  assert.equal(w.readiness.modelAvailable, true, 'availability uses the name the agent sends');
});

test('an unmatched model name gets a fix-it hint with only the similar ids the sources returned', async () => {
  const { namingHint } = await import('../src/capability-registry.mjs');
  const w = { configured: { model: 'deepseek-flash', catalogModel: null } };
  const hint = namingHint(w, { sources: [{ status: 'unmatched', candidates: ['deepseek/deepseek-v4.1-flash-1017'] }, { status: 'unmatched', candidates: [] }] });
  assert.match(hint[0], /set catalogModel .*similar ids: deepseek\/deepseek-v4\.1-flash-1017/);
  assert.deepEqual(namingHint(w, { sources: [{ status: 'matched' }] }), []);
});

test('a restarted scheduler notices a lane that changed while the service was down', async () => {
  const store = createRegistryStore({ dir: tmp() });
  store.commit(buildSnapshot({ caps: caps([['p', [lane('a', 'm1')]]]), now: NOW - H }), NOW - H);
  const runs = [];
  const s = createRegistryScheduler({ store, refresh: async ({ caps: c }) => { runs.push(c.projects[0].fleet.lanes[0].model); return { changed: true, snapshot: { version: 'v' } }; }, clock: () => NOW });
  await s.tick(caps([['p', [lane('a', 'm2')]]]));
  assert.deepEqual(runs, ['m2']);
});

test('validateAssignment: block when the agent cannot run the model, warn on unknowns, ok when all pass', async () => {
  const { validateAssignment } = await import('../src/capability-registry.mjs');
  const agents = [{ id: 'dsh', lane: 'review', ready: true, dispatchable: true, observedModel: 'deepseek-flash', models: [{ id: 'deepseek-flash', available: true }] }];
  const base = buildSnapshot({ caps: caps([['x', [lane('dsh', 'deepseek-flash', { catalogModel: 'deepseek/v41' })]]], agents), now: NOW,
    evidenceByModel: { v41: [ev('openrouter', [{ metric: 'context_length_tokens', value: 1000 }]), ev('modelgrep', [{ metric: 'context_length_tokens', value: 1000 }])] } });
  base.version = 'abcabcabcabc';
  const c = { agents };
  const block = validateAssignment({ caps: c, snapshot: base, projects: ['p'], agent: 'dsh', model: 'deepseek-v4-pro' });
  assert.equal(block.results[0].verdict, 'block');
  assert.match(block.results[0].blockers.join(), /does not advertise deepseek-v4-pro/);
  const ok = validateAssignment({ caps: c, snapshot: base, projects: ['p', 'q'], agent: 'dsh', model: 'deepseek-flash', catalogModel: 'deepseek/v41' });
  assert.deepEqual(ok.results.map((r) => r.verdict), ['ok', 'ok']);
  const warn = validateAssignment({ caps: c, snapshot: base, projects: ['p'], agent: 'dsh', model: 'deepseek-flash' });
  assert.equal(warn.results[0].verdict, 'warn', 'no catalog match is a warning, not a pass');
  assert.match(warn.note, /not in the current snapshot/);
  const none = validateAssignment({ caps: c, snapshot: base, projects: ['p'], agent: 'ghost', model: 'm' });
  assert.equal(none.results[0].verdict, 'block');
});

test('mapped name: model facts are used, provider facts (price, context, speed) are unknown unless catalogFacts is "all"', async () => {
  const { jevEvidence, adviseWorkers } = await import('../src/capability-registry.mjs');
  const agents = [{ id: 'kimi', ready: true, dispatchable: true, models: [{ id: 'kimi-code/k3.1-pro', available: true }] }];
  const evm = { k: [ev('openrouter', [{ metric: 'context_length_tokens', value: 1048576 }, { metric: 'pricing.input', value: 2 }, { metric: 'artificial_analysis_coding_index', value: 70 }, { metric: 'capability.tools', value: true }])] };
  const mk = (extra) => { const s = buildSnapshot({ caps: caps([['p', [lane('kimi', 'kimi-code/k3.1-pro', { lane: 'core implementation', catalogModel: 'moonshot/k', ...extra })]]], agents), now: NOW, evidenceByModel: evm }); s.version = 'abcabcabcabc'; return s; };
  const s = mk({});
  const c = jevEvidence(s, 'p', ['kimi']).candidates[0];
  assert.equal(c.catalogFacts, 'model-only');
  assert.equal(c.facts.codingIndex, 70, 'benchmark is about the model: kept');
  assert.equal(c.facts.tools, true);
  assert.equal(c.facts.contextTokens, null, 'served context is the provider\'s: unknown');
  assert.equal(c.facts.priceInputUsdPerM, null);
  assert.match(c.providerFactsUnknown, /another provider/);
  const a = adviseWorkers(s, 'p', { taskType: 'core', minContext: 2000000, maxInputPricePerM: 1 });
  assert.equal(a.selected.worker, 'kimi', 'unknown provider facts never exclude');
  assert.ok(a.selected.uncertainties.some((u) => /context length unknown \(served by another provider/.test(u)));
  const all = jevEvidence(mk({ catalogFacts: 'all' }), 'p', ['kimi']).candidates[0];
  assert.equal(all.facts.contextTokens, 1048576, 'catalogFacts "all": the lane uses the catalog\'s own provider');
  assert.equal(adviseWorkers(mk({ catalogFacts: 'all' }), 'p', { minContext: 2000000 }).none, true);
});

test('a model with only the general intelligence index gets half-weight benchmark points, labelled', async () => {
  const { adviseWorkers, jevEvidence } = await import('../src/capability-registry.mjs');
  const agents = [{ id: 'kimi', ready: true, dispatchable: true, models: [{ id: 'k', available: true }] }];
  const s = buildSnapshot({ caps: caps([['p', [lane('kimi', 'k', { lane: 'review & second opinion' })]]], agents), now: NOW,
    evidenceByModel: { k: [ev('openrouter', [{ metric: 'artificial_analysis_intelligence_index', value: 46.5 }])] } });
  s.version = 'abcabcabcabc';
  const a = adviseWorkers(s, 'p', { taskType: 'review' }).selected;
  const p = a.points.find((x) => /general intelligence index 46\.5/.test(x.factor));
  assert.equal(p.points, 4.5, 'round(46.5/5)=9, half weight');
  assert.ok(a.uncertainties.some((u) => /general index used at half weight/.test(u)));
  assert.equal(jevEvidence(s, 'p', ['kimi']).candidates[0].facts.intelligenceIndex, 46.5);
});

test('a lane turning dispatchable (or not) triggers a registry refresh', async () => {
  const { lanesFingerprint } = await import('../src/capability-registry.mjs');
  const a = lanesFingerprint(caps([['p', [lane('q', 'm', { dispatchable: false })]]]));
  const b = lanesFingerprint(caps([['p', [lane('q', 'm', { dispatchable: true })]]]));
  assert.notEqual(a, b);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { AA_FREE_TOOL, requestedIdentity, createEvidenceCache, modelgrepRanking, orderEvidenceShortlist, aaEvidence, aaCatalog } from '../src/model-evidence.mjs';
import { gatherEvidence } from '../src/assessment.mjs';

const lanes = [{ agent: 'a', model: 'alpha' }, { agent: 'b', model: 'beta' }];
const unavailable = async () => ({ ok: false, error: 'unavailable' });

test('ranking preserves provenance and expires after one hour', async () => {
  const cache = createEvidenceCache({ file: null });
  let calls = 0;
  const fetchImpl = async () => { calls++; return { ok: true, json: async () => ({ answer: 'Design results', count: 2, data: [{ id: 'beta' }, { id: 'alpha' }] }) }; };
  const first = await modelgrepRanking('design', { cache, fetchImpl, now: 0 });
  assert.equal(first.answer, 'Design results');
  assert.equal(first.count, 2);
  assert.equal(first.fetchedAt, new Date(0).toISOString());
  await modelgrepRanking('design', { cache, fetchImpl, now: 3599999 });
  assert.equal(calls, 1);
  await modelgrepRanking('design', { cache, fetchImpl, now: 3600000 });
  assert.equal(calls, 2);
});

test('ranking keeps its last good result through fetch failure and backoff for up to seven days', async () => {
  const cache = createEvidenceCache({ file: null });
  const data = [{ id: 'alpha', metric_value: 68 }];
  const first = await modelgrepRanking('coding', { cache, now: 0,
    fetchImpl: async () => ({ ok: true, json: async () => ({ count: 1, data }) }) });
  const sevenDays = 7 * 24 * 3600e3;
  let failures = 0;
  const fetchImpl = async () => { failures++; return { ok: false, status: 503 }; };
  const stale = { ...first, cached: true, stale: true, staleAt: first.fetchedAt };
  assert.deepEqual(await modelgrepRanking('coding', { cache, fetchImpl, now: sevenDays - 1 }), stale);
  assert.deepEqual(await modelgrepRanking('coding', { cache, fetchImpl, now: sevenDays }), stale);
  assert.equal((await modelgrepRanking('coding', { cache, fetchImpl, now: sevenDays + 1 })).ok, false);
  assert.equal(failures, 1, 'backoff prevents retries even when last good has expired');
  assert.equal((await modelgrepRanking('coding', { cache, fetchImpl, now: sevenDays + 3600e3 })).ok, false);
  assert.equal(failures, 2);
});

test('empty, missing and 404 collections never use Elo', async () => {
  for (const body of [{ count: 0, data: [{ id: 'beta', elo: 9000 }] }, { data: [{ id: 'beta' }] }, { count: 2, data: [] }, null]) {
    const result = await modelgrepRanking('design', { fetchImpl: async () => ({ ok: body !== null, status: 404, json: async () => body }) });
    assert.equal(result.error, 'empty-collection');
    assert.deepEqual(orderEvidenceShortlist(lanes, [result]), lanes);
  }
});

test('UI uses design then components, records evidence, and preserves capacity precedence', async () => {
  const calls = [];
  const ranking = async (collection) => { calls.push(collection); return { ok: true, count: 2, answer: 'Ranked designs', fetchedAt: '2026-11-21T00:00:00.000Z', data: [{ id: 'beta' }, { id: 'alpha' }] }; };
  const result = await gatherEvidence(lanes, { taskType: 'ui', ranking, aa: unavailable, modelgrep: unavailable });
  assert.deepEqual(calls, ['design', 'ui-components']);
  assert.equal(result.shortlist[0].agent, 'b');
  const record = result.records.find((r) => r.collection === 'design');
  assert.equal(record.answer, 'Ranked designs');
  assert.equal(record.count, 2);
  assert.equal(record.fetchedAt, '2026-11-21T00:00:00.000Z');
  assert.match(record.sourceUrl, /rankings\/design$/);
  assert.equal(orderEvidenceShortlist([lanes[0], { ...lanes[1], busy: true }], result.rankings)[0].agent, 'a');
  const empty = await gatherEvidence(lanes, { taskType: 'ui', ranking: unavailable, aa: unavailable, modelgrep: unavailable });
  assert.deepEqual(empty.shortlist, lanes);
  assert.equal(empty.records[0].status, 'unavailable');
});

test('core collections and research/docs skip ranking', async () => {
  for (const taskType of ['core', 'research', 'docs']) {
    const calls = [];
    await gatherEvidence(lanes, { taskType, ranking: async (c) => { calls.push(c); return { ok: false }; }, aa: unavailable, modelgrep: unavailable });
    assert.deepEqual(calls, taskType === 'core' ? ['coding', 'agents'] : []);
  }
});

test('AA missing credentials and failures are unavailable with no score', async () => {
  const cache = createEvidenceCache({ file: null });
  cache.put('aa:catalog:aa_language_models_free', { entries: [] });
  const result = await aaCatalog({ key: '', cache });
  assert.equal(result.error, 'no_credentials');
  for (const catalog of [result, { ok: false, error: 'timeout' }]) {
    const evidence = aaEvidence({ model: 'alpha' }, catalog);
    assert.equal(evidence.status, 'unavailable');
    assert.deepEqual(evidence.metrics, []);
  }
});

test('AA free catalog projects and emits the versioned Intelligence Index', async () => {
  const calls = [];
  const client = {
    listTools: async () => [{ name: AA_FREE_TOOL }],
    call: async (tool, { fields }) => {
      calls.push({ tool, fields });
      return JSON.stringify({
        tier: 'free', intelligence_index_version: 5, pagination: { has_more: false },
        data: [{ slug: 'alpha', name: 'Alpha', evaluations: {
          artificial_analysis_intelligence_index: '61.2',
          artificial_analysis_coding_index: 65,
          artificial_analysis_agentic_index: 70
        } }]
      });
    }
  };
  const catalog = await aaCatalog({ client, cache: createEvidenceCache({ file: null }), now: 0 });
  assert.equal(catalog.ok, true);
  assert.deepEqual(calls.map(({ tool, fields }) => [tool, fields.filter((field) => field.startsWith('data.evaluations.'))]), [
    [AA_FREE_TOOL, ['data.evaluations.artificial_analysis_intelligence_index']]
  ]);
  assert.deepEqual(aaEvidence(requestedIdentity({ model: 'alpha' }), catalog, { now: 0 }).metrics, [
    { metric: 'artificial_analysis_intelligence_index', value: 61.2, version: 'v5' }
  ]);
});

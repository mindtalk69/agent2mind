import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';
import {
  digestEvidence, gatherEvidence, interpretTask, interpretationText, assessmentSummary,
  createAssessor, createAssessmentStore, normalizeTaskPackage, readProjectFleet
} from '../src/assessment.mjs';
import { createEvidenceCache, orderEvidenceShortlist, sameModelId } from '../src/model-evidence.mjs';
import { createPlanStore } from '../src/plan.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

const NOW = Date.parse('2026-12-10T12:00:00.000Z');
const AT = new Date(NOW).toISOString();
const bytes = (value) => Buffer.byteLength(JSON.stringify(value));
const lanes = [
  { agent: 'codex', lane: 'core', model: 'model-alpha', capabilities: ['core'] },
  { agent: 'pi', lane: 'core', model: 'model-beta', capabilities: ['core'] },
  { agent: 'goose', lane: 'core', model: 'model-missing', capabilities: ['core'] }
];

function rankingsFixture() {
  return ['coding', 'agents'].map((collection, c) => {
    const data = Array.from({ length: 240 }, (_, i) => ({
      id: `vendor/unrelated-${i}`, description: 'unrelated leaderboard detail '.repeat(30)
    }));
    // Exercise all three identity shapes, duplicates and asymmetric provider matching.
    data[17] = c ? { model: 'vendor/model-alpha' } : { model: { id: 'vendor/model-beta' } };
    data[139] = c ? { id: 'vendor/model-beta' } : { id: 'vendor/model-alpha' };
    data[211] = { model: 'vendor/model-beta' };
    data[12] = { id: 'vendor/model-alpha-mini' };
    if (c) data[230] = { id: 'vendor/model-secondary' };
    return { ok: true, count: 250, collection, fetchedAt: AT, cached: true,
      answer: c ? 42 : 'source order', data };
  });
}

function evidenceFixture() {
  const records = lanes.flatMap((lane) => ['artificial-analysis', 'modelgrep'].map((source, i) => ({
    source, sourceUrl: `https://example.test/${source}`, status: i ? 'matched' : 'config-unverified',
    reason: null, requested: { agent: lane.agent, model: lane.model, wanted: lane.model },
    matched: { slug: lane.model, id: `vendor/${lane.model}`, name: 'large matched metadata '.repeat(1000) },
    fetchedAt: AT, cached: true, ageMs: 0, collection: 'coding', answer: 'source order', count: 250,
    metrics: Array.from({ length: 8 }, (_, j) => ({ metric: `metric-${j}`, value: j })),
    limitations: ['advisory only'], candidates: Array.from({ length: 200 }, (_, j) => `candidate-${j}`),
    derivedFrom: ['artificial-analysis'], unused: 'discard me'.repeat(100)
  })));
  return { records, rankings: rankingsFixture(), catalog: { ok: true, fetchedAt: AT, cached: true }, shortlist: lanes };
}

const task = normalizeTaskPackage({
  id: 'digest', project: 'fixture', objective: 'Add parser', deliverable: 'parser with tests',
  acceptance: ['tests pass'], files: ['src/parser.mjs'], verify: 'node --test',
  taskType: 'core', capabilities: ['core'], authorization: { by: 'claude', dispatch: false }
}).task;

test('digest keeps shortlist ranking order, missing rows and busy-lane priority', () => {
  const gathered = evidenceFixture();
  const before = structuredClone(gathered);
  const shortlists = [
    lanes, [...lanes].reverse(), [lanes[2], lanes[0]], [],
    lanes.map((lane, i) => ({ ...lane, busy: i === 1 })),
    lanes.map((lane) => ({ ...lane, busy: true })),
    [{ ...lanes[0], model: 'vendor/model-alpha' }, { ...lanes[1], model: 'MODEL-BETA' }, lanes[2]],
    [{ ...lanes[0], model: 'other/model-alpha' }, lanes[1], lanes[2]],
    [lanes[2], { ...lanes[0], model: 'model-secondary' }]
  ];
  for (const shortlist of shortlists) {
    const digest = digestEvidence(gathered, shortlist);
    assert.deepEqual(orderEvidenceShortlist(shortlist, digest.rankings), orderEvidenceShortlist(shortlist, gathered.rankings));
    for (const [i, ranking] of digest.rankings.entries()) {
      const full = gathered.rankings[i];
      assert.equal(ranking.count, full.count);
      assert.equal(ranking.total, full.data.length);
      assert.deepEqual(ranking.data, full.data.flatMap((row, rank) => shortlist.some((lane) =>
        sameModelId(row.id || row.model?.id || row.model, lane.model)) ? [{
          ...(typeof row.id === 'string' ? { id: row.id } : {}),
          ...(typeof (row.model?.id ?? row.model) === 'string' ? { model: row.model?.id ?? row.model } : {}),
          rank
        }] : []));
      assert.ok(!ranking.data.some((row) => sameModelId(row.id || row.model?.id || row.model, 'model-missing')));
    }
  }
  assert.deepEqual(gathered, before, 'digest must not mutate source evidence');
});

test('digest preserves interpretation, JEV text, summary and provenance while shrinking payload', (t) => {
  const gathered = evidenceFixture();
  const digest = digestEvidence(gathered, lanes);
  const verification = { outcome: 'accept', probability: 0.82 };
  for (const proposed of lanes) {
    const local = { proposed, shortlist: lanes, uncertainties: ['local caveat'] };
    const full = interpretTask(task, local, gathered.records);
    const compact = interpretTask(task, local, digest.records);
    assert.deepEqual(compact, full);
    assert.equal(interpretationText(task, compact), interpretationText(task, full));
    assert.deepEqual(assessmentSummary({ project: 'fixture' }, local, digest, verification, NOW),
      assessmentSummary({ project: 'fixture' }, local, gathered, verification, NOW));
  }
  assert.deepEqual(digest.catalog, gathered.catalog);
  assert.equal(digest.payloadHash, createHash('sha256').update(JSON.stringify(gathered)).digest('hex'));
  assert.match(digest.payloadHash, /^[a-f0-9]{64}$/);
  assert.deepEqual(digest.records, gathered.records.map(({ matched, metrics, candidates, unused, ...record }) => ({
    ...record, matched: { slug: matched.slug, id: matched.id }, metrics: metrics.slice(0, 4), candidates: candidates.slice(0, 6)
  })));
  assert.ok(bytes(gathered) > 100_000);
  assert.ok(bytes(digest) < 10_000, `digest: ${bytes(digest)} bytes`);
  t.diagnostic(`fixture full=${bytes(gathered)} digest=${bytes(digest)} bytes`);
});

test('unavailable, unmatched, empty rankings and non-scalar ranking answers preserve consumers', () => {
  const gathered = { catalog: null, records: [
    { source: 'modelgrep', requested: { agent: 'codex', model: 'model-alpha' }, status: 'unavailable', reason: 'timeout', matched: null },
    { source: 'artificial-analysis', requested: { agent: 'codex', model: 'model-alpha' }, status: 'unmatched', candidates: ['other'] }
  ], rankings: [
    { ok: false, collection: 'coding', error: 'timeout', answer: { large: 'x'.repeat(100_000) } },
    { ok: true, collection: 'agents', count: 99, data: [], answer: ['not scalar'] }
  ] };
  const digest = digestEvidence(gathered, lanes);
  const local = { proposed: lanes[0], shortlist: lanes };
  assert.deepEqual(interpretTask(task, local, digest.records), interpretTask(task, local, gathered.records));
  assert.deepEqual(assessmentSummary({ project: 'fixture' }, local, digest, { outcome: 'accept' }, NOW),
    assessmentSummary({ project: 'fixture' }, local, gathered, { outcome: 'accept' }, NOW));
  assert.deepEqual(orderEvidenceShortlist(lanes, digest.rankings), orderEvidenceShortlist(lanes, gathered.rankings));
  for (const ranking of digest.rankings) {
    assert.equal(ranking.total, 0);
    assert.deepEqual(ranking.data, []);
    assert.equal(Object.hasOwn(ranking, 'answer'), false);
  }
  assert.equal(digest.rankings[1].count, 99, 'count does not become the filtered row count');
});

test('digest bounds record answers while preserving short strings and scalar values', () => {
  const answers = [{ large: 'x'.repeat(100_000) }, ['nested', { value: 1 }], 'x'.repeat(501),
    'short answer', 'x'.repeat(500), 42, 0, true, false, null, undefined];
  const gathered = { records: answers.map((answer) => ({ answer })), rankings: [] };
  const before = structuredClone(gathered);
  const digest = digestEvidence(gathered, lanes);
  for (const [i, answer] of answers.entries()) {
    const actual = digest.records[i].answer;
    if (i < 3) {
      assert.equal(typeof actual, 'string');
      assert.ok(actual.length <= 500);
      assert.equal(actual, JSON.stringify(answer).slice(0, 500));
    } else {
      assert.equal(actual, answer);
    }
  }
  assert.deepEqual(gathered, before);
});

test('digest treats null and other non-array ranking data as empty', () => {
  for (const data of [null, undefined, {}, 'not an array', 42, false]) {
    const digest = digestEvidence({ records: [], rankings: [{ ok: true, count: 99, data }] }, lanes);
    assert.equal(digest.rankings[0].total, 0);
    assert.deepEqual(digest.rankings[0].data, []);
    assert.equal(digest.rankings[0].count, 99);
  }
});

test('digest keeps only ranking identities, top-level numbers and original indices', () => {
  const gathered = { records: [], rankings: [{ ok: true, count: 4, data: [
    { id: 'unrelated', score: 100 },
    { model: { id: 'vendor/model-beta', description: 'nested detail' }, rank: 99,
      score: 98.5, zero: 0, description: 'large detail '.repeat(10_000), metadata: { score: 5 }, active: true },
    { id: 'vendor/model-alpha', model: 42, rank: -1, score: 80, label: 'discard' },
    { id: 0, model: 'vendor/model-beta', score: 70 }
  ] }] };
  const before = structuredClone(gathered);
  const digest = digestEvidence(gathered, lanes);
  assert.deepEqual(digest.rankings[0].data, [
    { model: 'vendor/model-beta', rank: 1, score: 98.5, zero: 0 },
    { id: 'vendor/model-alpha', rank: 2, score: 80 },
    { model: 'vendor/model-beta', rank: 3, score: 70 }
  ]);
  assert.deepEqual(orderEvidenceShortlist(lanes, digest.rankings), orderEvidenceShortlist(lanes, gathered.rankings));
  assert.deepEqual(gathered, before);
});

function runFixture(t, { unavailable = false } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-evidence-digest-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const root = path.join(dir, 'fixture');
  fs.mkdirSync(path.join(root, 'docs', 'agents'), { recursive: true });
  fs.writeFileSync(path.join(root, 'docs', 'agents', 'fleet.json'), JSON.stringify({
    project: 'fixture', policy: { maxConcurrentCeiling: null }, lanes
  }));
  const events = [], jevTasks = [];
  const store = createAssessmentStore({ file: path.join(dir, 'assessments.jsonl') });
  const rankings = rankingsFixture();
  const sources = {
    now: () => NOW,
    cache: createEvidenceCache({ file: null }),
    ranking: async (collection) => unavailable ? { ok: false, error: 'timeout' } : rankings.find((r) => r.collection === collection),
    aa: async () => ({ ok: false, error: 'no_credentials' }),
    modelgrep: async (model) => unavailable ? { ok: false, error: 'timeout' } : ({
      ok: true, fetchedAt: AT, model: { id: `vendor/${model}`, name: 'large metadata '.repeat(1000),
        context_length: 100000, max_output: 1000, pricing: { prompt: 1, completion: 2, extra: 3 } }
    })
  };
  const assessor = createTestAssessor({
    ...sources, store, planStore: createPlanStore({ file: path.join(dir, 'plans.jsonl') }),
    readFleet: readProjectFleet, readRoles: () => ({}), readProviderCredits: () => ({}),
    readRegistryVersion: () => 'fixture-v1',
    readRegistrySnapshot: () => ({ version: 'fixture-v1', models: {}, workers: lanes.map((lane) => ({
      project: 'fixture', worker: lane.agent, key: `fixture/${lane.agent}`, lane: lane.lane,
      configured: { model: lane.model, reasoning: null, catalogFacts: 'all' },
      observed: { model: lane.model }, modelMatch: 'same',
      readiness: { modelAvailable: true, ready: true, dispatchable: true, caveats: [] },
      outcomes: { dispatches: null, score: null, scope: 'agent' }
    })) }),
    readEvents: () => [], readProcessLines: () => [],
    readCaps: () => ({ generatedAt: AT, policy: { rules: { core: lanes.map((l) => l.agent) } },
      agents: lanes.map((l) => ({ id: l.agent, enabled: true, ready: true, dispatchable: true,
        currentModel: l.model, flagVerified: true, tasks: ['core'], health: { score: 0.9, dispatches: 5 },
        capacity: { status: 'idle' }, models: [{ id: l.model, available: true }] })) }),
    record: (input) => {
      const event = JSON.parse(JSON.stringify(input));
      events.push(event);
      return { ok: true, event };
    },
    inbox: () => {}, routingLog: () => {},
    jev: async (args) => { jevTasks.push(args.task); return { ok: true, verdict: 'accept', probability: 0.82 }; },
    dispatch: async () => { assert.fail('assessment-only test must not dispatch'); }
  });
  const pkg = { ...task, projectRoot: root, impact: 'high' };
  return { assessor, store, sources, pkg, events, jevTasks };
}

test('runJob persists compact evidence and event; full-evidence resume proposes the same agent', async (t) => {
  const s = runFixture(t);
  const submitted = s.assessor.submit(s.pkg);
  assert.equal(submitted.ok, true);
  const result = await s.assessor.run(submitted.job.id);
  assert.equal(result.job.state, 'qualified', result.job.summary);
  const job = s.store.get(submitted.job.id);
  const evidence = job.steps.evidence;
  const event = s.events.find((e) => e.type === 'evidence.received');
  assert.ok(event);
  assert.ok(bytes(evidence) < 10_000, `stored evidence: ${bytes(evidence)}`);
  assert.ok(bytes(event.data) < 10_000, `event data: ${bytes(event.data)}`);
  assert.equal(event.data.payloadHash, evidence.payloadHash);
  assert.deepEqual(event.data.rankings, evidence.rankings);
  assert.equal(job.steps.local.proposed.agent, 'pi', 'ranking promotes beta over locally preferred alpha');

  // Replay the old persisted shape through runJob, without a production-only switch.
  const full = await gatherEvidence(lanes, { ...s.sources, now: NOW, taskType: 'core' });
  const legacy = s.assessor.submit({ ...s.pkg, id: 'legacy' });
  assert.equal(legacy.ok, true);
  s.store.put({ ...legacy.job, steps: { ...legacy.job.steps, evidence: {
    for: evidence.for, records: full.records, catalog: full.catalog, rankings: full.rankings
  } } });
  const resumed = await s.assessor.run(legacy.job.id);
  assert.equal(resumed.job.state, 'qualified', resumed.job.summary);
  assert.equal(resumed.job.steps.local.proposed.agent, job.steps.local.proposed.agent);
  assert.deepEqual(s.store.get(legacy.job.id).steps.interpretation, job.steps.interpretation);
  assert.equal(resumed.job.summary, job.summary);
  assert.equal(s.jevTasks.length, 2);
  assert.equal(s.jevTasks[0], s.jevTasks[1]);
  assert.equal(resumed.job.steps.evidence.payloadHash, undefined, 'legacy evidence was reused');
  assert.equal(s.events.filter((e) => e.type === 'evidence.received').length, 1);
  const oldEventData = { assessmentId: job.id, revision: job.revision, run: job.run,
    catalog: full.catalog, rankings: full.rankings,
    evidence: full.records.map((r) => ({ source: r.source, sourceUrl: r.sourceUrl, status: r.status,
      reason: r.reason || null, requested: r.requested, matched: r.matched, fetchedAt: r.fetchedAt,
      cached: !!r.cached, metrics: r.metrics, limitations: r.limitations,
      candidates: (r.candidates || []).slice(0, 6), derivedFrom: r.derivedFrom || null })) };
  const oldEvidence = { for: evidence.for, records: full.records, catalog: full.catalog,
    rankings: full.rankings, at: evidence.at };
  t.diagnostic(`runJob full evidence=${bytes(oldEvidence)} stored evidence=${bytes(evidence)} old event data=${bytes(oldEventData)} event data=${bytes(event.data)} entire event=${bytes(event)} bytes`);
  t.diagnostic(`whole stored job=${bytes(job)} event evidence records=${bytes(event.data.evidence)} bytes; per candidate=${lanes.map((l) => `${l.agent}:${bytes(event.data.evidence.filter((r) => r.requested.agent === l.agent))}`).join(', ')}`);
});

test('runJob also digests evidence.unavailable without changing missing-evidence interpretation', async (t) => {
  const s = runFixture(t, { unavailable: true });
  const result = await s.assessor.run(s.assessor.submit(s.pkg).job.id);
  assert.equal(result.job.state, 'qualified', result.job.summary);
  const event = s.events.find((e) => e.type === 'evidence.unavailable');
  assert.ok(event);
  assert.equal(event.data.payloadHash, result.job.steps.evidence.payloadHash);
  assert.ok(bytes(event.data) < 10_000);
  assert.ok(result.job.steps.interpretation.uncertainties.some((u) => u.includes('unavailable')));
});

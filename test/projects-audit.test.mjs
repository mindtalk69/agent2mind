import test from 'node:test';
import assert from 'node:assert/strict';
import { laneHealthCell, projectAuditEntry, projectAuditSummary } from '../src/projects-audit.mjs';

function report(overrides = {}) {
  return {
    project: 'agent2mind',
    generatedAt: '2026-11-28T12:00:00.000Z',
    lanes: [
      {
        agent: 'copilot', lane: 'core', verdict: 'ok',
        findings: [{ code: 'used-recently', severity: 'info', detail: 'used 2h ago' }]
      },
      {
        agent: 'pi', lane: 'tests', verdict: 'stale',
        findings: [
          { code: 'verification-old', severity: 'block', detail: 'last verified 20d ago' },
          { code: 'live-model', severity: 'info', detail: 'live model matches pin' }
        ]
      },
      {
        agent: 'grok', lane: 'perf', verdict: 'not-routable',
        findings: [{ code: 'not-ready', severity: 'block', detail: 'lane is not ready' }]
      }
    ],
    summary: { project: 'agent2mind', lanes: 3, ok: 1, stale: 1, notRoutable: 1 },
    ...overrides
  };
}

test('projectAuditSummary keeps the summary and drops info findings', () => {
  const out = projectAuditSummary(report());
  assert.deepEqual(out.summary, { project: 'agent2mind', lanes: 3, ok: 1, stale: 1, notRoutable: 1 });
  assert.deepEqual(out.lanes, [
    { agent: 'copilot', lane: 'core', verdict: 'ok', findings: [] },
    {
      agent: 'pi', lane: 'tests', verdict: 'stale',
      findings: [{ code: 'verification-old', severity: 'block', detail: 'last verified 20d ago' }]
    },
    {
      agent: 'grok', lane: 'perf', verdict: 'not-routable',
      findings: [{ code: 'not-ready', severity: 'block', detail: 'lane is not ready' }]
    }
  ]);
});

test('projectAuditSummary tolerates a missing report', () => {
  assert.deepEqual(projectAuditSummary(null), { summary: null, lanes: [] });
  assert.deepEqual(projectAuditSummary({}), { summary: null, lanes: [] });
});

test('projectAuditEntry maps a failed audit to { error }', () => {
  assert.deepEqual(projectAuditEntry({ ok: false, report: null, error: 'boom' }), { error: 'boom' });
  assert.deepEqual(projectAuditEntry({ ok: false, report: null, error: '' }), { error: 'audit failed' });
  const entry = projectAuditEntry({ ok: true, report: report(), error: null });
  assert.equal(entry.summary.notRoutable, 1);
  assert.equal(entry.lanes.length, 3);
});

test('laneHealthCell gives ok/warn/bad and omits zero counts', () => {
  assert.deepEqual(laneHealthCell({ ok: 6, stale: 1, notRoutable: 3 }), { text: '6 ok · 1 stale · 3 blocked', cls: 'bad' });
  assert.deepEqual(laneHealthCell({ ok: 6, stale: 1, notRoutable: 0 }), { text: '6 ok · 1 stale', cls: 'warn' });
  assert.deepEqual(laneHealthCell({ ok: 10, stale: 0, notRoutable: 0 }), { text: '10 ok', cls: 'ok' });
  assert.deepEqual(laneHealthCell({ ok: 0, stale: 2, notRoutable: 0 }), { text: '2 stale', cls: 'warn' });
  assert.deepEqual(laneHealthCell({ ok: 0, stale: 0, notRoutable: 4 }), { text: '4 blocked', cls: 'bad' });
  assert.deepEqual(laneHealthCell(null), { text: '—', cls: 'ok' });
});

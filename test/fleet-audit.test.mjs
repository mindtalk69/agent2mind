import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { dispatchRuns, auditFleet, auditMarkdown, CODEX_AUXILIARY_MODELS } from '../src/fleet-audit.mjs';
import { laneFreshness } from '../src/capacity.mjs';
import { runFleetAudit } from '../src/audit-schedule.mjs';
import { createAssessmentStore } from '../src/assessment.mjs';

const NOW = Date.now();
const RECENT = new Date(NOW - 60_000).toISOString();

async function tempHome(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'fleet-audit-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  return dir;
}

function copilotLines({ cwd, selectedModel = 'mai-code-2', startTime = RECENT, resolved, metrics, malformed = false }) {
  const lines = [];
  if (malformed) lines.push('{"type":"session.start",');
  lines.push(JSON.stringify({
    type: 'session.start',
    data: { selectedModel, startTime, context: { cwd } },
    timestamp: startTime
  }));
  if (resolved) lines.push(JSON.stringify({ type: 'session.auto_mode_resolved', data: { chosenModel: resolved } }));
  if (metrics) {
    lines.push(JSON.stringify({
      type: 'session.shutdown',
      data: {
        accountingSnapshot: {
          modelMetrics: Object.fromEntries(Object.entries(metrics).map(([model, count]) => [model, { requests: { count } }]))
        }
      }
    }));
  }
  return lines.join('\n') + '\n';
}

async function writeCopilot(home, id, options) {
  const dir = path.join(home, '.copilot', 'session-state', id);
  await fs.mkdir(dir, { recursive: true });
  const file = path.join(dir, 'events.jsonl');
  await fs.writeFile(file, copilotLines(options));
  return file;
}

async function writeCodex(home, id, { cwd, at = RECENT, models = [] }) {
  const date = new Date(at);
  const dir = path.join(
    home, '.codex', 'sessions',
    String(date.getUTCFullYear()),
    String(date.getUTCMonth() + 1).padStart(2, '0'),
    String(date.getUTCDate()).padStart(2, '0')
  );
  await fs.mkdir(dir, { recursive: true });
  const lines = [
    JSON.stringify({ type: 'session_meta', timestamp: at, payload: { cwd, timestamp: at } }),
    ...models.map((model) => JSON.stringify({ type: 'turn_context', payload: { cwd, model } }))
  ];
  const file = path.join(dir, `rollout-${id}.jsonl`);
  await fs.writeFile(file, lines.join('\n') + '\n');
  return file;
}

function lane(overrides = {}) {
  return {
    agent: 'copilot',
    lane: 'core implementation',
    model: 'mai-code-2',
    flags: '--model mai-code-2',
    capabilities: ['core'],
    ready: true,
    enabled: true,
    verifiedAt: new Date(NOW - 60 * 60 * 1000).toISOString(),
    ...overrides
  };
}

function run(agent, branch, at, model, count = 1) {
  return { agent, branch, cwd: `/tmp/${branch}`, at, selectedModel: model, modelsUsed: { [model]: count }, source: agent };
}

function matchedSnapshot(project = 'proj', agent = 'copilot', model = 'mai-code-2') {
  return {
    workers: [{ key: `${project}/${agent}`, project, worker: agent, modelKey: model, description: { evidenceFreshness: 'fresh', limitations: [] } }],
    models: {
      [model]: {
        sources: [{ source: 'modelgrep', status: 'matched', fetchedAt: '2026-11-27T00:00:00.000Z' }],
        fields: {}
      }
    }
  };
}

test('copilot run records selected model and actual requests', async (t) => {
  const home = await tempHome(t);
  const root = path.join(home, 'projects', '.worktrees', 'proj');
  await writeCopilot(home, 'run-1', {
    cwd: path.join(root, 'agent-pin'), selectedModel: 'mai-code-2', metrics: { 'mai-code-2': 4 }
  });
  const runs = await dispatchRuns({ agent: 'copilot', home, worktreeRoot: root });
  assert.equal(runs.length, 1);
  assert.equal(runs[0].agent, 'copilot');
  assert.equal(runs[0].branch, 'agent-pin');
  assert.equal(runs[0].selectedModel, 'mai-code-2');
  assert.deepEqual(runs[0].modelsUsed, { 'mai-code-2': 4 });
  assert.equal(runs[0].source, 'copilot');
});

test('copilot Auto run is evidence the pin did not run', async (t) => {
  const home = await tempHome(t);
  const root = path.join(home, 'projects', '.worktrees', 'proj');
  await writeCopilot(home, 'run-auto', {
    cwd: path.join(root, 'agent-copilot-auto'), selectedModel: 'auto', resolved: 'gpt-6.1-terra', metrics: { 'gpt-6.1-terra': 3 }
  });
  const runs = await dispatchRuns({ agent: 'copilot', home, worktreeRoot: root });
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].modelsUsed, { 'gpt-6.1-terra': 3 });
  const report = auditFleet({
    fleet: { project: 'proj', lanes: [lane({ verifiedAt: RECENT })] },
    agents: [{ id: 'copilot', currentModel: 'mai-code-2', routerModels: ['fusion', 'auto'] }],
    snapshot: matchedSnapshot(), runs, project: 'proj', now: NOW
  });
  const finding = report.lanes[0].findings.find((item) => item.code === 'pin-used-drift');
  assert.ok(finding, 'pin-used-drift expected');
  assert.equal(finding.severity, 'block');
  assert.match(finding.detail, /agent-copilot-auto/);
  assert.match(finding.detail, /gpt-6\.1-terra/);
  assert.equal(report.lanes[0].verdict, 'stale');
});

test('a router pin reports the last run without model drift', () => {
  const router = lane({ model: 'fusion', flags: '--model fusion' });
  const report = auditFleet({
    fleet: { project: 'proj', lanes: [router] },
    agents: [{ id: 'copilot', currentModel: 'fusion', routerModels: ['fusion'] }],
    runs: [run('copilot', 'agent-fusion', RECENT, 'gpt-6-luna', 17)],
    now: NOW
  });
  const [result] = report.lanes;
  assert.deepEqual(result.findings.filter(({ code }) => code === 'router-pin' || code === 'pin-used-drift'), [{
    code: 'router-pin', severity: 'info', detail: 'pinned router fusion; last run used gpt-6-luna'
  }]);
  assert.equal(result.verdict, 'ok');
});

test('a router pin reports unknown for a run without model metrics', () => {
  const router = lane({ model: 'fusion', flags: '--model fusion' });
  const report = auditFleet({
    fleet: { project: 'proj', lanes: [router] },
    agents: [{ id: 'copilot', currentModel: 'fusion', routerModels: ['fusion'] }],
    runs: [{ agent: 'copilot', branch: 'agent-fusion', cwd: '/tmp/agent-fusion', at: RECENT, modelsUsed: {} }],
    now: NOW
  });
  const finding = report.lanes[0].findings.find(({ code }) => code === 'router-pin');
  assert.equal(finding?.detail, 'pinned router fusion; last run used unknown');
});

test('an empty scan router list falls back to the roster list', () => {
  const router = lane({ model: 'fusion', flags: '--model fusion' });
  const report = auditFleet({
    fleet: { project: 'proj', lanes: [router] },
    agents: [{ id: 'copilot', currentModel: 'fusion', routerModels: [] }],
    runs: [run('copilot', 'agent-fusion', RECENT, 'gpt-6-luna', 17)],
    now: NOW
  });
  const codes = report.lanes[0].findings.map(({ code }) => code);
  assert.ok(codes.includes('router-pin'));
  assert.ok(!codes.includes('pin-used-drift'));
});

test('a run before the last flag change is informational drift, not current drift', () => {
  const runAt = '2026-11-28T09:40:43.000Z';
  const flagsAt = '2026-11-28T10:37:13.000Z';
  const report = auditFleet({
    fleet: { project: 'proj', lanes: [lane({ verifiedAt: '2026-11-28T10:50:00.000Z' })] },
    agents: [{ id: 'copilot', currentModel: 'mai-code-2' }],
    snapshot: matchedSnapshot(),
    runs: [run('copilot', 'agent-time', runAt, 'gpt-6.1-terra')],
    project: 'proj', now: Date.parse('2026-11-28T11:00:00.000Z'),
    flagsChangedAt: Date.parse(flagsAt) // epoch milliseconds
  });
  const finding = report.lanes[0].findings.find((item) => item.code === 'pin-used-drift');
  assert.ok(finding, 'pin-used-drift expected');
  assert.equal(finding.severity, 'info');
  assert.match(finding.detail, /run 2026-11-28T09:40:43\.000Z predates the last flag change 2026-11-28T10:37:13\.000Z/);
  assert.equal(report.lanes[0].verdict, 'ok');
  assert.equal(report.summary.flagsChangedAt, flagsAt);
  const markdown = auditMarkdown(report);
  assert.match(markdown, /gpt-6\.1-terra \(agent-time\) 2026-11-28 09:40/);
  assert.match(markdown, /flags changed 2026-11-28T10:37:13\.000Z/);
});

test('a run at or after the last flag change is blocking drift', () => {
  const runAt = '2026-11-28T11:00:00.000Z';
  const report = auditFleet({
    fleet: { project: 'proj', lanes: [lane({ verifiedAt: '2026-11-28T11:05:00.000Z' })] },
    agents: [{ id: 'copilot', currentModel: 'mai-code-2' }],
    snapshot: matchedSnapshot(),
    runs: [run('copilot', 'agent-current', runAt, 'gpt-6.1-terra')],
    project: 'proj', now: Date.parse('2026-11-28T11:10:00.000Z'),
    flagsChangedAt: '2026-11-28T10:37:13.000Z' // ISO
  });
  const finding = report.lanes[0].findings.find((item) => item.code === 'pin-used-drift');
  assert.ok(finding, 'pin-used-drift expected');
  assert.equal(finding.severity, 'block');
  assert.match(finding.detail, /last run 2026-11-28T11:00:00\.000Z/);
  assert.doesNotMatch(finding.detail, /predates/);
  assert.equal(report.lanes[0].verdict, 'stale');
});

test('codex counts the main model and ignores auxiliary models', async (t) => {
  const home = await tempHome(t);
  const root = path.join(home, 'projects', '.worktrees', 'proj');
  await writeCodex(home, 'codex-1', {
    cwd: path.join(root, 'agent-codex'),
    models: ['gpt-6.1-sol', 'codex-auto-review', 'gpt-6.1-sol']
  });
  // An auxiliary-only side session is not a lane dispatch.
  await writeCodex(home, 'codex-aux-only', {
    cwd: path.join(root, 'agent-codex'),
    models: ['codex-auto-review']
  });
  assert.ok(CODEX_AUXILIARY_MODELS.includes('codex-auto-review'));
  const runs = await dispatchRuns({ agent: 'codex', home, worktreeRoot: root });
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].modelsUsed, { 'gpt-6.1-sol': 2 });
  assert.equal(runs[0].source, 'codex');
  const report = auditFleet({
    fleet: { project: 'proj', lanes: [lane({ agent: 'codex', model: 'gpt-6.1-sol', flags: '--model gpt-6.1-sol' })] },
    agents: [{ id: 'codex', currentModel: 'gpt-6.1-sol' }],
    snapshot: matchedSnapshot('proj', 'codex', 'gpt-6.1-sol'), runs, project: 'proj', now: NOW
  });
  assert.equal(report.lanes[0].lastRuns[0].used, 'gpt-6.1-sol');
});

test('sessions outside the worktree root are ignored', async (t) => {
  const home = await tempHome(t);
  const root = path.join(home, 'projects', '.worktrees', 'proj');
  await writeCopilot(home, 'outside', { cwd: path.join(home, 'projects', 'other-project'), metrics: { 'mai-code-2': 1 } });
  await writeCodex(home, 'outside-codex', { cwd: path.join(root, '..', 'proj-other'), models: ['gpt-6.1-sol'] });
  assert.deepEqual(await dispatchRuns({ agent: 'copilot', home, worktreeRoot: root }), []);
  assert.deepEqual(await dispatchRuns({ agent: 'codex', home, worktreeRoot: root }), []);
});

test('malformed session lines are skipped', async (t) => {
  const home = await tempHome(t);
  const root = path.join(home, 'projects', '.worktrees', 'proj');
  await writeCopilot(home, 'malformed', {
    cwd: path.join(root, 'agent-malformed'), selectedModel: 'mai-code-2', metrics: { 'mai-code-2': 2 }, malformed: true
  });
  const runs = await dispatchRuns({ agent: 'copilot', home, worktreeRoot: root });
  assert.equal(runs.length, 1);
  assert.deepEqual(runs[0].modelsUsed, { 'mai-code-2': 2 });
});

test('unknown agents have no dispatch history', async (t) => {
  const home = await tempHome(t);
  assert.deepEqual(await dispatchRuns({ agent: 'dsh', home, worktreeRoot: path.join(home, 'projects', '.worktrees', 'proj') }), []);
});

test('default window is the last 14 days, newest first', async (t) => {
  const home = await tempHome(t);
  const root = path.join(home, 'projects', '.worktrees', 'proj');
  const old = new Date(NOW - 30 * 86400000).toISOString();
  const newer = new Date(NOW - 2 * 60000).toISOString();
  await writeCopilot(home, 'old', { cwd: path.join(root, 'old-branch'), startTime: old, metrics: { 'mai-code-2': 1 } });
  await writeCopilot(home, 'new', { cwd: path.join(root, 'new-branch'), startTime: newer, metrics: { 'mai-code-2': 1 } });
  const runs = await dispatchRuns({ agent: 'copilot', home, worktreeRoot: root });
  assert.deepEqual(runs.map((entry) => entry.branch), ['new-branch']);
  const widened = await dispatchRuns({ agent: 'copilot', home, worktreeRoot: root, since: 60 });
  assert.deepEqual(widened.map((entry) => entry.branch), ['new-branch', 'old-branch']);
  // Only a number of days is accepted; other shapes fall back to the default window.
  const shaped = await dispatchRuns({ agent: 'copilot', home, worktreeRoot: root, since: '60' });
  assert.deepEqual(shaped.map((entry) => entry.branch), ['new-branch']);
});

test('pin != live is a warning when the lane flags enforce the pin', () => {
  const report = auditFleet({
    fleet: { project: 'proj', lanes: [lane({ flags: '--model mai-code-2', verifiedAt: RECENT })] },
    agents: [{ id: 'copilot', currentModel: 'fusion' }],
    snapshot: matchedSnapshot(), runs: [], project: 'proj', now: NOW
  });
  const finding = report.lanes[0].findings.find((item) => item.code === 'pin-live-drift');
  assert.equal(finding.severity, 'warn');
  assert.equal(report.lanes[0].verdict, 'ok');
});

test('pin != live blocks when the lane has no model flag', () => {
  const report = auditFleet({
    fleet: {
      project: 'proj',
      lanes: [lane({ agent: 'dsh', lane: 'review', model: 'deepseek-v4-pro', flags: '--profile headless', capabilities: ['review'], verifiedAt: RECENT })]
    },
    agents: [{ id: 'dsh', currentModel: 'deepseek-flash' }],
    snapshot: matchedSnapshot('proj', 'dsh', 'deepseek-v4-pro'), runs: [], project: 'proj', now: NOW
  });
  const finding = report.lanes[0].findings.find((item) => item.code === 'pin-live-drift');
  assert.equal(finding.severity, 'block');
  assert.match(finding.detail, /do not pass a model flag/);
  assert.equal(report.lanes[0].verdict, 'stale');
});

test('no snapshot and unmatched evidence both report no external evidence without a score', () => {
  const noSnapshot = auditFleet({
    fleet: { project: 'proj', lanes: [lane({ verifiedAt: RECENT })] },
    agents: [{ id: 'copilot', currentModel: 'mai-code-2' }],
    snapshot: null, runs: [], project: 'proj', now: NOW
  });
  assert.equal(noSnapshot.lanes[0].external.status, 'unavailable');
  assert.deepEqual(noSnapshot.lanes[0].external.sources, []);
  assert.ok(noSnapshot.lanes[0].findings.some((item) => item.code === 'no-external-evidence'));
  assert.equal('score' in noSnapshot.lanes[0], false);

  const unmatched = {
    workers: [{ key: 'proj/copilot', project: 'proj', worker: 'copilot', modelKey: 'mai-code-2', description: { evidenceFreshness: 'catalog has no matching entry', limitations: [] } }],
    models: { 'mai-code-2': { sources: [{ source: 'artificial-analysis', status: 'unmatched', fetchedAt: '2026-11-27T00:00:00.000Z' }], fields: {} } }
  };
  const report = auditFleet({
    fleet: { project: 'proj', lanes: [lane({ verifiedAt: RECENT })] },
    agents: [{ id: 'copilot', currentModel: 'mai-code-2' }],
    snapshot: unmatched, runs: [], project: 'proj', now: NOW
  });
  assert.equal(report.lanes[0].external.status, 'none');
  assert.deepEqual(report.lanes[0].external.sources, [{ source: 'artificial-analysis', status: 'unmatched', fetchedAt: '2026-11-27T00:00:00.000Z' }]);
  const finding = report.lanes[0].findings.find((item) => item.code === 'no-external-evidence');
  assert.match(finding.detail, /no external evidence/);
  assert.doesNotMatch(finding.detail, /\bscore\b/);
});

test('matched external evidence is reported with its sources', () => {
  const report = auditFleet({
    fleet: { project: 'proj', lanes: [lane({ verifiedAt: RECENT })] },
    agents: [{ id: 'copilot', currentModel: 'mai-code-2' }],
    snapshot: matchedSnapshot(), runs: [], project: 'proj', now: NOW
  });
  assert.equal(report.lanes[0].external.status, 'matched');
  assert.deepEqual(report.lanes[0].external.sources, [{ source: 'modelgrep', status: 'matched', fetchedAt: '2026-11-27T00:00:00.000Z' }]);
  assert.equal(report.lanes[0].findings.some((item) => item.code === 'no-external-evidence'), false);
});

test('not ready and disabled lanes are not routable', () => {
  const report = auditFleet({
    fleet: {
      project: 'proj',
      lanes: [
        lane({ agent: 'kimi', lane: 'review', model: 'kimi-code/k3.1-pro', flags: '--model kimi-code/k3.1-pro', capabilities: ['review'], ready: false, verifiedAt: RECENT }),
        lane({ agent: 'grok', lane: 'review', model: 'grok-4.7', flags: '--model grok-4.7', capabilities: ['review'], enabled: false, verifiedAt: RECENT })
      ]
    },
    agents: [{ id: 'kimi', currentModel: 'kimi-code/k3.1-pro' }, { id: 'grok', currentModel: 'grok-4.7' }],
    snapshot: null, runs: [], project: 'proj', now: NOW
  });
  assert.equal(report.lanes[0].verdict, 'not-routable');
  assert.ok(report.lanes[0].findings.some((item) => item.code === 'not-ready'));
  assert.equal(report.lanes[1].verdict, 'not-routable');
  assert.ok(report.lanes[1].findings.some((item) => item.code === 'disabled'));
});

test('missing live model makes the lane not routable', () => {
  const report = auditFleet({
    fleet: { project: 'proj', lanes: [lane({ verifiedAt: RECENT })] },
    agents: [], snapshot: matchedSnapshot(), runs: [], project: 'proj', now: NOW
  });
  assert.equal(report.lanes[0].live, null);
  assert.ok(report.lanes[0].findings.some((item) => item.code === 'live-unknown'));
  assert.equal(report.lanes[0].verdict, 'not-routable');
});

test('verification age and absence come from laneFreshness', () => {
  const missing = auditFleet({
    fleet: { project: 'proj', lanes: [lane({ verifiedAt: null })] },
    agents: [{ id: 'copilot', currentModel: 'mai-code-2' }],
    snapshot: matchedSnapshot(), runs: [], project: 'proj', now: NOW
  });
  const missingFinding = missing.lanes[0].findings.find((item) => item.code === 'verification-missing');
  assert.equal(missingFinding.severity, 'warn');
  assert.equal(missing.lanes[0].verdict, 'stale');

  const old = auditFleet({
    fleet: { project: 'proj', lanes: [lane({ verifiedAt: new Date(NOW - 30 * 86400000).toISOString() })] },
    agents: [{ id: 'copilot', currentModel: 'mai-code-2' }],
    snapshot: matchedSnapshot(), runs: [], project: 'proj', now: NOW
  });
  const oldFinding = old.lanes[0].findings.find((item) => item.code === 'verification-old');
  assert.match(oldFinding.detail, /older than 14 days/);
  assert.equal(old.lanes[0].verdict, 'stale');
});

test('invalid or future verifiedAt is its own verification-invalid finding', () => {
  for (const verifiedAt of ['invalid', new Date(NOW + 60_000).toISOString()]) {
    const report = auditFleet({
      fleet: { project: 'proj', lanes: [lane({ verifiedAt })] },
      agents: [{ id: 'copilot', currentModel: 'mai-code-2' }],
      snapshot: matchedSnapshot(), runs: [], project: 'proj', now: NOW
    });
    const finding = report.lanes[0].findings.find((item) => item.code === 'verification-invalid');
    assert.ok(finding, `verification-invalid expected for ${verifiedAt}`);
    assert.equal(finding.severity, 'warn');
    assert.match(finding.detail, /invalid or in the future/);
    assert.equal(report.lanes[0].findings.some((item) => item.code === 'verification-missing'), false);
    assert.equal(report.lanes[0].verdict, 'stale');
  }
});

test('laneFreshness returns codes parallel to reasons', () => {
  const now = Date.parse('2026-11-28T12:00:00Z');
  const base = { model: 'mai-code-2', verifiedAt: new Date(now - 3_600_000).toISOString() };
  const cases = [
    [{ ...base }, { liveModel: 'mai-code-2', now }, []],
    [{ ...base }, { liveModel: null, now }, ['live-unknown']],
    [{ ...base }, { liveModel: 'other', now }, ['pin-live-drift']],
    [{ ...base, verifiedAt: null }, { liveModel: 'mai-code-2', now }, ['verification-missing']],
    [{ ...base, verifiedAt: 'invalid' }, { liveModel: 'mai-code-2', now }, ['verification-invalid']],
    [{ ...base, verifiedAt: new Date(now + 60_000).toISOString() }, { liveModel: 'mai-code-2', now }, ['verification-invalid']],
    [{ ...base, verifiedAt: new Date(now - 15 * 86400000).toISOString() }, { liveModel: 'mai-code-2', now }, ['verification-old']]
  ];
  for (const [worker, options, expected] of cases) {
    const freshness = laneFreshness(worker, options);
    assert.deepEqual(freshness.codes, expected);
    assert.equal(freshness.codes.length, freshness.reasons.length);
  }
  const both = laneFreshness({ model: 'mai-code-2' }, { liveModel: null, now });
  assert.deepEqual(both.codes, ['live-unknown', 'verification-missing']);
  assert.equal(both.codes.length, both.reasons.length);
});

test('no capabilities is reported for a non-generalist lane', () => {
  const report = auditFleet({
    fleet: { project: 'proj', lanes: [lane({ capabilities: [], verifiedAt: RECENT })] },
    agents: [{ id: 'copilot', currentModel: 'mai-code-2' }],
    snapshot: matchedSnapshot(), runs: [], project: 'proj', now: NOW
  });
  assert.ok(report.lanes[0].findings.some((item) => item.code === 'no-capabilities'));
});

test('lastRuns keeps the three newest runs and reports the dominant used model', () => {
  const runs = [
    run('copilot', 'b1', new Date(NOW - 4 * 60000).toISOString(), 'mai-code-2'),
    run('copilot', 'b2', new Date(NOW - 3 * 60000).toISOString(), 'gpt-6.1-terra', 5),
    run('copilot', 'b3', new Date(NOW - 2 * 60000).toISOString(), 'mai-code-2'),
    run('copilot', 'b4', new Date(NOW - 60000).toISOString(), 'mai-code-2', 9)
  ];
  const report = auditFleet({
    fleet: { project: 'proj', lanes: [lane({ verifiedAt: RECENT })] },
    agents: [{ id: 'copilot', currentModel: 'mai-code-2' }],
    snapshot: matchedSnapshot(), runs, project: 'proj', now: NOW
  });
  assert.deepEqual(report.lanes[0].lastRuns.map((entry) => entry.branch), ['b4', 'b3', 'b2']);
  assert.equal(report.lanes[0].lastRuns[0].used, 'mai-code-2');
  assert.equal(report.lanes[0].lastRuns[2].used, 'gpt-6.1-terra');
});

test('summary carries capabilities generatedAt from either an array argument or a caps object', () => {
  const base = {
    fleet: { project: 'proj', lanes: [lane({ verifiedAt: RECENT })] },
    snapshot: matchedSnapshot(), runs: [], project: 'proj', now: NOW
  };
  const fromObject = auditFleet({ ...base, agents: { generatedAt: '2026-11-27T11:07:44.069Z', agents: [{ id: 'copilot', currentModel: 'mai-code-2' }] } });
  assert.equal(fromObject.summary.agentsGeneratedAt, '2026-11-27T11:07:44.069Z');
  const fromArgument = auditFleet({ ...base, agents: [{ id: 'copilot', currentModel: 'mai-code-2' }], agentsGeneratedAt: '2026-11-27T11:07:44.069Z' });
  assert.equal(fromArgument.summary.agentsGeneratedAt, '2026-11-27T11:07:44.069Z');
});

test('markdown has one table row per lane and a findings list', () => {
  const report = auditFleet({
    fleet: {
      project: 'proj',
      lanes: [
        lane({ verifiedAt: RECENT }),
        lane({ agent: 'codex', lane: 'core implementation', model: 'gpt-6.1-sol', flags: '--model gpt-6.1-sol', verifiedAt: RECENT })
      ]
    },
    agents: [{ id: 'copilot', currentModel: 'mai-code-2' }, { id: 'codex', currentModel: 'gpt-6.1-sol' }],
    snapshot: matchedSnapshot(), runs: [], project: 'proj', now: NOW
  });
  const markdown = auditMarkdown(report);
  assert.match(markdown, /\| Lane \| Pin \| Live \| Last run used \| External \| Credit \| Verdict \|/);
  const rows = markdown.split('\n').filter((line) => line.startsWith('|'));
  assert.equal(rows.length, 4); // header + separator + two lanes
  assert.match(markdown, /copilot \/ core implementation/);
  assert.match(markdown, /codex \/ core implementation/);
  assert.match(markdown, /no findings/);
});

test('T10b: provider credit drives no-credit / low-credit / credit-unknown', () => {
  const dshLane = lane({ agent: 'dsh', model: 'deepseek-v4-pro', flags: '--profile headless', verifiedAt: new Date(NOW - 3600e3).toISOString() });
  const base = {
    fleet: { project: 'proj', lanes: [dshLane, lane({ verifiedAt: new Date(NOW - 3600e3).toISOString() })] },
    agents: [{ id: 'dsh', currentModel: 'deepseek-v4-pro' }, { id: 'copilot', currentModel: 'mai-code-2' }],
    snapshot: { workers: [], models: {} }, runs: [], project: 'proj', now: NOW
  };
  const credits = (status, total) => ({ at: '2026-11-28T12:00:00.000Z', providers: { deepseek: { provider: 'deepseek', ok: status !== 'unknown', status, at: '2026-11-28T12:00:00.000Z', balances: total == null ? [] : [{ currency: 'USD', total }], error: status === 'unknown' ? 'auth' : null } } });

  const empty = auditFleet({ ...base, credits: credits('empty', 0) });
  const dsh = empty.lanes[0];
  assert.equal(dsh.verdict, 'not-routable');
  assert.equal(dsh.findings.find((f) => f.code === 'no-credit').severity, 'block');
  assert.equal(empty.summary.creditsAt, '2026-11-28T12:00:00.000Z');
  // Unmapped agents have explicit unknown credit in JSON and a dash in Markdown.
  assert.deepEqual(empty.lanes[1].credit, { status: 'unknown', provider: null });
  assert.ok(!empty.lanes[1].findings.some((f) => /credit/.test(f.code)));
  assert.match(auditMarkdown(empty), /^\| copilot .* \| — \| ok \|$/m);

  const low = auditFleet({ ...base, credits: credits('low', 0.74) }).lanes[0];
  assert.equal(low.findings.find((f) => f.code === 'low-credit').severity, 'warn');
  assert.match(low.findings.find((f) => f.code === 'low-credit').detail, /0\.74 USD/);
  assert.notEqual(low.verdict, 'not-routable');

  const unknown = auditFleet({ ...base, credits: credits('unknown') }).lanes[0];
  assert.equal(unknown.findings.find((f) => f.code === 'credit-unknown').severity, 'info');
  assert.match(unknown.findings.find((f) => f.code === 'credit-unknown').detail, /auth/);

  const unchecked = auditFleet({ ...base }).lanes[0];
  assert.match(unchecked.findings.find((f) => f.code === 'credit-unknown').detail, /not checked/);

  const md = auditMarkdown(auditFleet({ ...base, credits: credits('low', 0.74) }));
  assert.match(md, /\| Credit \|/);
  assert.match(md, /low \(0\.74 USD\)/);
});

test('an open Hermes credit mark excludes a reviewer even with a positive provider balance', () => {
  const options = {
    fleet: { lanes: [lane({ agent: 'dsh', model: 'deepseek-v4-pro', capabilities: ['review'] }), lane({ capabilities: ['review'] })] },
    agents: [{ id: 'dsh', currentModel: 'deepseek-v4-pro' }, { id: 'copilot', currentModel: 'mai-code-2' }],
    credits: { providers: { deepseek: { status: 'ok', at: new Date(NOW).toISOString(), balances: [{ currency: 'USD', total: 1 }] } } },
    now: NOW
  };
  const before = auditFleet(options);
  assert.deepEqual(before.review.pool, ['dsh', 'copilot']);
  assert.ok(!before.lanes[0].findings.some((finding) => finding.code === 'credit-mark'));

  const dryAgents = new Map([['dsh', { at: RECENT, signal: 'http-402' }]]);
  const report = auditFleet({ ...options, dryAgents });
  assert.equal(report.lanes[0].verdict, 'not-routable');
  assert.deepEqual(report.lanes[0].findings.find((finding) => finding.code === 'credit-mark'), {
    code: 'credit-mark', severity: 'block',
    detail: `Hermes credit mark since ${RECENT} (http-402); top up, then: node src/hermes-cli.mjs clear-dry dsh`
  });
  assert.deepEqual(report.review.pool, ['copilot']);
});

test('audit pairs reviewers with their source lanes and explains an unmatched role with providers', () => {
  const report = auditFleet({
    fleet: { lanes: [
      lane({ agent: 'dsh', model: 'deepseek-v4-pro', capabilities: ['review'], verifiedAt: null }),
      lane({ agent: undefined, capabilities: ['core'] }),
      lane({ agent: 'kimi', model: 'k3', capabilities: ['review'], advisory: true }),
      lane({ capabilities: ['review'] }),
      lane({ agent: 'codex', model: 'gpt-6.2-sol' })
    ] },
    agents: [
      { id: 'dsh', currentModel: 'deepseek-v4-pro' }, { id: 'kimi', currentModel: 'k3' },
      { id: 'copilot', currentModel: 'mai-code-2' }, { id: 'codex', currentModel: 'gpt-6.2-sol' }
    ],
    roles: { roles: { reviewer: {
      provider: 'opencode-go', model: 'opencode-go/glm-5.3-flash',
      fallback: [{ provider: 'kimi', model: 'k3' }, 'hy2']
    } } },
    now: NOW
  });
  const roleText = 'opencode-go/glm-5.3-flash (opencode-go) (fallback k3 (kimi), hy2 (opencode-go))';
  const detail = `reviewer role ${roleText} matches no routable review lane; reviewers follow fleet.json lane order`;
  assert.deepEqual(report.lanes.map(({ agent }) => agent), ['dsh', 'kimi', 'copilot', 'codex']);
  assert.deepEqual(report.review, {
    pool: ['dsh', 'copilot'], advisory: ['kimi'], role: {
      provider: 'opencode-go', model: 'opencode-go/glm-5.3-flash',
      fallback: [{ provider: 'kimi', model: 'k3' }, { provider: 'opencode-go', model: 'hy2' }]
    },
    matched: null, findings: [{ code: 'reviewer-role-unmatched', severity: 'warn', detail }]
  });
  const markdown = auditMarkdown(report);
  assert.match(markdown, /^## Reviewers$/m);
  assert.ok(markdown.includes(`- **Role:** ${roleText}\n`));
  assert.ok(markdown.includes(detail));
});

test('audit matches the reviewer role against routable review lanes and warns on shortfall', () => {
  const options = {
    fleet: { lanes: [lane({ agent: 'dsh', model: 'deepseek-v4-pro', capabilities: ['review'] }), lane({ capabilities: ['review'] })] },
    agents: [{ id: 'dsh', currentModel: 'deepseek-v4-pro' }, { id: 'copilot', currentModel: 'mai-code-2' }],
    credits: { providers: { deepseek: { status: 'empty' } } },
    now: NOW
  };
  const report = auditFleet({ ...options, roles: { reviewer: { model: 'mai-code-2' } } });
  const shortfall = { code: 'reviewer-shortfall', severity: 'warn', detail: '1 routable review lane(s); high-impact tasks need 2' };
  assert.equal(report.lanes[0].verdict, 'not-routable');
  assert.deepEqual(report.review, {
    pool: ['copilot'], advisory: [], role: { provider: 'kimi', model: 'mai-code-2', fallback: [] }, matched: 'copilot', findings: [shortfall]
  });
  const fallback = auditFleet({ ...options, roles: { reviewer: { model: 'deepseek-v4-pro', fallback: ['mai-code-2'] } } });
  assert.equal(fallback.review.matched, 'copilot');
  assert.deepEqual(fallback.review.findings, [shortfall]);
  for (const roles of [{}, { roles: { reviewer: { provider: 'copilot', model: '' } } }, undefined]) {
    const report = auditFleet({ ...options, roles });
    assert.deepEqual(report.review, {
      pool: ['copilot'], advisory: [], role: null, matched: null, findings: [shortfall]
    });
    assert.ok(auditMarkdown(report).includes('- **Role:** not set (reviewers follow fleet.json lane order)\n'));
  }
});

test('audit does not match a lane against an implicit reviewer model', () => {
  const report = auditFleet({
    fleet: { lanes: [lane({ agent: 'kimi', model: 'kimi-code/k3.1-pro', capabilities: ['review'] })] },
    agents: [{ id: 'kimi', currentModel: 'kimi-code/k3.1-pro' }],
    roles: { roles: { reviewer: { provider: 'kimi' } } },
    now: NOW
  });
  assert.deepEqual(report.review.pool, ['kimi']);
  assert.equal(report.review.matched, null);
});

async function auditRunnerFixture(t) {
  const projectRoot = await tempHome(t);
  const rolesFile = path.join(projectRoot, 'roles.json');
  const original = process.env.AGENT2MIND_ROLES;
  process.env.AGENT2MIND_ROLES = rolesFile;
  t.after(() => {
    if (original === undefined) delete process.env.AGENT2MIND_ROLES;
    else process.env.AGENT2MIND_ROLES = original;
  });
  const options = { projectRoot, deps: {
    readFleet: () => ({ fleet: { lanes: [lane({ capabilities: ['review'] })] } }),
    readCapabilities: () => ({ agents: [{ id: 'copilot', currentModel: 'mai-code-2' }] }),
    registrySnapshot: () => null,
    dispatchRuns: async () => [],
    readProviderCredits: () => null,
    readDryAgents: () => new Map(),
    now: () => NOW
  } };
  return { options, rolesFile };
}

test('audit runner uses the configured role and reports the pool if the roles file cannot be read', async (t) => {
  const { options, rolesFile } = await auditRunnerFixture(t);
  await fs.writeFile(rolesFile, JSON.stringify({ roles: { reviewer: { model: 'mai-code-2' } } }));
  const configured = await runFleetAudit(options);
  assert.equal(configured.ok, true, configured.error);
  assert.equal(configured.report.review.matched, 'copilot');

  await fs.rm(rolesFile);
  const unavailable = await runFleetAudit(options);
  assert.equal(unavailable.ok, true, unavailable.error);
  assert.equal(unavailable.report.review.role, null);
  assert.deepEqual(unavailable.report.review.pool, ['copilot']);
});

test('audit runner reports marks from the assessment store and tolerates a read failure', async (t) => {
  const { options } = await auditRunnerFixture(t);
  const file = path.join(options.projectRoot, 'assessments.jsonl');
  const store = createAssessmentStore({ file });
  store.put({ id: 'credit-failure', creditFailure: { agent: 'copilot', at: RECENT, exhausted: true } });
  const before = await fs.readFile(file, 'utf8');

  const marked = await runFleetAudit({ ...options, deps: { ...options.deps, readDryAgents: () => store.dryAgents() } });
  assert.equal(marked.ok, true, marked.error);
  assert.deepEqual(marked.report.review.pool, []);
  assert.match(auditMarkdown(marked.report), /Hermes credit mark since .* \(unknown\)/);
  assert.equal(await fs.readFile(file, 'utf8'), before);

  const unavailable = await runFleetAudit({ ...options, deps: { ...options.deps, readDryAgents: () => {
    throw new Error('assessment store cannot be read');
  } } });
  assert.equal(unavailable.ok, true, unavailable.error);
  assert.deepEqual(unavailable.report.review.pool, ['copilot']);
});

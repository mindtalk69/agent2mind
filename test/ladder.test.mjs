import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLadder, renderMarkdown, canonicalTypes, collectRows } from '../src/ladder.mjs';

const NOW = new Date('2026-11-01T00:00:00Z');

const scan = {
  agents: [
    { id: 'codex', lane: 'core implementation', ready: true, models: ['gpt-6.1-sol', 'gpt-6.1'], model: { value: 'gpt-6.1-sol' }, effort: null },
    { id: 'agy', lane: 'UI & frontend', ready: true, models: ['gemini-4-argon'], model: { value: 'gemini-4-argon' }, effort: '--effort' },
    { id: 'pi', lane: 'tests & CI', ready: true, models: ['nemotron'], model: { value: 'nemotron' }, effort: null },
    { id: 'muse', lane: 'docs & migration', ready: true, models: [], model: { value: null }, effort: '--effort' },
    { id: 'codebuddy', lane: 'review', ready: false, models: ['cb-1'], model: { value: 'cb-1' }, effort: null },
    { id: 'claude', lane: 'coordinator', ready: true, models: ['opus'], model: { value: 'opus' }, effort: null },
    { id: 'lead', lane: 'coordinator', ready: true, models: ['opus'], model: { value: 'opus' }, effort: null }
  ],
  projects: [{ name: 'demo', dir: '/tmp/demo' }]
};

const policy = {
  coordinators: ['claude', 'hermes', 'jev'],
  maxAgents: 3,
  rules: {
    core: ['codex', 'agy'],
    ui: ['agy', 'codex'],
    tests: ['pi', 'codex'],
    docs: ['muse', 'codex']
  }
};

const row = (project, agent, lane, result, date = '2026-10-30', classes = []) => ({ project, agent, lane, result, date, classes, note: '', files: '' });

const build = (rows) => buildLadder({ project: 'demo', rows, scan, strategy: { projects: { demo: { apply: true } } }, policy, now: NOW });

test('task types are matched from the words the logs actually use', () => {
  assert.deepEqual(canonicalTypes('UI page + tests'), ['ui', 'tests']);
  assert.deepEqual(canonicalTypes('core'), ['core']);
  assert.deepEqual(canonicalTypes('deploy/infra'), []);
  assert.deepEqual(canonicalTypes(''), []);
});

test('with no evidence the ladder is policy order and says so', () => {
  const l = build([]);
  const core = l.types.find((t) => t.id === 'core');
  assert.equal(core.scope, 'none');
  assert.deepEqual(core.rungs.map((r) => r.agent).slice(0, 2), ['codex', 'agy']);
  for (const r of core.rungs) {
    assert.equal(r.score, 50);
    assert.equal(r.basis, 'policy');
    assert.equal(r.confidence, 'none');
  }
  assert.match(l.notes.join(' '), /policy, not evidence/);
});

test('clean dispatch history outranks a losing streak', () => {
  const rows = [
    ...Array.from({ length: 4 }, (_, i) => row('demo', 'codex', 'core', 'merged', `2026-10-${28 + i}`)),
    ...Array.from({ length: 3 }, () => row('demo', 'agy', 'core', 'dropped'))
  ];
  const core = build(rows).types.find((t) => t.id === 'core');
  assert.equal(core.scope, 'project');
  assert.deepEqual(core.rungs.map((r) => r.agent).slice(0, 2), ['codex', 'agy']);
  assert.equal(core.rungs[0].confidence, 'evidence');
  assert.ok(core.rungs[0].score > 70, `codex scored ${core.rungs[0].score}`);
  assert.ok(core.rungs[1].score < 40, `agy scored ${core.rungs[1].score}`);
  assert.equal(core.rungs[1].dispatches, 3);
});

test('the owner repairing a diff is reported but does not sink a merged dispatch', () => {
  const rows = Array.from({ length: 3 }, () => row('demo', 'codex', 'core', 'merged', '2026-10-30', ['repair']));
  const rung = build(rows).types.find((t) => t.id === 'core').rungs[0];
  assert.equal(rung.repairs, 3);
  assert.ok(rung.score >= 75, `merged-with-review scored ${rung.score}`);
});

test('leaving the brief is a real penalty', () => {
  const clean = build(Array.from({ length: 3 }, () => row('demo', 'codex', 'core', 'merged'))).types.find((t) => t.id === 'core').rungs[0];
  const scoped = build(Array.from({ length: 3 }, () => row('demo', 'codex', 'core', 'merged', '2026-10-30', ['scope']))).types.find((t) => t.id === 'core').rungs[0];
  assert.ok(scoped.score < clean.score, `${scoped.score} !< ${clean.score}`);
});

test('a thin project falls back to fleet history, at lower confidence', () => {
  const rows = [
    row('demo', 'agy', 'ui', 'merged', '2026-10-30'),
    ...Array.from({ length: 6 }, (_, i) => row('other', 'agy', 'ui', 'merged', `2026-10-2${i}`))
  ];
  const ui = build(rows).types.find((t) => t.id === 'ui');
  assert.equal(ui.scope, 'fleet');
  assert.equal(ui.projectDispatches, 1);
  assert.equal(ui.rungs[0].agent, 'agy');
  assert.equal(ui.rungs[0].confidence, 'evidence'); // 7 clean would be "strong"; fleet downgrades it
  assert.equal(ui.rungs[0].dispatches, 7);
});

test('coordinators, unready binaries and model-less agents never become rungs', () => {
  const l = build([]);
  const core = l.types.find((t) => t.id === 'core');
  assert.ok(!core.rungs.some((r) => ['claude', 'lead', 'codebuddy', 'muse'].includes(r.agent)));
  const excluded = Object.fromEntries(l.excluded.map((x) => [x.agent, x.reason]));
  assert.match(excluded.claude, /coordinator/);
  assert.match(excluded.lead, /coordinator/);
  assert.match(excluded.codebuddy, /not on PATH/);
  assert.match(excluded.muse, /model catalog/);
});

test('task types outside the policy vocabulary are surfaced, not silently dropped', () => {
  const l = build([row('demo', 'codex', 'deploy/infra', 'merged'), row('demo', 'codex', 'security config', 'merged')]);
  assert.deepEqual(l.unknown.map((u) => u.label).sort(), ['deploy/infra', 'security config']);
  assert.match(l.notes.join(' '), /no rule/);
});

test('markdown cites the log lines and the regeneration command', () => {
  const md = renderMarkdown(build([row('demo', 'codex', 'core', 'merged', '2026-10-30')]));
  assert.match(md, /^# Dispatch ladder — demo/m);
  assert.match(md, /\*\*codex\*\*/);
  assert.match(md, /> 2026-10-30 · merged/);
  assert.match(md, /node src\/cli\.mjs ladder demo --write/);
  assert.match(md, /Not on the ladder/);
});

test('an unknown project is an error, not an empty ladder', () => {
  assert.throws(() => buildLadder({ project: 'nope', rows: [], scan, policy, now: NOW }), /unknown project/);
});

test('collectRows tags each line with its project', async () => {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const path = await import('node:path');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-ladder-'));
  fs.mkdirSync(path.join(dir, 'tasks'));
  fs.writeFileSync(path.join(dir, 'tasks', 'ROUTING-LOG.md'), '2026-10-01 | codex | core | a.ts | merged | clean\n');
  const rows = collectRows([{ name: 'demo', dir }]);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].project, 'demo');
  assert.equal(rows[0].agent, 'codex');
  fs.rmSync(dir, { recursive: true, force: true });
});

test('an empty policy rule means nobody, not the whole roster', () => {
  const l = buildLadder({
    project: 'demo', rows: [], scan,
    strategy: { projects: {} },
    policy: { coordinators: [], rules: { core: [] } },
    now: NOW
  });
  assert.deepEqual(l.types.find((t) => t.id === 'core').rungs, []);
  assert.deepEqual(l.types.find((t) => t.id === 'core').allowed, []);
});

test('a multi-type label reports the half the policy cannot order', () => {
  const l = buildLadder({
    project: 'demo',
    rows: [row('demo', 'agy', 'UI page + tests', 'merged')],
    scan,
    strategy: { projects: {} },
    policy: { coordinators: [], rules: { ui: ['agy'] } },
    now: NOW
  });
  assert.equal(l.types.find((t) => t.id === 'ui').dispatches, 1);
  assert.deepEqual(l.unknown.map((u) => u.label), ['tests']);
  assert.match(l.notes.join(' '), /no rule/);
});

test('rows are sorted before last/evidence are derived', () => {
  const rows = [
    row('demo', 'codex', 'core', 'merged', '2026-10-30'),
    row('demo', 'codex', 'core', 'merged', '2026-10-01')
  ];
  const rung = buildLadder({
    project: 'demo', rows, scan,
    strategy: { projects: {} },
    policy: { coordinators: [], rules: { core: ['codex'] } },
    now: NOW
  }).types.find((t) => t.id === 'core').rungs[0];
  assert.equal(rung.last, '2026-10-30');
  assert.deepEqual(rung.evidence.map((e) => e.date), ['2026-10-01', '2026-10-30']);
});

test('a policy leader with no history is called out, not silently omitted', () => {
  const l = buildLadder({
    project: 'demo',
    rows: [row('demo', 'codex', 'core', 'dropped', '2026-10-30')],
    scan,
    strategy: { projects: {} },
    policy: { coordinators: [], rules: { core: ['agy', 'codex'] } },
    now: NOW
  });
  assert.deepEqual(l.summary.leaders, []);
  assert.match(l.summary.concerns.join(' '), /agy leads with no history/);
});

test('effort comes from the project lane config, not from history', () => {
  const l = buildLadder({
    project: 'demo', rows: [], scan,
    strategy: { projects: { demo: { lanes: { codex: { effort: 'high' } } } } },
    policy: { coordinators: [], rules: { core: ['codex'] } },
    now: NOW
  });
  assert.equal(l.types.find((t) => t.id === 'core').rungs[0].effort, 'high');
});

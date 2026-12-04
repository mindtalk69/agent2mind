import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { RUN_MAX_AGE_DAYS, collectNotices, inboxNotices, noticeFor, runFailures } from '../src/notices.mjs';

const at = '2026-11-28T16:05:00.000Z';

function fixture(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-notices-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

function writeRun(root, branch, { state = 'failed', agent = 'codex', exit = 1, commits = 2, agentLog, dispatchLog, finished = at } = {}) {
  const dir = path.join(root, '.worktrees', 'project', branch);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '.agent-status'), `state=${state} agent=${agent} exit=${exit} commits=${commits} finished=${finished}\n`);
  if (agentLog !== undefined) fs.writeFileSync(path.join(dir, '.agent.log'), agentLog);
  if (dispatchLog !== undefined) fs.writeFileSync(`${dir}.dispatch.log`, dispatchLog);
  return dir;
}

function report(status, fields = {}) {
  return { id: status, type: 'supervision.report', status, project: 'project', at, ...fields };
}

test('failure notices use exact plain-language wording without log signals', () => {
  const cases = [
    ['credits', 'top-up', 'high', 'Codex needs a top-up'],
    ['rate_limit', 'plan-limit', 'medium', 'Codex hit its plan limit - resets in 30 min', 30],
    ['rate_limit', 'plan-limit', 'medium', 'Codex hit its plan limit - resets in 0 min', 0],
    ['rate_limit', 'plan-limit', 'medium', 'Codex hit its plan limit - reset time unknown', null],
    ['auth', 'sign-in', 'high', 'Codex needs to sign in again'],
    ['network', 'failure', 'medium', 'Codex could not reach its provider'],
    ['context', 'failure', 'medium', 'Codex: the task is too large for its model'],
    ['timeout', 'failure', 'medium', 'Codex ran out of time on the review'],
    ['killed', 'failure', 'medium', 'Codex was stopped before finishing the review'],
    ['task', 'failure', 'medium', 'Codex could not finish the review'],
    ['question', 'failure', 'medium', 'Codex has a question about the review'],
    ['unknown', 'failure', 'medium', 'Codex failed on the review - cause unknown']
  ];
  for (const [failureClass, kind, severity, title, resetMinutes] of cases) {
    const failure = { class: failureClass, resetMinutes, signal: 'HTTP 402 balance $1.23' };
    const actual = noticeFor(failure, { agent: 'codex', task: 'the review' });
    assert.deepEqual(actual, { kind, severity, title });
    assert.deepEqual(actual.title.match(/\d+/g) || [], resetMinutes == null ? [] : [String(resetMinutes)]);
  }
});

test('run failures read bounded log tails and keep exit evidence', (t) => {
  const root = fixture(t);
  writeRun(root, 'credits', { agent: 'muse', dispatchLog: `HTTP 401\n${'x'.repeat(65536)}\nHTTP 402 insufficient balance` });
  writeRun(root, 'killed', { exit: 143, dispatchLog: 'stopped' });
  writeRun(root, 'missing-log', { exit: 143 });
  writeRun(root, 'done', { state: 'done', exit: 0, dispatchLog: 'HTTP 402' });
  fs.mkdirSync(path.join(root, '.worktrees', 'project', 'no-status'));

  const runs = runFailures({ roots: [path.join(root, 'missing'), root], now: new Date(at) });
  const byBranch = Object.fromEntries(runs.map(run => [run.branch, run]));
  assert.deepEqual(Object.keys(byBranch).sort(), ['credits', 'killed', 'missing-log']);
  assert.deepEqual(byBranch.credits, {
    source: 'run', project: 'project', branch: 'credits', agent: 'muse', at,
    failure: { class: 'credits', signal: '402', exitCode: 1, commits: 2 }
  });
  assert.equal(noticeFor(byBranch.credits.failure, byBranch.credits).kind, 'top-up');
  assert.equal(byBranch.killed.failure.class, 'killed');
  assert.equal(byBranch['missing-log'].failure.class, 'killed');

  const reads = [];
  const base = path.join(root, '.worktrees', 'project');
  runFailures({ roots: [root], now: new Date(at), readLogTail: (file, bytes) => { reads.push([path.relative(base, file), bytes]); return ''; } });
  assert.deepEqual(reads.sort(), ['credits', 'killed', 'missing-log'].flatMap(branch => [
    [`${branch}.dispatch.log`, 65536], [path.join(branch, '.agent.log'), 65536]
  ]));
});

test('insufficient balance in the agent log yields a top-up notice', (t) => {
  const root = fixture(t);
  writeRun(root, 'credits', { agent: 'muse', agentLog: `HTTP 401\n${'x'.repeat(65536)}\ninsufficient balance` });

  const { notices } = collectNotices({ runs: runFailures({ roots: [root], now: new Date(at) }) });
  assert.deepEqual(notices.map(({ kind, title }) => [kind, title]), [['top-up', 'Muse needs a top-up']]);
});

test('runs older than RUN_MAX_AGE_DAYS are skipped but dateless runs are kept', (t) => {
  assert.equal(RUN_MAX_AGE_DAYS, 14);
  const root = fixture(t);
  const now = new Date(at);
  const daysAgo = (n) => new Date(now.getTime() - n * 24 * 60 * 60 * 1000).toISOString();
  const killed = { state: 'failed', agent: 'codex', exit: 143, commits: 2, dispatchLog: 'stopped' };
  writeRun(root, 'recent-13', { ...killed, finished: daysAgo(13) });
  writeRun(root, 'old-15', { ...killed, finished: daysAgo(15) });
  writeRun(root, 'old-october', { ...killed, finished: '2026-10-15T10:00:00.000Z' });
  const dateless = path.join(root, '.worktrees', 'project', 'no-date');
  fs.mkdirSync(dateless, { recursive: true });
  fs.writeFileSync(path.join(dateless, '.agent-status'), 'state=failed agent=codex exit=143 commits=2\n');
  fs.writeFileSync(`${dateless}.dispatch.log`, 'stopped');

  const runs = runFailures({ roots: [root], now });
  assert.deepEqual(runs.map((run) => run.branch).sort(), ['no-date', 'recent-13']);
});

test('a symlinked agent log leaves only the dispatch log for classification', (t) => {
  const root = fixture(t);
  const dir = writeRun(root, 'symlinked-log', { dispatchLog: 'HTTP 402 insufficient balance' });
  const target = path.join(root, 'other.log');
  fs.writeFileSync(target, 'HTTP 401 Unauthorized');
  fs.symlinkSync(target, path.join(dir, '.agent.log'));

  assert.deepEqual(runFailures({ roots: [root], now: new Date(at) }).map(run => run.failure.class), ['credits']);
});

test('done runs without commits surface provider refusals and worker questions', (t) => {
  const root = fixture(t);
  const done = { state: 'done', exit: 0, commits: 0, agent: 'codebuddy' };
  const rateLimit = '429 usage exceeds frequency limit, reset at 2026-11-29 14:02:12 UTC+8';
  writeRun(root, 'policy-audit', {
    ...done, agentLog: rateLimit,
    dispatchLog: '[done] codebuddy on policy-audit (exit 0), 0 commit(s) ahead of main\n'
  });
  writeRun(root, 'credits', { ...done, dispatchLog: 'HTTP 402 insufficient balance' });
  writeRun(root, 'auth', { ...done, agentLog: 'HTTP 401 Unauthorized' });
  writeRun(root, 'normal', { ...done, agentLog: 'Review completed successfully' });
  writeRun(root, 'network', { ...done, agentLog: 'DNS error: failed to lookup address' });
  writeRun(root, 'scope', { ...done, agent: 'codex', agentLog: 'May I change the scope?' });
  writeRun(root, 'committed', { ...done, commits: 1, agentLog: rateLimit });

  const { notices } = collectNotices({ runs: runFailures({ roots: [root], now: new Date(at) }) });
  assert.deepEqual(notices.map(({ branch, kind, title }) => [branch, kind, title]).sort(), [
    ['auth', 'sign-in', 'Codebuddy (Tencent) needs to sign in again'],
    ['credits', 'top-up', 'Codebuddy (Tencent) needs a top-up'],
    ['policy-audit', 'plan-limit', 'Codebuddy (Tencent) hit its plan limit - resets 2026-11-29 14:02 UTC+8'],
    ['scope', 'failure', 'Codex has a question about scope']
  ]);
});

test('inbox notices project the supported supervision statuses', () => {
  const detail = 'x'.repeat(150);
  const events = [
    report('provider-credit', { severity: 'medium', detail: 'Provider account is running low' }),
    report('provider-credit', { id: 'topped-up', severity: 'info', detail: 'Provider account topped up' }),
    report('auto-recovered', { data: { autoRecovery: { from: 'codex', to: 'muse', failureClass: 'credits' } } }),
    report('awaiting-orchestrator', { detail }),
    report('blocked', { detail: 'Worker stopped', agent: 'muse', data: { branch: 'review' } }),
    report('fleet-audit', { severity: 'medium', detail: 'Audit summary · /private/report.md' }),
    report('qualified'),
    report('blocked', { type: 'notification', detail: 'Other event' })
  ];
  const notices = inboxNotices(events);
  assert.deepEqual(notices.map(({ kind, severity, title }) => [kind, severity, title]), [
    ['top-up', 'medium', 'Provider account is running low'],
    ['recovered', 'info', 'Provider account topped up'],
    ['recovered', 'info', 'codex failed (credits) - task moved to muse'],
    ['failure', 'high', detail.slice(0, 140)],
    ['failure', 'high', 'Worker stopped'],
    ['audit', 'medium', 'Audit summary']
  ]);
  assert.deepEqual(notices[2].moved, { from: 'codex', to: 'muse' });
  assert.equal(notices[2].agent, 'codex');
  assert.equal(notices[4].agent, 'muse');
  assert.equal(notices[4].branch, 'review');
});

test('collection sorts instants, limits the feed and counts undismissed actionable notices', () => {
  const events = [
    report('blocked', { at: '2026-11-28T16:03:00.000Z', detail: 'Worker stopped' }),
    report('fleet-audit', { at: '2026-11-28T16:07:00.000Z', severity: 'info', detail: 'Audit summary' })
  ];
  const runs = [{ source: 'run', project: 'project', branch: 'review', agent: 'muse', at: '2026-11-28T23:05:00+07:00', failure: { class: 'killed' } }];
  const { notices, unread } = collectNotices({ events, runs, now: at });
  assert.deepEqual(notices.map(n => n.kind), ['audit', 'failure', 'failure']);
  assert.equal(unread, 2);
  const [audit, run, blocked] = notices;
  assert.deepEqual(run, {
    id: run.id, at: runs[0].at, kind: 'failure', severity: 'medium', title: 'Muse was stopped before finishing review',
    agent: 'muse', project: 'project', branch: 'review', moved: null, source: 'run', dismissed: false
  });
  assert.deepEqual(audit, {
    id: audit.id, at: events[1].at, kind: 'audit', severity: 'info', title: 'Audit summary',
    agent: null, project: 'project', branch: null, moved: null, source: 'inbox', dismissed: false
  });
  assert.equal(new Set(notices.map(n => n.id)).size, 3);
  for (const notice of notices) assert.match(notice.id, /^[0-9a-f]{12}$/);
  for (const notice of notices) assert.equal(notice.dismissed, false);
  const next = collectNotices({ events: events.toReversed(), runs, now: Date.now(), dismissed: { [run.id]: at }, limit: 2 });
  assert.deepEqual(next, { notices: [audit, { ...run, dismissed: true }], unread: 0 });
  assert.equal(collectNotices({ events, runs, dismissed: { [blocked.id]: at } }).unread, 1);
});

test('every notice carries a dismissed flag from the dismiss store', () => {
  const events = [
    report('blocked', { id: 'keep', detail: 'Worker stopped' }),
    report('blocked', { id: 'drop', detail: 'Another worker failed' })
  ];
  const { notices, unread } = collectNotices({ events, dismissed: {} });
  assert.ok(notices.every(n => n.dismissed === false));
  assert.equal(unread, 2);
  const stamped = collectNotices({ events, dismissed: { [notices[0].id]: at } });
  assert.equal(stamped.notices.find(n => n.id === notices[0].id).dismissed, true);
  assert.equal(stamped.notices.find(n => n.id === notices[1].id).dismissed, false);
  assert.equal(stamped.unread, 1);
});

test('only the newest audit per project appears and audits do not count as unread', () => {
  const audit = fields => report('fleet-audit', { severity: 'medium', ...fields });
  const blocked = report('blocked', { detail: 'Worker stopped' });
  const events = [
    audit({ id: 'second', at: '2026-11-28T16:08:00Z', detail: 'Second audit' }),
    audit({ id: 'latest', at: '2026-11-28T09:09:00-07:00', detail: 'Latest audit', severity: 'high' }),
    audit({ id: 'first', at: '2026-11-28T16:06:00Z', detail: 'First audit' }),
    audit({ id: 'third', at: '2026-11-28T23:08:30+07:00', detail: 'Third audit' }),
    audit({ id: 'other', project: 'other', detail: 'Other project audit' }),
    blocked
  ];
  const { notices, unread } = collectNotices({ events, limit: 3 });
  assert.deepEqual(notices.map(({ title }) => title), ['Latest audit', 'Other project audit', 'Worker stopped']);
  assert.equal(unread, collectNotices({ events: [blocked] }).unread);
});

test('notices routes validate dismissals, keep auth and persist private state', { timeout: 30000 }, async (t) => {
  const root = fixture(t);
  writeRun(root, 'review', { exit: 143, dispatchLog: 'stopped', finished: new Date(Date.now() - 60 * 60 * 1000).toISOString() });
  const inbox = path.join(root, 'coordination-inbox.jsonl');
  fs.writeFileSync(inbox, JSON.stringify(report('blocked', { detail: 'Another worker failed' })) + '\n');
  const stateFile = path.join(root, 'notices-state.json');

  const listener = net.createServer();
  await new Promise(resolve => listener.listen(0, '127.0.0.1', resolve));
  const { port } = listener.address();
  await new Promise(resolve => listener.close(resolve));
  const base = `http://127.0.0.1:${port}`;
  const preload = path.join(root, 'no-network.mjs');
  fs.writeFileSync(preload, 'globalThis.fetch = async () => { throw Error("Unexpected external request"); };');
  const child = spawn(process.execPath, ['--import', preload, 'src/server.mjs'], { cwd: new URL('..', import.meta.url), stdio: 'ignore', env: {
    ...process.env, HOST: '127.0.0.1', PORT: String(port), A2M_TOKEN: 'notices-test',
    A2M_ASSESSMENTS: 'off', A2M_FLEET_AUDIT: 'off', A2M_GEO_REFRESH: 'off', A2M_CAPABILITY_REGISTRY: 'off',
    AGENT2MIND_DATA: root, AGENT2MIND_STATE: root, AGENT2MIND_AGENT_HOME: root, AGENT2MIND_PROJECT_ROOTS: root,
    AGENT2MIND_COORDINATION_INBOX: inbox, AGENT2MIND_COORDINATION: 'off', OPENROUTER_API_KEY: ''
  } });
  const exit = once(child, 'exit');
  try {
    let ready = false;
    for (let i = 0; i < 100 && child.exitCode === null; i++) {
      try { await fetch(base, { signal: AbortSignal.timeout(500) }); ready = true; break; }
      catch { await delay(50); }
    }
    assert.ok(ready, 'dashboard server started');
    const headers = { authorization: 'Bearer notices-test', 'content-type': 'application/json' };
    const get = async () => {
      const response = await fetch(`${base}/api/notices`, { headers });
      assert.equal(response.status, 200);
      return response.json();
    };
    const post = (payload, options = {}) => fetch(`${base}/api/notices/dismiss`, {
      method: 'POST', headers: { ...headers, origin: base, ...options }, body: JSON.stringify(payload)
    });

    assert.equal((await fetch(`${base}/api/notices`)).status, 401);
    assert.equal((await post({ all: true }, { authorization: '' })).status, 401);
    assert.equal((await post({ all: true }, { origin: 'https://elsewhere.invalid' })).status, 403);
    const feed = await get();
    assert.equal(feed.ok, true);
    assert.ok(Number.isFinite(Date.parse(feed.at)));
    assert.equal(feed.unread, 2);
    assert.deepEqual(new Set(feed.notices.map(n => n.source)), new Set(['run', 'inbox']));
    const [first, second] = feed.notices.map(n => n.id);
    for (const payload of [null, [], {}, { ids: first }, { ids: [null] }, { ids: ['abc'] }, { ids: ['ABCDEFGHIJKL'] },
      { ids: Array(201).fill(first) }, { ids: ['bad'], all: true }, { ids: [first], all: false }, { all: false }, { all: true, extra: 1 }]) {
      assert.equal((await post(payload)).status, 400, JSON.stringify(payload));
    }
    assert.equal(fs.existsSync(stateFile), false);
    assert.deepEqual(await (await post({ ids: [first] })).json(), { ok: true, unread: 1 });
    assert.equal((await get()).unread, 1);
    assert.deepEqual((await get()).notices.map(n => n.dismissed), [true, false]);
    assert.deepEqual(await (await post({ all: true })).json(), { ok: true, unread: 0 });
    const cleared = await get();
    assert.equal(cleared.unread, 0);
    assert.deepEqual(cleared.notices.map(n => n.id), feed.notices.map(n => n.id));
    assert.ok(cleared.notices.every(n => n.dismissed === true));
    assert.equal(fs.statSync(stateFile).mode & 0o777, 0o600);

    const reloaded = JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e',
      "import { readDismissed } from './src/notices.mjs'; console.log(JSON.stringify(readDismissed()));"
    ], { encoding: 'utf8', cwd: new URL('..', import.meta.url), env: { ...process.env, AGENT2MIND_DATA: root } }));
    assert.deepEqual(Object.keys(reloaded).sort(), [first, second].sort());
    for (const stamp of Object.values(reloaded)) assert.equal(new Date(stamp).toISOString(), stamp);
  } finally {
    child.kill();
    await exit;
  }
});

test('a codebuddy limit or sign-in names the Tencent account (T33, renamed 2026-11-30)', async () => {
  const { noticeFor } = await import('../src/notices.mjs');
  assert.equal(noticeFor({ class: 'rate_limit', resetMinutes: 30 }, { agent: 'codebuddy' }).title, 'Codebuddy (Tencent) hit its plan limit - resets in 30 min');
  assert.equal(noticeFor({ class: 'auth' }, { agent: 'codebuddy' }).title, 'Codebuddy (Tencent) needs to sign in again');
  assert.equal(noticeFor({ class: 'auth' }, { agent: 'kimi' }).title, 'Kimi needs to sign in again');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-jev-state-'));
process.env.AGENT2MIND_STATE = stateDir;
test.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));
const { readCoordination } = await import('../src/coordination.mjs');
const { checkDecision } = await import('../src/jev.mjs');

test('an unreadable JEV key names the path, uid and read error', async () => {
  const prevKey = process.env.TYPESAFE_API_KEY;
  const prevFile = process.env.JEV_KEY_FILE;
  const prevLog = process.env.AGENT2MIND_COORDINATION_LOG;
  const prevShared = process.env.AGENT2MIND_SHARED_COORDINATION_LOG;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-jev-coord-'));
  process.env.AGENT2MIND_COORDINATION_LOG = path.join(dir, 'coordination.jsonl');
  process.env.AGENT2MIND_SHARED_COORDINATION_LOG = path.join(dir, 'shared.jsonl');
  delete process.env.TYPESAFE_API_KEY;
  process.env.JEV_KEY_FILE = path.join(os.tmpdir(), `a2m-missing-key-${process.pid}-${Date.now()}`);
  try {
    const res = await checkDecision({ task: 'smoke test', decision: 'no dispatch' });
    assert.equal(res.ok, false);
    assert.equal(res.error, 'no_api_key');
    assert.equal(res.keyPath, process.env.JEV_KEY_FILE);
    assert.equal(res.readError, 'ENOENT');
    assert.equal(typeof res.uid, 'number');
    assert.match(res.hint, /TYPESAFE_API_KEY/);
    assert.ok(res.coordination && res.coordination.correlationId, 'the check has a stable correlation id');
    const events = readCoordination({ file: process.env.AGENT2MIND_COORDINATION_LOG, shared: process.env.AGENT2MIND_SHARED_COORDINATION_LOG }).events;
    assert.equal(events.length, 2);
    assert.equal(events[0].type, 'jev.check.requested');
    assert.equal(events[1].type, 'jev.check.failed');
    assert.equal(events[0].correlationId, events[1].correlationId);
    assert.equal(events[0].handoffId, events[1].handoffId);
  } finally {
    if (prevKey === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = prevKey;
    if (prevFile === undefined) delete process.env.JEV_KEY_FILE;
    else process.env.JEV_KEY_FILE = prevFile;
    if (prevLog === undefined) delete process.env.AGENT2MIND_COORDINATION_LOG;
    else process.env.AGENT2MIND_COORDINATION_LOG = prevLog;
    if (prevShared === undefined) delete process.env.AGENT2MIND_SHARED_COORDINATION_LOG;
    else process.env.AGENT2MIND_SHARED_COORDINATION_LOG = prevShared;
  }
});

const key = 'jev-auth-key-for-test-only';
const input = {
  task: 'Review "café"', decision: 'Assign codex', candidates: ['codex'],
  evidence: { candidates: [{ worker: 'codex' }] },
  coordination: { taskId: 'JE2', agent: 'codex', correlationId: 'corr-je2' }
};
const result = { verdict: 'accept', level: 'best', probability: 0.9, confidence: 0.8, inScope: 0.9 };
const answers = { answers: { best: { probabilities: { best: 0.9 }, confidence: 0.8 }, safe: { noul: 0.9 } } };

function setup(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-jev-payload-'));
  const file = path.join(dir, 'jev-payloads.jsonl');
  const log = path.join(dir, 'coordination.jsonl');
  const shared = path.join(dir, 'shared.jsonl');
  const env = {
    AGENT2MIND_JEV_PAYLOADS: file, AGENT2MIND_COORDINATION_LOG: log,
    AGENT2MIND_SHARED_COORDINATION_LOG: shared, AGENT2MIND_COORDINATION: 'on', TYPESAFE_API_KEY: key
  };
  for (const [name, value] of Object.entries(env)) {
    const previous = process.env[name];
    process.env[name] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[name];
      else process.env[name] = previous;
    });
  }
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const fetch = t.mock.method(globalThis, 'fetch', async () => ({ ok: true, json: async () => answers }));
  return { dir, file, log, shared, fetch };
}

test('JEV sends and records the requested model and keeps jev-latest as the default', async (t) => {
  const { log, shared, fetch } = setup(t);
  for (const model of ['jev-1.14.0', undefined]) {
    const expected = model ?? 'jev-latest';
    const check = await checkDecision(input, { model, fetch });
    assert.equal(JSON.parse(fetch.mock.calls.at(-1).arguments[1].body).model, expected);
    assert.equal(check.model, expected);
  }
  const events = readCoordination({ file: log, shared }).events;
  for (const type of ['jev.check.requested', 'jev.check.completed']) {
    assert.deepEqual(events.filter((event) => event.type === type).map((event) => event.data.model),
      ['jev-1.14.0', 'jev-latest']);
  }
});

test('JEV returns a provider configuration failure without trying the hosted key', async (t) => {
  const { fetch } = setup(t);
  const error = 'provider_disabled';
  const detail = 'JEV provider "sumopod" is disabled';
  assert.deepEqual(await checkDecision(input, { error, detail }), { ok: false, error, detail });
  assert.equal(fetch.mock.callCount(), 0);
});

test('a completed JEV check saves the exact body in a private log and adds its hash and sizes to the event', async (t) => {
  const { file, log, shared, fetch } = setup(t);
  assert.equal((await checkDecision(input)).verdict, 'accept');
  const [, sent] = fetch.mock.calls[0].arguments;
  assert.equal(sent.headers.authorization, `Bearer ${key}`);
  assert.ok(!sent.body.includes(key));

  const raw = fs.readFileSync(file, 'utf8');
  const lines = raw.trimEnd().split('\n');
  assert.equal(lines.length, 1);
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  assert.ok(!raw.includes(key));
  const state = JSON.parse(sent.body).state;
  const sha256 = createHash('sha256').update(sent.body).digest('hex');
  const sizes = {
    task: 18, decision: 14, candidates: 9,
    evidence: Buffer.byteLength(JSON.stringify(state.evidence)), total: Buffer.byteLength(sent.body)
  };
  const saved = JSON.parse(lines[0]);
  assert.ok(Number.isFinite(Date.parse(saved.ts)));
  assert.deepEqual(saved, {
    ts: saved.ts, taskId: 'JE2', agent: 'codex', correlationId: 'corr-je2',
    sha256, sizes, payload: sent.body, result
  });
  const completed = readCoordination({ file: log, shared }).events.find((event) => event.type === 'jev.check.completed');
  assert.equal(completed.data.sha256, sha256);
  assert.deepEqual(completed.data.sizes, sizes);
  assert.ok(!fs.readFileSync(log, 'utf8').includes(key));
  assert.ok(!fs.readFileSync(shared, 'utf8').includes(key));
});

test('payload logging can be disabled without dropping completion metadata', async (t) => {
  const { file, log, shared } = setup(t);
  process.env.AGENT2MIND_JEV_PAYLOADS = 'off';
  assert.equal((await checkDecision(input)).verdict, 'accept');
  assert.ok(!fs.existsSync(file));
  const completed = readCoordination({ file: log, shared }).events.find((event) => event.type === 'jev.check.completed');
  assert.match(completed.data.sha256, /^[a-f0-9]{64}$/);
  assert.ok(completed.data.sizes.total > 0);
});

test('the payload log defaults to the directory of the coordination log', async (t) => {
  const { file } = setup(t);
  delete process.env.AGENT2MIND_JEV_PAYLOADS;
  assert.equal((await checkDecision(input)).verdict, 'accept');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).taskId, 'JE2');
  assert.ok(!fs.existsSync(path.join(stateDir, 'jev-payloads.jsonl')));
});

test('the payload log follows a per-check coordination file ahead of the default coordination log', async (t) => {
  const { dir, file, shared } = setup(t);
  delete process.env.AGENT2MIND_JEV_PAYLOADS;
  const local = path.join(dir, 'local');
  const coordination = { ...input.coordination, recordOptions: { file: path.join(local, 'events.jsonl'), shared } };
  assert.equal((await checkDecision({ ...input, coordination })).verdict, 'accept');
  assert.equal(JSON.parse(fs.readFileSync(path.join(local, 'jev-payloads.jsonl'), 'utf8')).taskId, 'JE2');
  assert.ok(!fs.existsSync(file));
});

test('disabling coordination also disables the default payload log', async (t) => {
  const { file } = setup(t);
  delete process.env.AGENT2MIND_JEV_PAYLOADS;
  process.env.AGENT2MIND_COORDINATION = 'off';
  assert.equal((await checkDecision(input)).verdict, 'accept');
  assert.ok(!fs.existsSync(file));
  assert.ok(!fs.existsSync(path.join(stateDir, 'jev-payloads.jsonl')));
});

test('an explicit payload path still works with coordination disabled', async (t) => {
  const { file, log } = setup(t);
  process.env.AGENT2MIND_COORDINATION = 'off';
  assert.equal((await checkDecision(input)).verdict, 'accept');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).taskId, 'JE2');
  assert.ok(!fs.existsSync(log));
});

test('a failed JEV reply that echoes authorization keeps the key out of diagnostics', async (t) => {
  const { file, log, shared, fetch } = setup(t);
  fetch.mock.mockImplementationOnce(async () => ({
    ok: false, status: 401, json: async () => ({ authorization: `Bearer ${key}` })
  }));
  const failure = await checkDecision(input);
  assert.equal(failure.error, 'api_error');
  assert.equal(failure.status, 401);
  assert.ok(!JSON.stringify(failure).includes(key));
  assert.ok(!fs.readFileSync(log, 'utf8').includes(key));
  assert.ok(!fs.readFileSync(shared, 'utf8').includes(key));
  assert.ok(!fs.existsSync(file));
});

test('a payload write error logs one line and preserves the completed check', async (t) => {
  const { file, log, shared } = setup(t);
  fs.mkdirSync(file);
  const stderr = t.mock.method(console, 'error', () => {});
  assert.equal((await checkDecision(input)).verdict, 'accept');
  assert.equal(stderr.mock.callCount(), 1);
  const message = stderr.mock.calls[0].arguments.join(' ');
  assert.match(message, /JEV payload/i);
  assert.ok(!message.includes(key));
  assert.ok(readCoordination({ file: log, shared }).events.some((event) => event.type === 'jev.check.completed'));
});

test('the 501st payload rotates the log to the newest 400 lines', async (t) => {
  const { file } = setup(t);
  const first500 = Array.from({ length: 500 }, (_, index) => JSON.stringify({ taskId: `old-${index}` }));
  fs.writeFileSync(file, first500.join('\n') + '\n', { mode: 0o644 });
  const previous = fs.statSync(file);
  await checkDecision(input);
  const kept = fs.readFileSync(file, 'utf8').trimEnd().split('\n');
  assert.equal(kept.length, 400);
  assert.deepEqual(kept.slice(0, -1), first500.slice(101));
  assert.equal(JSON.parse(kept.at(-1)).taskId, 'JE2');
  const rotated = fs.statSync(file);
  assert.equal(rotated.mode & 0o777, 0o600);
  assert.notEqual(rotated.ino, previous.ino, 'rotation replaces the file');
});

function runReplay(dir, args, env = {}) {
  const preload = Buffer.from(`
    import fs from 'node:fs';
    globalThis.fetch = async (url, options) => {
      fs.appendFileSync(process.env.JEV_TEST_CALLS, JSON.stringify(options.body) + '\\n');
      if (url !== 'https://api.typesafe.ai/v1/systemone' || options.method !== 'POST' ||
        options.headers.authorization !== 'Bearer ' + process.env.TYPESAFE_API_KEY) throw Error('wrong request');
      const number = JSON.parse(options.body).state.number;
      process.stdout.write('request ' + number + '\\n');
      return { ok: true, json: async () => number === 2
        ? { answers: { best: { probabilities: { risky: 0.7 }, confidence: 0.4 }, safe: { noul: 0.6 } } }
        : { answers: { best: { probabilities: { best: 0.95 }, confidence: 0.9 }, safe: { noul: 0.8 } } } };
    };
  `).toString('base64');
  return spawnSync(process.execPath, [
    '--import', `data:text/javascript;base64,${preload}`, fileURLToPath(new URL('../src/cli.mjs', import.meta.url)),
    'jev', 'replay', ...args
  ], {
    env: { ...process.env, AGENT2MIND_STATE: path.join(dir, 'state'), JEV_TEST_CALLS: path.join(dir, 'calls.jsonl'), ...env },
    encoding: 'utf8'
  });
}

function replayRow(number, taskId = 'JE2') {
  const payload = ` { "state":{ "number": ${number}, "note": "\\u00e9" } }\n`;
  return {
    ts: '2026-12-04T12:00:00Z', taskId, agent: 'codex', correlationId: 'corr-je2',
    sha256: createHash('sha256').update(payload).digest('hex'),
    sizes: { task: 0, decision: 0, candidates: 0, evidence: 0, total: Buffer.byteLength(payload) },
    payload, result
  };
}

test('CLI replay sends the selected stored bytes and prints drift as each request completes', (t) => {
  const { dir, file, log, shared } = setup(t);
  const rows = [replayRow(1), replayRow(2), replayRow(3), replayRow(4, 'other')];
  const original = rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
  fs.writeFileSync(file, original, { mode: 0o600 });
  const cmd = runReplay(dir, ['--task', 'JE2', '--limit', '2']);
  assert.ifError(cmd.error);
  assert.equal(cmd.status, 0, cmd.stderr);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'calls.jsonl'), 'utf8').trimEnd().split('\n').map(JSON.parse),
    [rows[2].payload, rows[1].payload]);
  const [firstRequest, firstRow, secondRequest, secondRow, summary] = cmd.stdout.trimEnd().split('\n');
  assert.equal(firstRequest, 'request 3');
  assert.match(firstRow, /JE2 codex \| old accept\/best\/0\.9\/0\.8\/0\.9 \| new accept\/best\/0\.95\/0\.9\/0\.8 \| Δconf \+0\.10 ΔinScope -0\.10/);
  assert.equal(secondRequest, 'request 2');
  assert.match(secondRow, /JE2 codex \| old accept\/best\/0\.9\/0\.8\/0\.9 \| new escalate\/risky\/0\.7\/0\.4\/0\.6 \| Δconf -0\.40 ΔinScope -0\.30/);
  assert.match(summary, /mean \|Δconf\| 0\.25.*verdict flips 1.*level flips 1/);
  assert.ok(!`${cmd.stdout}${cmd.stderr}`.includes(key));
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  assert.ok(!fs.existsSync(log));
  assert.ok(!fs.existsSync(shared));
});

test('CLI dry replay reads beside the coordination log, prints hashes and sizes only, and caps at 20', (t) => {
  const { dir, file, log, shared } = setup(t);
  const rows = Array.from({ length: 22 }, (_, index) => replayRow(index));
  const original = rows.map((row) => JSON.stringify(row)).join('\n') + '\n';
  fs.writeFileSync(file, original, { mode: 0o600 });
  const env = { AGENT2MIND_JEV_PAYLOADS: '', TYPESAFE_API_KEY: '', JEV_KEY_FILE: path.join(dir, 'missing-key') };
  const cmd = runReplay(dir, ['--dry', '--limit', '25'], env);
  assert.ifError(cmd.error);
  assert.equal(cmd.status, 0, cmd.stderr);
  const lines = cmd.stdout.trimEnd().split('\n');
  assert.equal(lines.length, 20);
  assert.match(lines[0], new RegExp(`sha256=${rows[21].sha256} sizes=`));
  assert.match(lines.at(-1), new RegExp(`sha256=${rows[2].sha256} sizes=`));
  assert.ok(!/JE2|codex|accept|note/.test(cmd.stdout));
  assert.equal(runReplay(dir, ['--dry'], env).stdout.trimEnd().split('\n').length, 5);
  const invalid = runReplay(dir, ['--limit', '0'], env);
  assert.equal(invalid.status, 2);
  assert.match(invalid.stderr, /--limit.*max 20/);
  assert.equal(fs.readFileSync(file, 'utf8'), original);
  for (const absent of [path.join(dir, 'calls.jsonl'), log, shared]) assert.ok(!fs.existsSync(absent));
});

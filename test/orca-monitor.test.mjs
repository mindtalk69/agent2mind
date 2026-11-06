import test from 'node:test';
import assert from 'node:assert/strict';
import { orcaExec, orcaSnapshot, orcaWorkerRead, rowsOf, normalizeTask, normalizeWorker, resolveOrcaBin } from '../src/orca-monitor.mjs';

const fake = (answers) => {
  const calls = [];
  const exec = async (bin, args) => {
    calls.push(args.join(' '));
    const key = args[0] === 'orchestration' ? args[1] : args[0];
    return answers[key] || { ok: false, json: null, error: 'no fixture for ' + key };
  };
  return { exec, calls };
};

test('the monitor refuses every mutating Orca verb', async () => {
  for (const verb of ['check', 'send', 'reply', 'worker-stop', 'worker-release', 'worker-start', 'task-update', 'reset', 'run-create']) {
    const r = await orcaExec('/bin/false', ['orchestration', verb]);
    assert.equal(r.ok, false);
    assert.match(r.error, /refusing/);
  }
});

test('an unreachable runtime is reported, not treated as an empty run', async () => {
  const { exec, calls } = fake({ status: { ok: true, json: { ok: true, result: { runtime: { state: 'not_running', reachable: false } } } } });
  const snap = await orcaSnapshot({ bin: 'orca-ide', exec });
  assert.equal(snap.available, false);
  assert.match(snap.reason, /not_running/);
  assert.deepEqual(calls, ['status']);
});

test('a reachable runtime lists runs, tasks, workers and gates for the newest run', async () => {
  const { exec, calls } = fake({
    status: { ok: true, json: { ok: true, result: { runtime: { reachable: true } } } },
    'run-list': { ok: true, json: { ok: true, result: { runs: [{ id: 'R2', objective: 'b' }, { id: 'R1', objective: 'a' }] } } },
    'task-list': { ok: true, json: { ok: true, result: { tasks: [{ id: 'T1', status: 'dispatched', spec: 'x', deps: [] }] } } },
    'worker-list': { ok: true, json: { ok: true, result: { rows: [{ dispatchId: 'D1', taskId: 'T1', agent: 'antigravity', projection: { liveness: 'live' }, observation: { agentWait: null } }] } } },
    'gate-list': { ok: true, json: { ok: true, result: [] } }
  });
  const snap = await orcaSnapshot({ bin: 'orca-ide', exec });
  assert.equal(snap.run.id, 'R2');
  assert.equal(snap.tasks[0].status, 'dispatched');
  assert.equal(snap.workers[0].agent, 'agy');
  assert.equal(snap.workers[0].agentWait, null);
  assert.ok(calls.every((c) => !/^orchestration (check|send|worker-stop)/.test(c)));
});

test('normalizers treat unknown shapes as absent and keep agentWait tri-state', () => {
  assert.deepEqual(rowsOf({ result: { anything: [1] } }), [1]);
  assert.equal(normalizeTask({}).id, '');
  assert.equal(normalizeWorker({ dispatchId: 'D' }).agentWait, undefined);
  assert.deepEqual(normalizeWorker({ dispatchId: 'D', observation: { agentWait: { evidence: 'hook' } } }).agentWait, { evidence: 'hook' });
});

test('worker-read validates the dispatch id and redacts output', async () => {
  assert.equal((await orcaWorkerRead('../x', '', { bin: 'orca-ide', exec: async () => ({}) })).ok, false);
  const { exec } = fake({ 'worker-read': { ok: true, json: { ok: true, result: { rows: [{ text: 'TOKEN=abcdefghijklmnopqrstu' }], nextCursor: 'c2' } } } });
  const out = await orcaWorkerRead('D1', '', { bin: 'orca-ide', exec });
  assert.equal(out.cursor, 'c2');
  assert.doesNotMatch(out.text, /abcdefghijklmnop/);
});

test('resolveOrcaBin prefers ORCA_CLI_COMMAND, then orca-ide', () => {
  assert.equal(resolveOrcaBin({ ORCA_CLI_COMMAND: '/x/orca' }, () => null), '/x/orca');
  assert.equal(resolveOrcaBin({}, (n) => (n === 'orca-ide' ? '/b/orca-ide' : '/b/orca')), '/b/orca-ide');
  assert.equal(resolveOrcaBin({}, () => null), null);
});

// Shapes captured from Orca 1.4.250 as the orca user (values replaced).
test('real Orca 1.4.250 shapes: legacy run, empty workers, refused task-list is reported', async () => {
  const refused = { ok: false, json: { ok: false, error: { code: 'no_active_sender_terminal', message: 'Could not determine the sender terminal…' } }, error: null };
  refused.error = 'no_active_sender_terminal';
  const { exec, calls } = fake({
    status: { ok: true, json: { id: 'local-status', ok: true, result: { target: { kind: 'local' }, runtime: { state: 'ready', reachable: true, connectionState: 'connected' } } } },
    'run-list': { ok: true, json: { ok: true, result: { runs: [{ id: 'run_legacy_local', objective: 'demo objective', legacy: true }] } } },
    'task-list': refused,
    'worker-list': { ok: true, json: { ok: true, result: { workers: [], scope: { source: 'all' } } } },
    'gate-list': { ok: true, json: { ok: true, result: { gates: [] } } }
  });
  const snap = await orcaSnapshot({ bin: 'orca-ide', exec });
  assert.equal(snap.available, true);
  assert.deepEqual(snap.run, { id: 'run_legacy_local', objective: 'demo objective', createdAt: null });
  assert.deepEqual(snap.workers, []);
  assert.deepEqual(snap.errors, ['task-list: no_active_sender_terminal']);
  assert.ok(calls.includes('orchestration task-list --run run_legacy_local --brief'));
  assert.ok(calls.every((c) => !/--from/.test(c)), 'the monitor never borrows another terminal handle');
});

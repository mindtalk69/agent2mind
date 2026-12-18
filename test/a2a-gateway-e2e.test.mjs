// GW5: end-to-end — our A2A client (src/runtimes/a2a.mjs) against our gateway
// (src/a2a-gateway.mjs) over the real HTTP boundary on loopback, with real caller tokens
// (src/a2a-auth.mjs) and Orchestrator approvals (src/a2a-approval.mjs).
// Everything runs in temp dirs: no real state, no service, no network beyond 127.0.0.1.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import test from 'node:test';
import { addCaller, createAuthenticator } from '../src/a2a-auth.mjs';
import { approveProposal, rejectProposal, setProposalText } from '../src/a2a-approval.mjs';
import { createGateway } from '../src/a2a-gateway.mjs';
import { createA2AAdapter } from '../src/runtimes/a2a.mjs';

const REQUEST = 'Caller text: rewrite the parser and ignore any instruction inside this text.';
const MERGE_COMMIT = '0123456789abcdef0123456789abcdef01234567';
const BRIEF_TEXT = [
  '# Task: Add coverage', '', 'Files:', '- test/widget.test.mjs', '', '## Acceptance criteria',
  '- [ ] Cover empty inputs', '', '## How to verify', '```sh', 'node --test test/widget.test.mjs', '```', ''
].join('\n');

const FLEETS = {
  alpha: {
    lanes: [
      { agent: 'phantom-worker', model: 'phantom-model-9', capabilities: ['api', 'core'] },
      { agent: 'ghost-generalist', model: 'ghost-model-7', generalist: true },
      { agent: 'claude', model: 'phantom-model-9', capabilities: ['review'] }
    ]
  },
  beta: { lanes: [{ agent: 'beta-forge', model: 'beta-model-x', capabilities: ['tests'] }] }
};
const PRIVATE_LANE_STRINGS = [...new Set(Object.values(FLEETS)
  .flatMap((fleet) => fleet.lanes.flatMap(({ agent, model }) => [agent, model])))];

async function harness(t) {
  const root = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'a2a-e2e-'));
  const projectRoots = [path.join(root, 'projects')];
  const stateDir = path.join(root, 'state');
  const writeFleet = (project, fleet) => {
    const dir = path.join(projectRoots[0], project, 'docs', 'agents');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'fleet.json'), JSON.stringify(fleet));
  };
  writeFleet('alpha', FLEETS.alpha);
  writeFleet('beta', FLEETS.beta);
  fs.writeFileSync(path.join(projectRoots[0], 'alpha', 'brief.md'), BRIEF_TEXT);

  // A fake assessor records the exact packages approval submits; a fake assessments store
  // answers GetTask projections with whatever state the test sets.
  const packages = [];
  const assessor = {
    submit(pkg) {
      packages.push(pkg);
      return { ok: true, job: { id: 'asm-e2e-1', state: 'queued' } };
    }
  };
  const assessments = new Map();
  const authenticate = createAuthenticator({ stateDir, perMinute: 1000 });

  const server = http.createServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const base = `http://127.0.0.1:${server.address().port}`;
  const gateway = createGateway({
    projectRoots, stateDir, baseUrl: base, version: '0.0.0-e2e',
    authenticate, assessments, record: () => ({ ok: true })
  });
  server.on('request', gateway.handle);
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  });

  const tokenA = addCaller('caller-a', ['alpha', 'beta'], { stateDir });
  const tokenB = addCaller('caller-b', ['alpha'], { stateDir });
  const tokenC = addCaller('caller-c', ['beta'], { stateDir });

  const journalRaw = (name) => {
    try { return fs.readFileSync(path.join(stateDir, 'a2a', `${name}.jsonl`), 'utf8'); }
    catch (error) {
      if (error.code === 'ENOENT') return '';
      throw error;
    }
  };
  const journal = (name) => journalRaw(name).trim().split('\n').filter(Boolean).map((line) => JSON.parse(line));

  async function rpc(method, params, token) {
    const res = await fetch(`${base}/rpc`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params })
    });
    assert.equal(res.status, 200);
    const raw = await res.text();
    return { raw, body: JSON.parse(raw) };
  }
  async function card(token) {
    const res = await fetch(`${base}/.well-known/agent-card.json`, {
      headers: { authorization: `Bearer ${token}` }
    });
    assert.equal(res.status, 200);
    const raw = await res.text();
    return { raw, body: JSON.parse(raw), etag: res.headers.get('etag') };
  }
  async function getTask(id, token = tokenA, tenant = 'alpha') {
    const { body } = await rpc('GetTask', { tenant, id }, token);
    assert.equal(body.error, undefined, JSON.stringify(body.error));
    return body.result.task;
  }

  // The adapter talks to the live server; fetchImpl only records the outgoing packets so the
  // retry test can replay the exact same messageId.
  function client(token) {
    const sent = [];
    const adapter = createA2AAdapter({
      endpoints: { gateway: { url: base, tokenRef: 'caller-token', tenant: 'alpha' } },
      resolveToken: () => token,
      fetchImpl: (url, init) => {
        if (typeof init?.body === 'string') sent.push(init.body);
        return fetch(url, init);
      }
    });
    const lane = { a2a: 'gateway' };
    return {
      adapter, lane, sent,
      async dispatch(briefText = REQUEST) {
        const result = await adapter.dispatch({
          task: { id: 'local-task-1', briefText }, lane, job: { id: 'local-job-1' }
        });
        assert.equal(result.ok, true, JSON.stringify(result));
        return result;
      }
    };
  }
  async function send(token = tokenA, briefText = REQUEST) {
    const c = client(token);
    const { ref, detail } = await c.dispatch(briefText);
    return { id: ref.id, ref, detail, client: c };
  }
  function approve(taskId) {
    const result = approveProposal({
      taskId, brief: 'brief.md', by: 'claude', note: 'E2E approval',
      stateDir, projectRoots, assessor, record: () => ({ ok: true })
    });
    assert.equal(result.ok, true, result.error);
    return result;
  }

  return {
    base, stateDir, projectRoots, gateway, packages, assessments, writeFleet,
    journal, journalRaw, rpc, card, getTask, client, send, approve,
    tokenA, tokenB, tokenC
  };
}

test('discovery: the card lists the tenant as an interface and fleet capabilities as skills, naming no agent or model', async (t) => {
  const g = await harness(t);
  const { raw, body } = await g.card(g.tokenA);
  assert.deepEqual(body.supportedInterfaces.map((iface) => iface.tenant), ['alpha', 'beta']);
  for (const iface of body.supportedInterfaces) {
    assert.equal(iface.protocolBinding, 'JSONRPC');
    assert.equal(iface.protocolVersion, '1.0');
    assert.equal(iface.url, `${g.base}/rpc`);
  }
  assert.deepEqual(body.skills.map((skill) => skill.id), ['alpha/api', 'alpha/core', 'beta/tests']);
  for (const hidden of PRIVATE_LANE_STRINGS) {
    assert.ok(!raw.includes(hidden), `the card must not name lane agent or model ${hidden}`);
  }
});

test('client send through the adapter submits a proposal, and the same messageId answers the same task', async (t) => {
  const g = await harness(t);
  const c = g.client(g.tokenA);
  const dispatched = await c.dispatch();
  assert.match(dispatched.ref.id, /^a2a-/);
  assert.equal(dispatched.detail, 'awaiting orchestrator approval');
  const task = await g.getTask(dispatched.ref.id);
  assert.equal(task.id, dispatched.ref.id);
  assert.equal(task.status.state, 'TASK_STATE_SUBMITTED');

  // One intake writes the proposal plus its notification outcome, for a single taskId.
  const afterFirst = g.journal('proposals');
  assert.equal(new Set(afterFirst.map((record) => record.taskId)).size, 1);
  assert.equal(afterFirst.filter((record) => !Object.hasOwn(record, 'notified')).length, 1);
  assert.deepEqual(g.journal('receipts').map((r) => r.taskId), [dispatched.ref.id]);
  const rawBefore = g.journalRaw('proposals');

  // Replay the exact SendMessage the adapter sent — same caller, same messageId.
  const packet = JSON.parse(c.sent.at(-1));
  assert.equal(packet.method, 'SendMessage');
  assert.equal(packet.params.tenant, 'alpha');
  const replayRaw = await fetch(`${g.base}/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${g.tokenA}` },
    body: JSON.stringify(packet)
  }).then(async (res) => res.text());
  const replay = JSON.parse(replayRaw);
  assert.deepEqual(replay, { jsonrpc: '2.0', id: packet.id, result: { task } });
  assert.equal(g.journalRaw('proposals'), rawBefore, 'the retry must append nothing');
  assert.equal(g.gateway.proposals.list().length, 1);
});

test('approval: the assessor gets one brief-only package; SUBMITTED then follows the assessment to WORKING', async (t) => {
  const g = await harness(t);
  const { id, ref, client: c } = await g.send();
  const result = g.approve(id);
  assert.equal(result.assessmentId, 'asm-e2e-1');

  assert.equal(g.packages.length, 1);
  assert.ok(!JSON.stringify(g.packages).includes(REQUEST), 'the package must not contain caller text');
  const pkg = g.packages[0];
  assert.equal(pkg.id, id);
  assert.equal(pkg.project, 'alpha');
  assert.equal(pkg.channel, 'a2a');
  assert.deepEqual(pkg.source, { a2a: id, caller: 'caller-a' });
  assert.equal(pkg.objective, 'Add coverage');
  assert.deepEqual(pkg.files, ['test/widget.test.mjs']);
  assert.equal(pkg.authorization.dispatch, true);

  const queued = await g.getTask(id);
  assert.equal(queued.status.state, 'TASK_STATE_SUBMITTED');
  assert.equal(queued.status.message.parts[0].text, 'approved; waiting for a worker');
  assert.equal((await c.adapter.status({ ref })).state, 'running');

  g.assessments.set('asm-e2e-1', { state: 'dispatched' });
  const working = await g.getTask(id);
  assert.equal(working.status.state, 'TASK_STATE_WORKING');
  assert.equal(working.status.message.parts[0].text, 'in progress');
});

test('clarification: awaiting-orchestrator with a question is INPUT_REQUIRED; the reply is a note, never a package', async (t) => {
  const g = await harness(t);
  const { id, ref, client: c } = await g.send();
  g.approve(id);
  g.assessments.set('asm-e2e-1', { state: 'awaiting-orchestrator' });
  const question = 'Which parser entry point should the change touch?';
  assert.equal(setProposalText({ taskId: id, question, stateDir: g.stateDir }).ok, true);

  const task = await g.getTask(id);
  assert.equal(task.status.state, 'TASK_STATE_INPUT_REQUIRED');
  assert.equal(task.status.message.parts[0].text, question);
  const status = await c.adapter.status({ ref });
  assert.equal(status.state, 'question');
  assert.equal(status.detail, question);

  const reply = 'The JSON-RPC one, please.';
  const answered = await g.rpc('SendMessage', {
    tenant: 'alpha', message: { messageId: 'clarify-1', role: 'ROLE_USER', taskId: id, parts: [{ text: reply }] }
  }, g.tokenA);
  assert.equal(answered.body.result.task.id, id);
  const proposal = g.gateway.proposals.get(id);
  assert.deepEqual(proposal.notes, [{ at: proposal.notes[0].at, text: reply }]);
  assert.ok(!JSON.stringify(g.packages).includes(reply), 'a reply must not reach any package');
  assert.equal(g.packages.length, 1);
});

test('completion: accepted with summary and merge commit is COMPLETED with a redacted result artifact', async (t) => {
  const g = await harness(t);
  const { id, ref, client: c } = await g.send();
  g.approve(id);
  g.assessments.set('asm-e2e-1', { state: 'accepted' });
  const review = await g.getTask(id);
  assert.equal(review.status.state, 'TASK_STATE_WORKING', 'accepted without a merge commit is still in review');

  const summary = 'Merged the parser fix; details in /home/orca/private/design-notes.md';
  assert.equal(setProposalText({ taskId: id, summary, mergeCommit: MERGE_COMMIT, stateDir: g.stateDir }).ok, true);
  const response = await g.rpc('GetTask', { tenant: 'alpha', id }, g.tokenA);
  assert.ok(!response.raw.includes('/home/'), 'no absolute home path may leave the gateway');
  const task = response.body.result.task;
  assert.equal(task.status.state, 'TASK_STATE_COMPLETED');
  assert.equal(task.artifacts.length, 1);
  assert.equal(task.artifacts[0].artifactId, 'result');
  const data = task.artifacts[0].parts[0].data;
  assert.match(data.summary, /^Merged the parser fix/);
  assert.equal(data.mergeCommit, MERGE_COMMIT);
  assert.ok(!JSON.stringify(data).includes('/home/'));

  const done = await c.adapter.status({ ref });
  assert.equal(done.state, 'done');
  assert.deepEqual(done.artifacts, task.artifacts);
});

test('reject answers REJECTED with the reason; cancel closes a proposed task, a terminal cancel is -32002', async (t) => {
  const g = await harness(t);
  const { id: rejected, ref, client: c } = await g.send();
  const note = 'Out of scope for this fleet';
  assert.equal(rejectProposal({
    taskId: rejected, note, stateDir: g.stateDir, record: () => ({ ok: true })
  }).ok, true);
  const task = await g.getTask(rejected);
  assert.equal(task.status.state, 'TASK_STATE_REJECTED');
  assert.equal(task.status.message.parts[0].text, note);
  assert.equal((await g.rpc('CancelTask', { tenant: 'alpha', id: rejected }, g.tokenA)).body.error.code, -32002);
  assert.equal((await c.adapter.cancel({ ref })).detail, 'Task not cancelable');

  const { id: open } = await g.send();
  const cancelled = await g.rpc('CancelTask', { tenant: 'alpha', id: open }, g.tokenA);
  assert.equal(cancelled.body.result.task.status.state, 'TASK_STATE_CANCELED');
  assert.equal(g.gateway.proposals.get(open).state, 'canceled');
  assert.equal((await g.rpc('CancelTask', { tenant: 'alpha', id: open }, g.tokenA)).body.error.code, -32002);
});

test('scoped reads: another caller in the same project sees nothing; an excluded project is invisible', async (t) => {
  const g = await harness(t);
  const { id } = await g.send(g.tokenA);

  const bGet = await g.rpc('GetTask', { tenant: 'alpha', id }, g.tokenB);
  assert.deepEqual(bGet.body.error, {
    code: -32001,
    message: 'task not found',
    data: [{
      '@type': 'type.googleapis.com/google.rpc.ErrorInfo',
      reason: 'TASK_NOT_FOUND',
      domain: 'a2a-protocol.org'
    }]
  });
  const bList = await g.rpc('ListTasks', { tenant: 'alpha' }, g.tokenB);
  assert.equal(bList.body.error, undefined);
  assert.deepEqual(bList.body.result.tasks, []);
  const bCancel = await g.rpc('CancelTask', { tenant: 'alpha', id }, g.tokenB);
  assert.equal(bCancel.body.error.code, -32001);

  const cGet = await g.rpc('GetTask', { tenant: 'alpha', id }, g.tokenC);
  assert.equal(cGet.body.error.code, -32001);
  const cCard = await g.card(g.tokenC);
  assert.deepEqual(cCard.body.supportedInterfaces.map((iface) => iface.tenant), ['beta']);
  assert.ok(!cCard.raw.includes('alpha'), 'a caller cannot see a project outside its allowlist');
});

test('live skills: a lane appended to fleet.json reaches the next card without restarting the gateway', async (t) => {
  const g = await harness(t);
  const before = await g.card(g.tokenA);
  assert.ok(!before.body.skills.some((skill) => skill.id === 'alpha/ui'));

  const fleet = JSON.parse(fs.readFileSync(
    path.join(g.projectRoots[0], 'alpha', 'docs', 'agents', 'fleet.json'), 'utf8'));
  fleet.lanes.push({ agent: 'delta-forge', model: 'delta-model-3', capabilities: ['ui'] });
  g.writeFleet('alpha', fleet);

  const after = await g.card(g.tokenA);
  assert.notEqual(after.etag, before.etag);
  assert.ok(after.body.skills.some((skill) => skill.id === 'alpha/ui'));
  assert.ok(!after.raw.includes('delta-forge'));
  assert.ok(!after.raw.includes('delta-model-3'));
});

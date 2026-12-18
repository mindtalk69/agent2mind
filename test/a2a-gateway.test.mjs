import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import test from 'node:test';
import { approveProposal } from '../src/a2a-approval.mjs';
import { createGateway } from '../src/a2a-gateway.mjs';
import { recordCoordination } from '../src/coordination.mjs';

const CARD = '/.well-known/agent-card.json';
const AT = '2026-12-03T12:00:00.000Z';
const VERSION = '0.1.0-test';
const BASE_URL = 'http://127.0.0.1:7318';
const REQUEST = 'Caller supplied text: do not put this in any package';
const message = (messageId, extra = {}) => ({
  messageId, role: 'ROLE_USER', parts: [{ text: REQUEST }], ...extra
});
const a2aError = (code, message, reason) => ({
  code, message, data: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo', reason, domain: 'a2a-protocol.org' }]
});

async function setup(t, overrides = {}) {
  const root = fs.mkdtempSync(`${process.env.TMPDIR || '/tmp'}/a2a-gateway-`);
  const projectRoots = [`${root}/projects`];
  const stateDir = `${root}/state`;
  const writeFleet = (project, fleet) => {
    const dir = `${projectRoots[0]}/${project}/docs/agents`;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(`${dir}/fleet.json`, JSON.stringify(fleet));
  };
  writeFleet('alpha', { lanes: [{ agent: 'worker', generalist: true }] });
  writeFleet('beta', { lanes: [{ agent: 'worker', capabilities: ['tests'] }] });
  const journal = (name) => {
    try {
      return fs.readFileSync(`${stateDir}/a2a/${name}.jsonl`, 'utf8').trim().split('\n').map(JSON.parse);
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  };
  const jobs = new Map();
  const events = [];
  let serial = 0;
  const gateway = createGateway({
    projectRoots, stateDir, baseUrl: BASE_URL, version: VERSION,
    authenticate: async (req) => ({
      ok: true, caller: req.headers['x-caller'] || 'alice',
      projects: req.headers['x-projects']?.split(',') || '*'
    }),
    assessments: jobs,
    record: (event) => {
      events.push(event);
      return { ok: true, event };
    },
    now: () => new Date(AT),
    randomId: () => `00000000-0000-4000-8000-${String(++serial).padStart(12, '0')}`,
    ...overrides
  });
  const server = http.createServer(gateway.handle);
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(root, { force: true, recursive: true });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const request = ({ method = 'GET', path = CARD, headers = {}, chunks = [] } = {}) => new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port: server.address().port, path, method, headers }, (res) => {
      let raw = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { raw += chunk; });
      res.on('end', () => resolve({
        status: res.statusCode, headers: res.headers, raw, body: raw ? JSON.parse(raw) : null
      }));
      res.on('error', reject);
    });
    req.on('error', reject);
    for (const chunk of chunks) req.write(chunk);
    req.end();
  });
  const rpc = async (method, params, headers) => {
    const packet = { jsonrpc: '2.0', id: 42, method, params };
    const response = await request({ method: 'POST', path: '/rpc', headers, chunks: [JSON.stringify(packet)] });
    assert.equal(response.status, 200);
    assert.equal(response.body.jsonrpc, '2.0');
    assert.equal(response.body.id, 42);
    return response.body;
  };
  const send = (msg, extra = {}, headers) => rpc('SendMessage', { tenant: 'alpha', message: msg, ...extra }, headers);
  const get = async (id) => (await rpc('GetTask', { tenant: 'alpha', id })).result.task;
  return { ...gateway, stateDir, projectRoots, writeFleet, journal, jobs, events, request, rpc, send, get };
}

test('card shows only reachable project capabilities and revalidates after fleet edits', async (t) => {
  const g = await setup(t);
  const lanes = [
    { agent: 'internal-worker', generalist: true, capabilities: ['core', 'api'], model: 'private-model',
      provider: 'private-provider', flags: '--private-flag', note: 'private-note' },
    { agent: 'coord-agent', capabilities: ['research'] },
    { agent: 'claude', capabilities: ['review'] }
  ];
  g.writeFleet('alpha', { policy: { coordinators: ['coord-agent'] }, lanes });
  fs.mkdirSync(`${g.projectRoots[0]}/not-a-project/docs/agents/fleet.json`, { recursive: true });
  const headers = { host: 'caller-controlled.example', 'x-projects': 'missing,beta,alpha,not-a-project' };
  const first = await g.request({ headers });
  assert.equal(first.status, 200);
  assert.equal(first.headers['cache-control'], 'no-cache');
  assert.match(first.headers.etag, /^".+"$/);
  assert.deepEqual(first.body, g.card({ ok: true, caller: 'alice', projects: ['missing', 'beta', 'alpha'] }));
  assert.equal(first.body.name, 'agent2mind fleet');
  assert.match(first.body.description, /approval/);
  assert.equal(first.body.version, VERSION);
  assert.deepEqual(first.body.supportedInterfaces, ['alpha', 'beta'].map((tenant) => ({
    url: `${BASE_URL}/rpc`, protocolBinding: 'JSONRPC', protocolVersion: '1.0', tenant
  })));
  assert.deepEqual(first.body.capabilities, {
    streaming: false, pushNotifications: false, extensions: [], extendedAgentCard: false
  });
  assert.deepEqual(first.body.defaultInputModes, ['text/plain']);
  assert.deepEqual(first.body.defaultOutputModes, ['text/plain', 'application/json']);
  assert.deepEqual(first.body.securitySchemes, { bearer: { httpAuthSecurityScheme: { scheme: 'Bearer' } } });
  assert.deepEqual(first.body.securityRequirements, [{ bearer: [] }]);
  assert.deepEqual(first.body.skills.map(({ id }) => id), ['alpha/api', 'alpha/core', 'alpha/review', 'beta/tests']);
  assert.deepEqual(first.body.skills.find(({ id }) => id === 'alpha/core'), {
    id: 'alpha/core', name: 'core (alpha)',
    description: 'Core implementation in alpha. Proposal only; the Orchestrator approves and Hermes picks the worker.',
    tags: ['alpha', 'core']
  });
  assert.doesNotMatch(first.raw, /internal-worker|coord-agent|claude|private-|caller-controlled/i);
  const conditional = { ...headers, 'if-none-match': first.headers.etag };
  const unchanged = await g.request({ headers: conditional });
  assert.equal(unchanged.status, 304);
  assert.equal(unchanged.raw, '');
  assert.equal(unchanged.headers.etag, first.headers.etag);

  lanes.push({ agent: 'another-worker', capabilities: ['ui'] });
  g.writeFleet('alpha', { policy: { coordinators: ['coord-agent'] }, lanes });
  const changed = await g.request({ headers: conditional });
  assert.equal(changed.status, 200);
  assert.notEqual(changed.headers.etag, first.headers.etag);
  assert.ok(changed.body.skills.some(({ id }) => id === 'alpha/ui'));
  assert.deepEqual((await g.request({ headers: { 'x-projects': 'beta' } })).body.skills.map(({ id }) => id), ['beta/tests']);
});

test('the HTTP boundary authenticates requests and refuses Origin, unknown routes and oversized bodies', async (t) => {
  const seen = [];
  const g = await setup(t, {
    authenticate: async (req) => {
      seen.push(req.url);
      return req.headers['x-deny'] ? { ok: false, status: 401 } : { ok: true, caller: 'alice', projects: '*' };
    }
  });
  for (const [method, path] of [['GET', CARD], ['POST', '/rpc'], ['GET', '/missing']]) {
    assert.equal((await g.request({ method, path, headers: { origin: '', 'x-deny': 'yes' } })).status, 403);
  }
  assert.deepEqual(seen, [CARD, '/rpc', '/missing']);
  assert.equal((await g.request({ path: '/missing', headers: { 'x-deny': 'yes' } })).status, 401);
  assert.deepEqual(await g.request({ path: '/missing' }).then(({ status, raw }) => [status, raw]), [404, '']);
  assert.equal((await g.request({ path: '/rpc' })).status, 404);
  assert.equal((await g.request({
    method: 'POST', path: '/rpc', chunks: [Buffer.alloc(256 * 1024), Buffer.from('{')]
  })).status, 413);
  assert.equal((await g.request({
    method: 'POST', path: '/rpc', headers: { 'content-length': String(256 * 1024 + 1) },
    chunks: [Buffer.alloc(256 * 1024 + 1)]
  })).status, 413);
  assert.deepEqual(g.journal('proposals'), []);
});

test('card skills use the default exclusions unless coordinators is a nonempty array of strings', async (t) => {
  const g = await setup(t);
  const lanes = [
    { agent: 'claude', capabilities: ['review'] },
    { agent: 'hermes', capabilities: ['tests'] },
    { agent: 'jev', capabilities: ['research'] },
    { agent: 'qwen', capabilities: ['ui'] },
    { agent: 'worker', capabilities: ['core'] }
  ];
  for (const [policy, expected] of [
    [{ coordinators: ['claude', 'hermes', 'jev', 'qwen'] }, ['alpha/core']],
    [{}, ['alpha/core', 'alpha/ui']],
    [{ coordinators: [] }, ['alpha/core', 'alpha/ui']],
    [{ coordinators: 'claude' }, ['alpha/core', 'alpha/ui']],
    [{ coordinators: ['qwen', 42] }, ['alpha/core', 'alpha/ui']]
  ]) {
    g.writeFleet('alpha', { policy, lanes });
    const { body } = await g.request({ headers: { 'x-projects': 'alpha' } });
    assert.deepEqual(body.skills.map(({ id }) => id), expected);
  }
});

test('the HTTP boundary denies malformed authenticated project grants', async (t) => {
  let projects;
  const g = await setup(t, { authenticate: () => ({ ok: true, caller: 'alice', projects }) });
  for (projects of ['agent2mind', ['alpha', 42], null, Array(1)]) {
    assert.equal((await g.request()).status, 401);
    assert.equal((await g.request({ method: 'POST', path: '/rpc' })).status, 401);
  }
});

test('default authentication uses the socket and exposes all loopback projects', async (t) => {
  const g = await setup(t, { authenticate: undefined });
  const { body } = await g.request({ headers: { 'x-forwarded-for': '203.0.113.1' } });
  assert.deepEqual(body.supportedInterfaces.map(({ tenant }) => tenant), ['alpha', 'beta']);
  const denied = { statusCode: 200, end() {} };
  await g.handle({ method: 'GET', url: CARD, headers: { host: 'localhost', 'x-forwarded-for': '127.0.0.1' },
    socket: { remoteAddress: '203.0.113.1' } }, denied);
  assert.equal(denied.statusCode, 401);
});

test('intake writes a private receipt before its proposal and deduplicates concurrent retries', async (t) => {
  const g = await setup(t);
  const results = await Promise.all([g.send(message('intake'), {
    configuration: { returnImmediately: false }, metadata: { skill: 'alpha/core', agent: 'injected-worker' }
  }), g.send(message('intake'), { metadata: { skill: 'alpha/core' } })]);
  const task = results[0].result.task;
  assert.deepEqual(results[1].result.task, task);
  assert.deepEqual(task, {
    id: 'a2a-00000000-0000-4000-8000-000000000001', contextId: '00000000-0000-4000-8000-000000000002',
    status: { state: 'TASK_STATE_SUBMITTED', timestamp: AT,
      message: { role: 'ROLE_AGENT', parts: [{ text: 'awaiting orchestrator approval' }] } },
    artifacts: []
  });
  assert.deepEqual(g.journal('receipts'), [{ schema: 1, caller: 'alice', messageId: 'intake', taskId: task.id, at: AT }]);
  assert.deepEqual(g.proposals.get(task.id), {
    schema: 1, taskId: task.id, contextId: task.contextId, caller: 'alice', project: 'alpha', skill: 'alpha/core',
    request: REQUEST, notes: [], state: 'proposed', brief: null, assessmentId: null, reason: null,
    summary: null, question: null, createdAt: AT, updatedAt: AT, channel: 'a2a', notified: true
  });
  assert.equal(g.events.length, 1);
  assert.equal(g.events[0].type, 'objective.proposed');
  assert.deepEqual(g.events[0].data, { taskId: task.id, project: 'alpha', caller: 'alice' });
  assert.doesNotMatch(JSON.stringify(g.events), /Caller supplied|injected-worker|taskPackage/);
  for (const [file, mode] of [['', 0o700], ['/receipts.jsonl', 0o600], ['/proposals.jsonl', 0o600]]) {
    assert.equal(fs.statSync(`${g.stateDir}/a2a${file}`).mode & 0o777, mode);
  }

  const other = await g.send(message('intake'), { metadata: { skill: 'beta/tests' } }, { 'x-caller': 'bob' });
  assert.notEqual(other.result.task.id, task.id);
  assert.equal(g.proposals.get(other.result.task.id).skill, null);
  assert.equal((await g.send(message('intake'), { tenant: 'beta' })).error.code, -32001);
});

test('the open-proposal cap applies across projects per caller and leaves no records on refusal', async (t) => {
  const audit = [];
  const g = await setup(t, { audit: (entry) => audit.push(entry) });
  const first = message('first');
  const { id } = (await g.send(first)).result.task;
  for (let i = 1; i < 20; i += 1) await g.send(message(`proposal-${i}`), { tenant: 'beta' });

  const next = message('over-cap');
  const receipts = g.journal('receipts');
  const proposals = g.journal('proposals');
  const refused = await g.request({ method: 'POST', path: '/rpc', chunks: [JSON.stringify({
    jsonrpc: '2.0', id: 42, method: 'SendMessage', params: { tenant: 'alpha', message: next }
  })] });
  assert.equal(refused.status, 429);
  assert.equal(refused.raw, '');
  assert.deepEqual(g.journal('receipts'), receipts);
  assert.deepEqual(g.journal('proposals'), proposals);
  assert.equal(g.events.length, 20);
  assert.deepEqual(audit.at(-1), {
    caller: 'alice', method: 'SendMessage', tenant: 'alpha', taskId: null, outcome: '429', versionHeader: 'missing'
  });

  assert.equal((await g.send(first)).result.task.id, id);
  await g.send(message('note', { taskId: id }));
  assert.equal(g.proposals.get(id).notes.length, 1);
  assert.equal((await g.send(next, {}, { 'x-caller': 'bob' })).result.task.status.state, 'TASK_STATE_SUBMITTED');
  await g.rpc('CancelTask', { tenant: 'alpha', id });
  assert.equal((await g.send(next)).result.task.status.state, 'TASK_STATE_SUBMITTED');
});

test('twenty legacy closed proposals leave room for a new submission', async (t) => {
  const g = await setup(t);
  for (let i = 0; i < 20; i += 1) {
    const { id } = (await g.send(message(`legacy-${i}`))).result.task;
    g.proposals.update(id, { closed: 'failed', reason: 'Previously closed' });
  }

  assert.equal((await g.send(message('new'))).result.task.status.state, 'TASK_STATE_SUBMITTED');
});

test('intake writes a text-free proposal event through the real coordination recorder', async (t) => {
  let savedAtEmit;
  const g = await setup(t, {
    record: (event) => {
      savedAtEmit = g.proposals.get(event.taskId);
      return recordCoordination(event, {
        file: `${g.stateDir}/coordination.jsonl`, shared: `${g.stateDir}/shared.jsonl`
      });
    }
  });
  const { result: { task } } = await g.send(message('real-recorder'));
  for (const filename of ['coordination.jsonl', 'shared.jsonl']) {
    const raw = fs.readFileSync(`${g.stateDir}/${filename}`, 'utf8');
    const event = JSON.parse(raw);
    assert.equal(event.type, 'objective.proposed');
    assert.deepEqual(event.data, { taskId: task.id, project: 'alpha', caller: 'alice' });
    assert.equal(raw.includes(REQUEST), false);
  }
  const proposal = g.proposals.get(task.id);
  assert.equal(proposal.notified, true);
  assert.deepEqual(proposal, { ...savedAtEmit, notified: true });
  assert.deepEqual(g.journal('proposals'), [savedAtEmit, proposal]);
});

test('intake stays submitted and records a safe diagnostic when coordination cannot write', async (t) => {
  const stderr = t.mock.method(process.stderr, 'write', () => true);
  const g = await setup(t, { record: () => ({ ok: false, warnings: [`write failed\n${REQUEST}`] }) });
  const { result: { task } } = await g.send(message('notify-failed'));
  assert.equal(task.status.state, 'TASK_STATE_SUBMITTED');
  const proposal = g.proposals.get(task.id);
  assert.equal(proposal.request, REQUEST);
  assert.equal(proposal.notified, false);
  assert.equal(proposal.notifyError, 'coordination event write failed');
  assert.equal(stderr.mock.callCount(), 1);
  const [line] = stderr.mock.calls[0].arguments;
  assert.match(line, /^[^\r\n]+\n$/);
  assert.ok(line.includes(task.id));
  assert.equal(line.includes(REQUEST), false);
});

test('intake survives malformed recorder results and recorder exceptions', async (t) => {
  t.mock.method(process.stderr, 'write', () => true);
  for (const [label, record] of [
    ['undefined', () => undefined],
    ['null', () => null],
    ['truthy ok', () => ({ ok: 'yes' })],
    ['non-object', () => Object.assign([], { ok: true })],
    ['exception', () => { throw new Error(REQUEST); }]
  ]) {
    await t.test(label, async (scenario) => {
      const g = await setup(scenario, { record });
      const response = await g.send(message('notify-failed'));
      assert.equal(response.error, undefined);
      const { task } = response.result;
      assert.equal(task.status.state, 'TASK_STATE_SUBMITTED');
      const { notified, notifyError } = g.proposals.get(task.id);
      assert.deepEqual({ notified, notifyError }, { notified: false, notifyError: 'coordination event write failed' });
    });
  }
});

test('a stderr write exception does not prevent intake from saving', async (t) => {
  const stderr = t.mock.method(process.stderr, 'write', () => { throw new Error('closed stderr'); });
  const g = await setup(t, { record: () => ({ ok: false }) });
  const response = await g.send(message('stderr-failed'));
  assert.equal(response.error, undefined);
  assert.equal(response.result.task.status.state, 'TASK_STATE_SUBMITTED');
  assert.equal(g.proposals.get(response.result.task.id).notified, false);
  assert.equal(stderr.mock.callCount(), 1);
});

test('disabled coordination leaves the proposal submitted with its notification failure recorded', async (t) => {
  const previous = process.env.AGENT2MIND_COORDINATION;
  process.env.AGENT2MIND_COORDINATION = 'off';
  t.after(() => {
    if (previous === undefined) delete process.env.AGENT2MIND_COORDINATION;
    else process.env.AGENT2MIND_COORDINATION = previous;
  });
  const stderr = t.mock.method(process.stderr, 'write', () => true);
  const g = await setup(t, { record: (event) => recordCoordination(event, { file: null, shared: null }) });
  const { result: { task } } = await g.send(message('notify-disabled'));
  assert.equal(task.status.state, 'TASK_STATE_SUBMITTED');
  const { notified, notifyError } = g.proposals.get(task.id);
  assert.deepEqual({ notified, notifyError }, { notified: false, notifyError: 'coordination recording is disabled' });
  assert.equal(stderr.mock.callCount(), 1);
});

test('a failed proposal write leaves a receipt and a retry cannot reopen intake', async (t) => {
  const g = await setup(t);
  const proposalFile = `${g.stateDir}/a2a/proposals.jsonl`;
  fs.mkdirSync(`${g.stateDir}/a2a`, { recursive: true });
  // The target is absent on reads, while creating it through the dangling link fails.
  fs.symlinkSync(`${g.stateDir}/missing-parent/proposals.jsonl`, proposalFile);
  assert.deepEqual((await g.send(message('interrupted'))).error, { code: -32603, message: 'Internal error' });
  assert.equal(g.journal('receipts').length, 1);
  fs.unlinkSync(proposalFile);
  assert.equal((await g.send(message('interrupted'))).error.code, -32001);
  assert.equal(g.journal('receipts').length, 1);
  assert.deepEqual(g.journal('proposals'), []);
  assert.deepEqual(g.events, []);
});

test('a failed proposal append emits no event', async (t) => {
  const g = await setup(t);
  const append = fs.appendFileSync;
  t.mock.method(fs, 'appendFileSync', (fd, data) => {
    if (data.includes('"state":"proposed"')) throw new Error('failed proposal append');
    return append(fd, data);
  });
  assert.equal((await g.send(message('append-failed'))).error.code, -32603);
  assert.equal(g.journal('receipts').length, 1);
  assert.equal(g.proposals.list().length, 0);
  assert.deepEqual(g.events, []);
});

test('a failed notification outcome append leaves the saved proposal readable', async (t) => {
  t.mock.method(process.stderr, 'write', () => true);
  const g = await setup(t);
  const append = fs.appendFileSync;
  t.mock.method(fs, 'appendFileSync', (fd, data) => {
    if (data.includes('"notified":true')) throw new Error('failed outcome append');
    return append(fd, data);
  });
  const { result: { task } } = await g.send(message('outcome-append-failed'));
  assert.equal(task.status.state, 'TASK_STATE_SUBMITTED');
  assert.deepEqual(await g.get(task.id), task);
  assert.equal(g.proposals.get(task.id).notified, undefined);
  assert.equal(g.events.length, 1);
});

test('SendMessage validates tenant, role, message id and text parts before recording', async (t) => {
  const g = await setup(t);
  for (const [params, headers, code] of [
    [{ message: message('id') }, {}, -32602],
    [{ tenant: '../alpha', message: message('id') }, {}, -32001],
    [{ tenant: 'alpha', message: message('id') }, { 'x-projects': 'beta' }, -32001],
    [{ tenant: 'alpha', message: message('id', { role: 'ROLE_AGENT' }) }, {}, -32602],
    [{ tenant: 'alpha', message: message('') }, {}, -32602],
    [{ tenant: 'alpha', message: message('id', { parts: [] }) }, {}, -32602],
    [{ tenant: 'alpha', message: message('id', { parts: [{ text: '  ' }] }) }, {}, -32602],
    [{ tenant: 'alpha', message: message('id', { parts: [{ data: { any: 'thing' } }] }) }, {}, -32005],
    [{ tenant: 'alpha', message: message('id', { parts: [{ text: REQUEST, raw: 'YQ==' }] }) }, {}, -32005],
    [{ tenant: 'alpha', message: message('id', { parts: [{ file: { uri: 'https://example.com' } }] }) }, {}, -32005]
  ]) {
    const { error } = await g.rpc('SendMessage', params, headers);
    assert.equal(error.code, code);
    if (code === -32001) assert.equal(error.message, 'task not found');
    if (code === -32005) {
      assert.deepEqual(error, a2aError(-32005, 'Content type not supported', 'CONTENT_TYPE_NOT_SUPPORTED'));
    }
  }
  assert.deepEqual(g.journal('receipts'), []);
  assert.deepEqual(g.journal('proposals'), []);
});

test('clarifications are bounded private notes and retries never append twice', async (t) => {
  const g = await setup(t);
  const fresh = await g.send(message('new', { parts: [{ text: 'first' }, { text: 'x'.repeat(20_000) }] }));
  const id = fresh.result.task.id;
  assert.equal(g.proposals.get(id).request, `first\n${'x'.repeat(19_994)}`);
  const note = message('clarify', { taskId: id, parts: [{ text: 'z'.repeat(5000) }] });
  assert.equal((await g.send(note, {}, { 'x-caller': 'bob' })).error.code, -32001);
  assert.equal((await g.send(note)).result.task.id, id);
  assert.equal((await g.send(note)).result.task.id, id);
  assert.deepEqual(g.proposals.get(id).notes, [{ at: AT, text: 'z'.repeat(4000) }]);
  assert.equal(g.events.length, 1);
  g.proposals.update(id, { state: 'rejected', reason: 'Rejected by Claude' });
  assert.deepEqual((await g.send({ ...note, messageId: 'late' })).error,
    a2aError(-32004, 'Unsupported operation', 'UNSUPPORTED_OPERATION'));
  assert.equal(g.proposals.get(id).notes.length, 1);
});

test('scoped reads and cancellation hide other callers and tenants', async (t) => {
  const g = await setup(t);
  const { id } = (await g.send(message('alpha'))).result.task;
  const { id: beta } = (await g.send(message('beta'), { tenant: 'beta' })).result.task;
  const { id: bob } = (await g.send(message('bob'), {}, { 'x-caller': 'bob' })).result.task;
  for (const method of ['GetTask', 'CancelTask']) {
    for (const params of [{ tenant: 'alpha', id: beta }, { tenant: 'alpha', id: bob }, { tenant: 'beta', id }]) {
      assert.deepEqual((await g.rpc(method, params)).error, a2aError(-32001, 'task not found', 'TASK_NOT_FOUND'));
    }
  }
  assert.equal((await g.get(id)).id, id);
  assert.deepEqual((await g.rpc('ListTasks', { tenant: 'alpha' })).result.tasks.map((task) => task.id), [id]);
  assert.deepEqual((await g.rpc('ListTasks', { tenant: 'beta' })).result.tasks.map((task) => task.id), [beta]);
  assert.deepEqual(g.proposals.list({ project: 'alpha' }).map((p) => p.taskId), [bob, id]);
});

test('ListTasks pages newest first with a default of 50 and an upper bound of 100', async (t) => {
  const g = await setup(t, { maxOpenProposals: 102 });
  const ids = [];
  for (let i = 0; i < 102; i += 1) ids.unshift((await g.send(message(`task-${i}`))).result.task.id);
  const first = (await g.rpc('ListTasks', { tenant: 'alpha' })).result;
  assert.deepEqual(first.tasks.map(({ id }) => id), ids.slice(0, 50));
  assert.equal(first.pageSize, 50);
  assert.equal(first.totalSize, 102);
  assert.ok(first.nextPageToken);
  const second = (await g.rpc('ListTasks', { tenant: 'alpha', pageSize: 200, pageToken: first.nextPageToken })).result;
  assert.deepEqual(second.tasks.map(({ id }) => id), ids.slice(50));
  assert.equal(second.nextPageToken, '');
  assert.equal(second.pageSize, 100);
  assert.equal((await g.rpc('ListTasks', { tenant: 'alpha', pageSize: 999 })).result.tasks.length, 100);
  assert.deepEqual((await g.rpc('ListTasks', { tenant: 'alpha', pageToken: 'invalid!' })).error,
    { code: -32602, message: 'Invalid params' });
});

test('cancellation closes a proposal or records a request against approved work', async (t) => {
  const g = await setup(t);
  const { id } = (await g.send(message('cancel-proposal'))).result.task;
  const cancel = (id) => g.rpc('CancelTask', { tenant: 'alpha', id });
  assert.equal((await cancel(id)).result.task.status.state, 'TASK_STATE_CANCELED');
  assert.equal(g.proposals.get(id).state, 'canceled');
  assert.deepEqual((await cancel(id)).error, a2aError(-32002, 'Task not cancelable', 'TASK_NOT_CANCELABLE'));

  const { id: approved } = (await g.send(message('cancel-approved'))).result.task;
  g.proposals.update(approved, { state: 'approved', assessmentId: 'asm-one' });
  g.jobs.set('asm-one', { state: 'queued' });
  assert.equal((await cancel(approved)).result.task.status.state, 'TASK_STATE_SUBMITTED');
  assert.equal(g.proposals.get(approved).cancelRequested, AT);
  assert.equal(g.proposals.get(approved).state, 'approved');
  assert.equal(g.proposals.get(approved).cancelNotified, true);
  g.jobs.set('asm-one', { state: 'dispatched' });
  assert.equal((await cancel(approved)).result.task.status.state, 'TASK_STATE_WORKING');
  const events = g.events.filter(({ type }) => type === 'objective.cancel.requested');
  assert.equal(events.length, 1);
  assert.deepEqual(events[0].data, { taskId: approved, project: 'alpha', caller: 'alice' });
});

test('cancel requests are saved before emitting and preserve the proposed event outcome', async (t) => {
  t.mock.method(process.stderr, 'write', () => true);
  for (const proposedNotified of [false, true]) {
    await t.test(`proposal notified ${proposedNotified}`, async (scenario) => {
      let savedAtEmit;
      const g = await setup(scenario, { record: ({ type, taskId }) => {
        if (type === 'objective.proposed') return { ok: proposedNotified };
        savedAtEmit = g.proposals.get(taskId);
        if (proposedNotified) throw new Error(REQUEST);
        return { ok: true };
      } });
      const { id } = (await g.send(message('cancel-approved'))).result.task;
      g.proposals.update(id, { state: 'approved' });
      const before = g.journal('proposals');
      const response = await g.rpc('CancelTask', { tenant: 'alpha', id });
      assert.equal(response.error, undefined);
      assert.equal(response.result.task.status.state, 'TASK_STATE_SUBMITTED');
      const proposal = g.proposals.get(id);
      assert.equal(savedAtEmit.cancelRequested, AT);
      assert.equal(savedAtEmit.cancelNotified, undefined);
      assert.deepEqual(g.journal('proposals'), [...before, savedAtEmit, proposal]);
      assert.equal(proposal.cancelRequested, AT);
      assert.equal(proposal.notified, proposedNotified);
      assert.equal(proposal.notifyError, proposedNotified ? undefined : 'coordination event write failed');
      assert.equal(proposal.cancelNotified, !proposedNotified);
      assert.equal(proposal.cancelNotifyError, proposedNotified ? 'coordination event write failed' : undefined);
    });
  }
});

test('CancelTask requests cancellation while approval holds the decision lock', async (t) => {
  const g = await setup(t);
  const { id } = (await g.send(message('cancel-during-approval'))).result.task;
  const lock = `${g.stateDir}/a2a/proposal-decision.lock`;
  const fd = fs.openSync(lock, 'wx', 0o600);
  try {
    const response = await g.rpc('CancelTask', { tenant: 'alpha', id });
    assert.equal(response.result.task.status.state, 'TASK_STATE_SUBMITTED');
    assert.equal(g.proposals.get(id).state, 'proposed');
    assert.equal(g.proposals.get(id).cancelRequested, AT);
    assert.equal(g.proposals.get(id).cancelNotified, true);
    await g.rpc('CancelTask', { tenant: 'alpha', id });
    assert.equal(g.events.filter(({ type }) => type === 'objective.cancel.requested').length, 1);
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(lock);
  }
  fs.writeFileSync(`${g.projectRoots[0]}/alpha/brief.md`, [
    '# Task: Add coverage', 'Files:', '- test/widget.test.mjs', '## Acceptance criteria',
    '- [ ] Cover empty inputs', '## How to verify', '```sh', 'node --test test/widget.test.mjs', '```'
  ].join('\n'));
  const result = approveProposal({
    taskId: id, brief: 'brief.md', projectRoots: g.projectRoots, stateDir: g.stateDir,
    assessor: { submit: () => ({ ok: true, job: { id: 'asm-one' } }) },
    record: () => ({ ok: true })
  });
  assert.equal(result.ok, true, result.error);
  assert.equal(g.proposals.get(id).state, 'approved');
  assert.equal(g.proposals.get(id).cancelRequested, AT);
});

test('CLI close-failed makes an approved proposal terminal in GetTask regardless of assessment state', async (t) => {
  const g = await setup(t);
  const { id } = (await g.send(message('close-failed'))).result.task;
  g.proposals.update(id, { state: 'approved', assessmentId: 'asm-one' });
  g.jobs.set('asm-one', { state: 'failed', summary: 'internal diagnostics' });
  assert.equal((await g.get(id)).status.state, 'TASK_STATE_WORKING');
  const reason = 'Verification could not pass';
  const result = spawnSync(process.execPath, [
    'src/cli.mjs', 'hermes', 'proposal', id, '--close-failed', reason
  ], { env: { ...process.env, AGENT2MIND_STATE: g.stateDir }, stdio: 'ignore', timeout: 10000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0);
  assert.equal(g.proposals.get(id).closed, 'failed');
  for (const state of ['failed', 'queued', 'cancelled', 'superseded', 'accepted']) {
    g.jobs.set('asm-one', { state });
    const { status } = await g.get(id);
    assert.equal(status.state, 'TASK_STATE_FAILED', state);
    assert.deepEqual(status.message.parts, [{ text: reason }]);
  }
});

test('Task state projects every assessment phase and only publishes approved status text', async (t) => {
  const g = await setup(t);
  const { id } = (await g.send(message('states'))).result.task;
  for (const [proposal, assessment, expected, statusText] of [
    [{ state: 'proposed' }, 'dispatched', 'SUBMITTED', 'awaiting orchestrator approval'],
    [{ state: 'proposed', closed: 'failed', reason: 'Previously closed' }, undefined, 'FAILED', 'Previously closed'],
    [{}, 'queued', 'SUBMITTED', 'approved; waiting for a worker'],
    [{}, 'assessing', 'SUBMITTED', 'approved; waiting for a worker'],
    [{}, 'running', 'SUBMITTED', 'approved; waiting for a worker'],
    [{}, 'qualified', 'SUBMITTED', 'approved; waiting for a worker'],
    [{}, 'dispatched', 'WORKING', 'in progress'],
    [{}, 'verifying', 'WORKING', 'in review'],
    [{ question: 'Which file?' }, 'awaiting-orchestrator', 'INPUT_REQUIRED', 'Which file?'],
    [{ question: 'Which file?' }, 'needs-clarification', 'INPUT_REQUIRED', 'Which file?'],
    [{}, 'awaiting-orchestrator', 'WORKING', 'in progress'],
    [{}, 'needs-clarification', 'WORKING', 'in progress'],
    [{ summary: 'Pending merge' }, 'accepted', 'WORKING', 'in review'],
    [{ summary: 'Merged', mergeCommit: 'abcdef123' }, 'accepted', 'COMPLETED', 'Merged'],
    [{}, 'failed', 'WORKING', 'in progress'],
    [{}, 'blocked', 'WORKING', 'in progress'],
    [{ reason: 'Unclosed reason' }, 'failed', 'WORKING', 'in progress'],
    [{ closed: 'failed', reason: '  ' }, 'blocked', 'WORKING', 'in progress'],
    [{ closed: 'failed', reason: 'Closed by Claude' }, 'failed', 'FAILED', 'Closed by Claude'],
    [{ closed: 'failed', reason: 'Closed by Claude' }, 'blocked', 'FAILED', 'Closed by Claude'],
    [{ closed: 'failed', reason: 'Closed by Claude' }, 'queued', 'FAILED', 'Closed by Claude'],
    [{ closed: 'failed', reason: 'Closed by Claude' }, 'verifying', 'FAILED', 'Closed by Claude'],
    [{ closed: 'failed', reason: 'Closed by Claude', question: 'Which file?' }, 'needs-clarification', 'FAILED', 'Closed by Claude'],
    [{ state: 'rejected', reason: 'Declined' }, 'accepted', 'REJECTED', 'Declined'],
    [{ state: 'canceled', reason: 'No longer needed' }, 'accepted', 'CANCELED', 'No longer needed'],
    [{}, 'cancelled', 'CANCELED', 'canceled'],
    [{ closed: 'failed', reason: 'Closed by Claude', summary: 'Merged', mergeCommit: 'abcdef123' }, 'accepted', 'FAILED', 'Closed by Claude']
  ]) {
    g.proposals.update(id, { state: 'approved', assessmentId: 'asm-one', question: null, summary: null,
      mergeCommit: null, reason: null, closed: null, ...proposal });
    g.jobs.set('asm-one', { state: assessment, summary: 'internal-worker broke /home/private/log' });
    const task = await g.get(id);
    assert.equal(task.status.state, `TASK_STATE_${expected}`);
    assert.deepEqual(task.status.message, { role: 'ROLE_AGENT', parts: [{ text: statusText }] });
    assert.doesNotMatch(JSON.stringify(task), /internal-worker|\/home\/private|Caller supplied/);
    if (expected !== 'COMPLETED') assert.deepEqual(task.artifacts, []);
  }
  g.proposals.update(id, { state: 'approved', closed: null });
  g.jobs.set('asm-one', { state: 'superseded', supersededBy: 'asm-two' });
  g.jobs.set('asm-two', { state: 'dispatched' });
  assert.equal((await g.get(id)).status.state, 'TASK_STATE_WORKING');
});

test('completed artifact includes only verdict fields, with findings scrubbed', async (t) => {
  const g = await setup(t);
  const { id } = (await g.send(message('complete'))).result.task;
  g.proposals.update(id, { state: 'approved', assessmentId: 'asm-one', summary: 'Fixed parser', mergeCommit: 'abcdef123' });
  g.jobs.set('asm-one', { state: 'accepted', steps: { reviewGate: { verdicts: [
    { ok: true, jobId: 'private-job', reportMd: 'internal-worker', verdict: { verdict: 'accept', reviewer: 'private-agent/private-model',
      findings: [{ id: 'N1', severity: 'note', file: '/home/private/worktree.js', line: 1,
        summary: 'Check (/home/private/worktree.js:1), file:///tmp/private-log, "/home/private log", and API_KEY=sk-abcdefghijklmnop' }] } }
  ] } } });
  const task = await g.get(id);
  assert.deepEqual(task.artifacts, [{ artifactId: 'result', name: 'result', parts: [{ data: {
    summary: 'Fixed parser', mergeCommit: 'abcdef123', verdicts: [{ verdict: 'accept',
      findings: [{ id: 'N1', severity: 'note', summary: 'Check (<path>), <path>, "<path>", and API_KEY=sk-…mnop' }] }]
  } }] }]);
  assert.doesNotMatch(JSON.stringify(task), /private-|\/home\/|abcdefghijkl/);
});

test('JSON-RPC version checking allows and audits missing headers during the grace period', async (t) => {
  const params = { tenant: 'alpha' };
  const versionError = a2aError(-32009, 'Version not supported', 'VERSION_NOT_SUPPORTED');
  for (const requireVersion of [undefined, true]) {
    const entries = [];
    const g = await setup(t, { requireVersion, audit: (entry) => entries.push(entry) });
    const noHeader = await g.rpc('ListTasks', params);
    if (requireVersion) {
      assert.deepEqual(noHeader.error, versionError);
    } else {
      assert.deepEqual(noHeader.result.tasks, []);
      assert.equal(entries.at(-1).versionHeader, 'missing');
    }
    for (const version of ['0.3', '']) {
      assert.deepEqual((await g.rpc('ListTasks', params, { 'a2a-version': version })).error, versionError);
      assert.equal(Object.hasOwn(entries.at(-1), 'versionHeader'), false);
    }
    assert.deepEqual((await g.rpc('ListTasks', params, { 'a2a-version': '1.0' })).result.tasks, []);
    assert.equal(Object.hasOwn(entries.at(-1), 'versionHeader'), false);
  }
});

test('standard JSON-RPC errors have no data', async (t) => {
  const g = await setup(t);
  assert.deepEqual((await g.rpc('toString', {})).error, { code: -32601, message: 'Method not found' });
  const post = (raw) => g.request({ method: 'POST', path: '/rpc', chunks: [raw] });
  assert.deepEqual((await post('{"broken":')).body, {
    jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' }
  });
  assert.deepEqual((await post('null')).body.error, { code: -32600, message: 'Invalid request' });
});

test('a throwing audit receives one entry per response without changing the response', async (t) => {
  const entries = [];
  const g = await setup(t, {
    authenticate: async (req) => {
      if (req.headers['x-deny']) return { ok: false, status: 401 };
      return { ok: true, caller: 'alice', projects: '*' };
    },
    audit(entry) {
      entries.push(entry);
      throw new Error('audit file is unavailable');
    }
  });
  const card = await g.request();
  assert.equal(card.status, 200);
  assert.equal((await g.request({ headers: { 'if-none-match': card.headers.etag } })).status, 304);
  const denied = await g.request({
    method: 'PUT', path: 'http://private:private@localhost/other?secret=query', headers: { 'x-deny': 'secret' }
  });
  assert.equal(denied.status, 401);
  const { id } = (await g.send(message('audited'))).result.task;
  assert.equal((await g.get(id)).id, id);
  assert.equal((await g.rpc('GetTask', { tenant: 'alpha', id: 'missing' })).error.code, -32001);
  assert.equal((await g.request({ method: 'POST', path: '/rpc', chunks: ['{'] })).body.error.code, -32700);
  assert.deepEqual(entries, [
    { caller: 'alice', method: 'GET card', tenant: null, taskId: null, outcome: 'ok' },
    { caller: 'alice', method: 'GET card', tenant: null, taskId: null, outcome: '304' },
    { caller: '-', method: 'PUT /other', tenant: null, taskId: null, outcome: '401' },
    { caller: 'alice', method: 'SendMessage', tenant: 'alpha', taskId: id, outcome: 'ok', versionHeader: 'missing' },
    { caller: 'alice', method: 'GetTask', tenant: 'alpha', taskId: id, outcome: 'ok', versionHeader: 'missing' },
    { caller: 'alice', method: 'GetTask', tenant: 'alpha', taskId: 'missing', outcome: '-32001', versionHeader: 'missing' },
    { caller: 'alice', method: 'POST /rpc', tenant: null, taskId: null, outcome: '-32700', versionHeader: 'missing' }
  ]);
});

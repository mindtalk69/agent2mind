import http from 'node:http';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createA2AAdapter } from '../src/runtimes/a2a.mjs';

const task = { id: 'task-local', brief: 'Implement the narrow change.' };
const job = { id: 'job-local' };
const lane = { a2a: 'local' };

async function startServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  };
}

function reply(response, value, status = 200) {
  response.writeHead(status, { 'content-type': 'application/a2a+json' });
  response.end(JSON.stringify(value));
}

async function body(request) {
  let raw = '';
  for await (const chunk of request) raw += chunk;
  return raw ? JSON.parse(raw) : null;
}

function taskResult(state, extra = {}) {
  return {
    id: 'a2a-remote-1',
    status: { state, timestamp: '2026-12-03T05:00:00Z', ...extra.status },
    ...extra.task
  };
}

test('dispatch, poll working and completed, and cancel through A2A JSON-RPC', async (t) => {
  const calls = [];
  let polls = 0;
  const server = await startServer(async (request, response) => {
    calls.push({ path: request.url, auth: request.headers.authorization });
    if (request.url === '/.well-known/agent-card.json') {
      return reply(response, {
        supportedInterfaces: [{
          url: `${server.url}/rpc`,
          protocolBinding: 'JSONRPC',
          protocolVersion: '1.0'
        }]
      });
    }
    const payload = await body(request);
    if (payload.method === 'SendMessage') {
      assert.equal(payload.params.message.parts[0].text, task.brief);
      assert.equal(payload.params.message.metadata.taskId, task.id);
      assert.equal(payload.params.message.metadata.jobId, job.id);
      assert.equal(payload.params.configuration.returnImmediately, true);
      return reply(response, { jsonrpc: '2.0', id: payload.id, result: { task: taskResult('TASK_STATE_SUBMITTED') } });
    }
    if (payload.method === 'GetTask') {
      polls++;
      const remoteTask = polls === 1
        ? taskResult('TASK_STATE_WORKING', { status: { message: { parts: [{ text: 'Working' }] } } })
        : taskResult('TASK_STATE_COMPLETED', {
          task: { artifacts: [{ artifactId: 'output', parts: [{ text: 'done' }] }] }
        });
      return reply(response, { jsonrpc: '2.0', id: payload.id, result: remoteTask });
    }
    if (payload.method === 'CancelTask') {
      return reply(response, {
        jsonrpc: '2.0',
        id: payload.id,
        result: taskResult('TASK_STATE_CANCELED', {
          status: { message: { parts: [{ text: 'Canceled by caller' }] } }
        })
      });
    }
    return reply(response, { error: 'unexpected request' }, 500);
  });
  t.after(server.close);

  const adapter = createA2AAdapter({
    endpoints: { local: { url: server.url, tokenRef: 'agent-token' } },
    resolveToken: () => 'secret-token'
  });
  assert.equal(adapter.id, 'a2a');
  assert.deepEqual(await adapter.dispatch({ task, lane, job }), {
    ok: true,
    ref: 'a2a-remote-1',
    detail: 'A2A task submitted'
  });
  assert.deepEqual(await adapter.status({ task, lane, ref: 'a2a-remote-1' }), {
    state: 'running',
    at: '2026-12-03T05:00:00Z',
    detail: 'Working',
    artifacts: [],
    worktree: false
  });
  assert.deepEqual(await adapter.status({ task, lane, ref: 'a2a-remote-1' }), {
    state: 'done',
    at: '2026-12-03T05:00:00Z',
    detail: '',
    artifacts: [{ artifactId: 'output', parts: [{ text: 'done' }] }],
    worktree: false
  });
  assert.deepEqual(await adapter.cancel({ task, lane, ref: 'a2a-remote-1' }), {
    ok: true,
    detail: 'Canceled by caller'
  });
  assert.equal(calls.filter((call) => call.path === '/rpc').length, 4);
  assert.ok(calls.every((call) => call.path !== '/.well-known/agent-card.json' || call.auth === 'Bearer secret-token'));
});

test('maps input-required, failure, rejection, cancellation and unknown states', async (t) => {
  const states = ['input-required', 'failed', 'rejected', 'canceled', 'future-state'];
  let index = 0;
  const server = await startServer(async (request, response) => {
    if (request.url === '/.well-known/agent-card.json') {
      return reply(response, { supportedInterfaces: [{ url: `${server.url}/rpc`, protocolBinding: 'JSONRPC' }] });
    }
    const payload = await body(request);
    const state = states[index++];
    return reply(response, {
      jsonrpc: '2.0',
      id: payload.id,
      result: taskResult(state, {
        status: state === 'input-required'
          ? { message: { parts: [{ text: 'Which file should I change?' }] } }
          : {}
      })
    });
  });
  t.after(server.close);
  const adapter = createA2AAdapter({ endpoints: { local: { url: server.url } } });
  const expected = ['question', 'failed', 'failed', 'cancelled', 'unknown'];
  for (const state of expected) {
    const result = await adapter.status({ lane, ref: 'a2a-remote-1' });
    assert.equal(result.state, state);
    if (state === 'question') assert.equal(result.detail, 'Which file should I change?');
  }
});

test('rejects unknown and non-loopback HTTP endpoints before requesting', async () => {
  for (const [endpointName, endpointUrl] of [
    ['missing', 'http://127.0.0.1:1'],
    ['remote', 'http://example.com']
  ]) {
    let calls = 0;
    const adapter = createA2AAdapter({
      endpoints: endpointName === 'remote' ? { remote: { url: endpointUrl } } : {},
      fetchImpl: async () => { calls++; throw new Error('must not request'); }
    });
    const result = await adapter.dispatch({ task, lane: { a2a: endpointName }, job });
    assert.equal(result.error, 'a2a_endpoint_not_allowed');
    assert.equal(calls, 0);
  }
});

test('rejects an Agent Card whose service origin differs from the allowlist', async (t) => {
  let requests = 0;
  const server = await startServer((request, response) => {
    requests++;
    reply(response, {
      supportedInterfaces: [{ url: 'https://elsewhere.example/a2a', protocolBinding: 'JSONRPC' }]
    });
  });
  t.after(server.close);
  const adapter = createA2AAdapter({ endpoints: { local: { url: server.url } } });
  const result = await adapter.dispatch({ task, lane, job });
  assert.equal(result.error, 'a2a_endpoint_not_allowed');
  assert.equal(requests, 1);
});

test('maps HTTP and network failures and never returns bearer tokens', async (t) => {
  const token = 'secret-bearer-value';
  let mode = 'http';
  const server = await startServer((request, response) => {
    if (request.url === '/.well-known/agent-card.json') {
      assert.equal(request.headers.authorization, `Bearer ${token}`);
      return reply(response, { supportedInterfaces: [{ url: `${server.url}/rpc`, protocolBinding: 'JSONRPC' }] });
    }
    reply(response, { message: token }, 503);
  });
  t.after(server.close);

  const adapter = createA2AAdapter({
    endpoints: { local: { url: server.url, tokenRef: 'ref' } },
    resolveToken: () => token
  });
  const httpError = await adapter.dispatch({ task, lane, job });
  assert.equal(httpError.error, 'a2a_http_503');
  assert.doesNotMatch(JSON.stringify(httpError), new RegExp(token));
  assert.ok(httpError.detail.length <= 300);

  mode = 'network';
  const networkAdapter = createA2AAdapter({
    endpoints: { local: { url: server.url, tokenRef: 'ref' } },
    resolveToken: () => token,
    fetchImpl: async () => {
      if (mode === 'network') throw new Error(`request failed with ${token}`);
    }
  });
  const networkError = await networkAdapter.dispatch({ task, lane, job });
  assert.equal(networkError.error, 'a2a_network');
  assert.doesNotMatch(JSON.stringify(networkError), new RegExp(token));
  assert.ok(networkError.detail.length <= 300);
});

test('redacts a bearer token echoed by successful A2A task data', async (t) => {
  const token = 'very-private-token-value';
  const server = await startServer(async (request, response) => {
    if (request.url === '/.well-known/agent-card.json') {
      return reply(response, { supportedInterfaces: [{ url: `${server.url}/rpc`, protocolBinding: 'JSONRPC' }] });
    }
    const payload = await body(request);
    reply(response, {
      jsonrpc: '2.0',
      id: payload.id,
      result: {
        task: taskResult('completed', {
          status: { message: { parts: [{ text: `echo ${token}` }] } },
          task: { artifacts: [{ artifactId: token, parts: [{ text: token }], metadata: { [token]: token } }] }
        })
      }
    });
  });
  t.after(server.close);
  const adapter = createA2AAdapter({
    endpoints: { local: { url: server.url, tokenRef: 'token-ref' } },
    resolveToken: () => token
  });
  const dispatched = await adapter.dispatch({ task, lane, job });
  const status = await adapter.status({ lane, ref: dispatched.ref });
  assert.doesNotMatch(JSON.stringify(dispatched), new RegExp(token));
  assert.doesNotMatch(JSON.stringify(status), new RegExp(token));
});

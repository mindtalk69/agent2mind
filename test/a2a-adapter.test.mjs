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
    calls.push({
      path: request.url,
      auth: request.headers.authorization,
      accept: request.headers.accept,
      contentType: request.headers['content-type']
    });
    if (request.url === '/.well-known/agent-card.json') {
      return reply(response, {
        supportedInterfaces: [{
          url: `${server.url}/rpc`,
          protocolBinding: 'JSONRPC',
          protocolVersion: '1.0',
          tenant: 'local-tenant'
        }]
      });
    }
    const payload = await body(request);
    assert.equal(payload.params.tenant, 'local-tenant');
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
  assert.ok(calls.every((call) => call.accept.includes('application/json')));
  assert.ok(calls.filter((call) => call.path === '/rpc').every((call) => call.contentType === 'application/json'));
});

test('dispatches, gets status, and cancels through A2A HTTP+JSON', async (t) => {
  const calls = [];
  let polls = 0;
  const server = await startServer(async (request, response) => {
    calls.push({
      method: request.method,
      path: request.url,
      accept: request.headers.accept,
      contentType: request.headers['content-type']
    });
    if (request.url === '/.well-known/agent-card.json') {
      return reply(response, {
        supportedInterfaces: [{
          url: `${server.url}/a2a`,
          protocolBinding: 'HTTP+JSON',
          protocolVersion: '1.0',
          tenant: 'team one'
        }]
      });
    }
    const payload = await body(request);
    if (request.url === '/a2a/team%20one/message:send') {
      assert.equal(request.method, 'POST');
      assert.equal(payload.tenant, 'team one');
      assert.equal(payload.message.parts[0].text, task.brief);
      return reply(response, { task: taskResult('TASK_STATE_SUBMITTED') });
    }
    if (request.url === '/a2a/team%20one/tasks/a2a-remote-1') {
      polls++;
      return reply(response, taskResult(polls === 1 ? 'TASK_STATE_WORKING' : 'TASK_STATE_COMPLETED'));
    }
    if (request.url === '/a2a/team%20one/tasks/a2a-remote-1:cancel') {
      assert.equal(request.method, 'POST');
      assert.equal(payload.tenant, 'team one');
      assert.equal(payload.id, 'a2a-remote-1');
      return reply(response, taskResult('TASK_STATE_CANCELED', {
        status: { message: { parts: [{ text: 'Canceled' }] } }
      }));
    }
    return reply(response, { error: 'unexpected request' }, 500);
  });
  t.after(server.close);

  const adapter = createA2AAdapter({ endpoints: { local: { url: server.url } } });
  assert.equal((await adapter.dispatch({ task, lane, job })).ref, 'a2a-remote-1');
  assert.equal((await adapter.status({ lane, ref: 'a2a-remote-1' })).state, 'running');
  assert.equal((await adapter.status({ lane, ref: 'a2a-remote-1' })).state, 'done');
  assert.deepEqual(await adapter.cancel({ lane, ref: 'a2a-remote-1' }), {
    ok: true,
    detail: 'Canceled'
  });
  assert.ok(calls.every((call) => call.accept.includes('application/json')));
  assert.ok(calls.filter((call) => call.method === 'POST').every(
    (call) => call.contentType === 'application/a2a+json'
  ));
});

test('uses the first supported and allowed Agent Card interface', async (t) => {
  const paths = [];
  const server = await startServer(async (request, response) => {
    paths.push(request.url);
    if (request.url === '/.well-known/agent-card.json') {
      return reply(response, {
        supportedInterfaces: [
          { url: `${server.url}/grpc`, protocolBinding: 'GRPC' },
          { url: 'https://elsewhere.example/rpc', protocolBinding: 'JSONRPC' },
          { url: `${server.url}/rpc`, protocolBinding: 'JSONRPC' }
        ]
      });
    }
    const payload = await body(request);
    return reply(response, {
      jsonrpc: '2.0',
      id: payload.id,
      result: { task: taskResult('TASK_STATE_SUBMITTED') }
    });
  });
  t.after(server.close);

  const adapter = createA2AAdapter({ endpoints: { local: { url: server.url } } });
  assert.equal((await adapter.dispatch({ task, lane, job })).ref, 'a2a-remote-1');
  assert.deepEqual(paths, ['/.well-known/agent-card.json', '/rpc']);
});

test('selects the configured tenant from an Agent Card', async (t) => {
  const calls = [];
  const server = await startServer(async (request, response) => {
    calls.push(request.url);
    if (request.url === '/.well-known/agent-card.json') {
      return reply(response, {
        supportedInterfaces: [
          { url: `${server.url}/rpc-a`, protocolBinding: 'JSONRPC', tenant: 'a' },
          { url: `${server.url}/rpc-b`, protocolBinding: 'JSONRPC', tenant: 'b' }
        ]
      });
    }
    const payload = await body(request);
    assert.equal(request.url, '/rpc-b');
    assert.equal(payload.params.tenant, 'b');
    return reply(response, {
      jsonrpc: '2.0',
      id: payload.id,
      result: { task: taskResult('TASK_STATE_SUBMITTED') }
    });
  });
  t.after(server.close);

  const adapter = createA2AAdapter({
    endpoints: { local: { url: server.url, tenant: 'b' } }
  });
  assert.equal((await adapter.dispatch({ task, lane, job })).ref, 'a2a-remote-1');
  assert.deepEqual(calls, ['/.well-known/agent-card.json', '/rpc-b']);
});

test('falls back to a tenant on the lane A2A endpoint config', async (t) => {
  const calls = [];
  const server = await startServer(async (request, response) => {
    calls.push(request.url);
    if (request.url === '/.well-known/agent-card.json') {
      return reply(response, {
        supportedInterfaces: [
          { url: `${server.url}/rpc-a`, protocolBinding: 'JSONRPC', tenant: 'a' },
          { url: `${server.url}/rpc-b`, protocolBinding: 'JSONRPC', tenant: 'b' }
        ]
      });
    }
    const payload = await body(request);
    assert.equal(payload.params.tenant, 'b');
    return reply(response, {
      jsonrpc: '2.0',
      id: payload.id,
      result: { task: taskResult('TASK_STATE_SUBMITTED') }
    });
  });
  t.after(server.close);

  const adapter = createA2AAdapter({ endpoints: { local: { url: server.url } } });
  const configuredLane = { a2a: { endpoint: 'local', tenant: 'b' } };
  assert.equal((await adapter.dispatch({ task, lane: configuredLane, job })).ref, 'a2a-remote-1');
  assert.deepEqual(calls, ['/.well-known/agent-card.json', '/rpc-b']);
});

test('rejects a configured tenant missing from the Agent Card without sending', async (t) => {
  const calls = [];
  const server = await startServer((request, response) => {
    calls.push(request.url);
    reply(response, {
      supportedInterfaces: [
        { url: `${server.url}/rpc-a`, protocolBinding: 'JSONRPC', tenant: 'a' },
        { url: `${server.url}/rpc-b`, protocolBinding: 'JSONRPC', tenant: 'b' }
      ]
    });
  });
  t.after(server.close);

  const adapter = createA2AAdapter({
    endpoints: { local: { url: server.url, tenant: 'c' } }
  });
  assert.deepEqual(await adapter.dispatch({ task, lane, job }), {
    ok: false,
    error: 'a2a_endpoint_not_allowed',
    detail: 'A2A Agent Card does not list the configured tenant'
  });
  assert.deepEqual(calls, ['/.well-known/agent-card.json']);
});

test('uses the first matching interface when no tenant is configured', async (t) => {
  const calls = [];
  const server = await startServer(async (request, response) => {
    calls.push(request.url);
    if (request.url === '/.well-known/agent-card.json') {
      return reply(response, {
        supportedInterfaces: [
          { url: `${server.url}/rpc-a`, protocolBinding: 'JSONRPC', tenant: 'a' },
          { url: `${server.url}/rpc-b`, protocolBinding: 'JSONRPC', tenant: 'b' }
        ]
      });
    }
    const payload = await body(request);
    assert.equal(payload.params.tenant, 'a');
    return reply(response, {
      jsonrpc: '2.0',
      id: payload.id,
      result: { task: taskResult('TASK_STATE_SUBMITTED') }
    });
  });
  t.after(server.close);

  const adapter = createA2AAdapter({ endpoints: { local: { url: server.url } } });
  assert.equal((await adapter.dispatch({ task, lane, job })).ref, 'a2a-remote-1');
  assert.deepEqual(calls, ['/.well-known/agent-card.json', '/rpc-a']);
});

test('maps input-required, failure, rejection, cancellation and unknown states', async (t) => {
  const states = ['input-required', 'auth-required', 'failed', 'rejected', 'canceled', 'future-state'];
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
  const expected = ['question', 'question', 'failed', 'failed', 'cancelled', 'unknown'];
  for (const [index, state] of expected.entries()) {
    const result = await adapter.status({ lane, ref: 'a2a-remote-1' });
    assert.equal(result.state, state);
    if (index === 0) assert.equal(result.detail, 'Which file should I change?');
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

test('rejects missing and non-string lane endpoint names before requesting', async () => {
  for (const endpointName of [undefined, null, '', 7, {}, []]) {
    let calls = 0;
    const adapter = createA2AAdapter({
      endpoints: { local: { url: 'https://agent.example' } },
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

test('maps JSON-RPC errors to a2a_protocol and redacts the token', async (t) => {
  const token = 'rpc-error-secret';
  const server = await startServer(async (request, response) => {
    if (request.url === '/.well-known/agent-card.json') {
      return reply(response, { supportedInterfaces: [{ url: `${server.url}/rpc`, protocolBinding: 'JSONRPC' }] });
    }
    const payload = await body(request);
    reply(response, {
      jsonrpc: '2.0',
      id: payload.id,
      error: { code: -32004, message: `Unsupported operation for ${token}` }
    });
  });
  t.after(server.close);

  const adapter = createA2AAdapter({
    endpoints: { local: { url: server.url, tokenRef: 'ref' } },
    resolveToken: () => token
  });
  const result = await adapter.dispatch({ task, lane, job });
  assert.equal(result.error, 'a2a_protocol');
  assert.doesNotMatch(JSON.stringify(result), new RegExp(token));
});

test('maps token-resolution failures without requesting or leaking errors', async () => {
  const token = 'resolution-secret';
  let calls = 0;
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://agent.example', tokenRef: 'ref' } },
    resolveToken: () => { throw new Error(token); },
    fetchImpl: async () => { calls++; throw new Error('must not request'); }
  });
  const result = await adapter.dispatch({ task, lane, job });
  assert.deepEqual(result, {
    ok: false,
    error: 'a2a_network',
    detail: 'token resolution failed'
  });
  assert.equal(calls, 0);
  assert.doesNotMatch(JSON.stringify(result), new RegExp(token));
});

test('accepts an HTTPS endpoint and preserves its origin', async () => {
  const calls = [];
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://agent.example/base' } },
    fetchImpl: async (url) => {
      calls.push(String(url));
      if (String(url) === 'https://agent.example/.well-known/agent-card.json') {
        return new Response(JSON.stringify({
          supportedInterfaces: [{
            url: 'https://agent.example/rpc',
            protocolBinding: 'JSONRPC'
          }]
        }));
      }
      return new Response(JSON.stringify({
        jsonrpc: '2.0',
        id: 'request',
        result: { task: taskResult('TASK_STATE_SUBMITTED') }
      }));
    }
  });
  const result = await adapter.dispatch({ task, lane, job });
  assert.equal(result.ref, 'a2a-remote-1');
  assert.deepEqual(calls, [
    'https://agent.example/.well-known/agent-card.json',
    'https://agent.example/rpc'
  ]);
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

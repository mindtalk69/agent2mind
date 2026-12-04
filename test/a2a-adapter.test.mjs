import http from 'node:http';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createA2AAdapter } from '../src/runtimes/a2a.mjs';

const task = { id: 'task-local', objective: 'Update the parser', briefText: 'Implement the narrow change.' };
const job = { id: 'job-local' };
const lane = { a2a: 'local' };
const reviewTask = {
  ...task,
  taskType: 'review',
  projectRoot: '/tmp/project',
  reviewOf: { base: 'a123456', head: 'b123456', reportPath: 'tasks/reviews/report.md' }
};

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

test('dispatch sends file and inline brief content with a task heading', async (t) => {
  const briefDir = await fs.mkdtemp(path.join(os.tmpdir(), 'a2m-a2a-brief-'));
  t.after(() => fs.rm(briefDir, { recursive: true, force: true }));
  const brief = path.join(briefDir, 'task.md');
  await fs.writeFile(brief, 'Read the parser fixtures.');
  const messages = [];
  const server = await startServer(async (request, response) => {
    if (request.url === '/.well-known/agent-card.json') {
      return reply(response, { supportedInterfaces: [{ url: `${server.url}/rpc`, protocolBinding: 'JSONRPC' }] });
    }
    const { params } = await body(request);
    messages.push(params.message.parts[0].text);
    return reply(response, { result: taskResult('submitted') });
  });
  t.after(server.close);
  const adapter = createA2AAdapter({ endpoints: { local: { url: server.url } } });

  const reads = [];
  const read = (...args) => { reads.push(args); return fs.readFile(...args); };
  assert.equal((await adapter.dispatch({ task: { ...task, brief, briefText: '' }, lane, read })).ok, true);
  assert.equal((await adapter.dispatch({ task: { ...task, brief }, lane, read })).ok, true);
  assert.deepEqual(reads, [[brief, 'utf8']]);
  assert.deepEqual(messages, [
    '# Task task-local: Update the parser\n\nRead the parser fixtures.',
    '# Task task-local: Update the parser\n\nImplement the narrow change.'
  ]);
});

test('dispatch rejects missing, empty and oversized briefs before any request', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'a2m-a2a-brief-'));
  t.after(() => fs.rm(dir, { recursive: true, force: true }));
  const empty = path.join(dir, 'empty.md');
  const large = path.join(dir, 'large.md');
  await fs.writeFile(empty, '');
  const oversized = 'é'.repeat(128 * 1024) + 'x';
  await fs.writeFile(large, oversized);
  const requests = [];
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://agent.example' } },
    fetchImpl: async (url) => { requests.push(url); return Response.json({}, { status: 500 }); }
  });
  for (const [brief, briefText, error] of [
    [path.join(dir, 'missing.md'), '', 'a2a_brief_unreadable'],
    [empty, '', 'a2a_brief_unreadable'],
    [large, '', 'a2a_brief_too_large'],
    [undefined, oversized, 'a2a_brief_too_large']
  ]) {
    assert.deepEqual(await adapter.dispatch({ task: { ...task, brief, briefText }, lane }), { ok: false, error });
  }
  assert.deepEqual(requests, []);
});

test('dispatch rejects incomplete reviews before any request or diff', async () => {
  let requests = 0;
  let diffs = 0;
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://review.example' } },
    fetchImpl: async () => { requests++; return Response.json({}, { status: 500 }); }
  });
  const exec = async () => { diffs++; return { stdout: '' }; };
  for (const missing of ['base', 'head', 'reportPath']) {
    const reviewOf = { ...reviewTask.reviewOf };
    delete reviewOf[missing];
    assert.deepEqual(await adapter.dispatch({ task: { ...reviewTask, reviewOf }, lane, exec }), {
      ok: false, error: 'a2a_review_incomplete'
    });
  }
  assert.equal(requests, 0);
  assert.equal(diffs, 0);
});

test('review dispatch sends the brief, exact diff and artifact paths and can be polled by reference', async (t) => {
  const briefDir = await fs.mkdtemp(path.join(os.tmpdir(), 'a2m-a2a-brief-'));
  t.after(() => fs.rm(briefDir, { recursive: true, force: true }));
  const brief = path.join(briefDir, 'review.md');
  await fs.writeFile(brief, 'Review the parser change.');
  const diff = 'diff --git a/parser.mjs b/parser.mjs\n+const fixed = true;\n';
  const requests = [];
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://review.example' } },
    fetchImpl: async (url, init) => {
      if (url.pathname === '/.well-known/agent-card.json') {
        return Response.json({ supportedInterfaces: [
          { url: 'https://review.example/other', protocolBinding: 'JSONRPC', tenant: 'other' },
          { url: 'https://review.example/rpc', protocolBinding: 'JSONRPC', tenant: 'review' }
        ] });
      }
      const packet = JSON.parse(init.body);
      requests.push({ url: url.pathname, ...packet });
      return Response.json({ result: taskResult('TASK_STATE_WORKING') });
    }
  });
  const review = { ...reviewTask, brief, briefText: '' };
  const dispatched = await adapter.dispatch({ task: review, lane: { a2a: { endpoint: 'local', tenant: 'review' } }, job,
    exec: async (command, args) => {
      assert.equal(command, 'git');
      assert.deepEqual(args, ['-C', review.projectRoot, 'diff', 'a123456', 'b123456']);
      return { stdout: diff };
    }
  });
  assert.equal(dispatched.ok, true);
  const message = requests[0].params.message.parts[0].text;
  assert.ok(message.startsWith(`# Task task-local: Update the parser\n\nReview the parser change.\n\n## Diff (git diff a123456 b123456)\n${diff}\n\n## Reply format\n`));
  assert.ok(!message.includes(brief));
  assert.match(message, /tasks\/reviews\/report\.md.*Markdown/i);
  assert.match(message, /tasks\/reviews\/report\.verdict\.json.*JSON/);
  const ref = JSON.parse(JSON.stringify(dispatched.ref));
  assert.deepEqual(ref, { id: 'a2a-remote-1', endpoint: 'local', tenant: 'review', review: true });
  assert.equal((await adapter.status({ task: review, ref })).state, 'running');
  assert.equal(requests[1].url, '/rpc');
  assert.deepEqual(requests[1].params, { id: 'a2a-remote-1', tenant: 'review' });
});

test('review dispatch rejects diffs over 400 KiB before any request', async () => {
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://review.example' } },
    fetchImpl: async () => assert.fail('oversized diff must not call A2A')
  });
  for (const exec of [
    async () => ({ stdout: 'é'.repeat(200 * 1024) + 'x' }),
    async () => { throw Object.assign(new Error('stdout maxBuffer length exceeded'), { code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' }); }
  ]) {
    assert.deepEqual(await adapter.dispatch({ task: reviewTask, lane, job, exec }), {
      ok: false, error: 'a2a_diff_too_large'
    });
  }
});

test('completed review maps named artifacts and counts omitted non-text parts', async () => {
  const token = 'private-review-token';
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://review.example', tokenRef: 'review-token' } },
    resolveToken: () => token,
    fetchImpl: async (url, init) => {
      if (url.pathname === '/.well-known/agent-card.json') {
        return Response.json({ supportedInterfaces: [{ url: 'https://review.example/rpc', protocolBinding: 'JSONRPC' }] });
      }
      const { method } = JSON.parse(init.body);
      if (method === 'SendMessage') return Response.json({ result: taskResult('TASK_STATE_SUBMITTED') });
      return Response.json({ result: taskResult('TASK_STATE_COMPLETED', {
        status: { message: { parts: [{ text: 'Review complete' }] } },
        task: { artifacts: [
          { name: 'tasks/reviews/report.md', parts: [{ text: '# Findings\n' }, { text: 'No findings.\n' },
            { url: 'https://review.example/report.pdf' }] },
          { name: 'tasks/reviews/report.verdict.json', parts: [{ text: '{"verdict":' }, { text: '"accept"}' }] },
          { name: '../sk-unvalidated-path.md', parts: [{ text: 'sk-fixture1234 private-review-' }, { text: 'token' }] },
          { artifactId: 'unnamed', parts: [{ text: 'no path' }] }
        ] }
      }) });
    }
  });
  const dispatched = await adapter.dispatch({ task: reviewTask, lane, exec: async () => ({ stdout: 'é'.repeat(200 * 1024) }) });
  assert.equal(dispatched.ok, true, 'a diff of exactly 400 KiB is allowed');
  const status = await adapter.status({ ref: dispatched.ref });
  assert.deepEqual(status, {
    state: 'done',
    at: '2026-12-03T05:00:00Z',
    detail: 'Review complete\nnonTextParts: 1',
    artifacts: [
      { path: 'tasks/reviews/report.md', text: '# Findings\nNo findings.\n' },
      { path: 'tasks/reviews/report.verdict.json', text: '{"verdict":"accept"}' },
      { path: '../sk-…path.md', text: 'sk-…1234 …redacted…' }
    ],
    worktree: false
  });
});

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
      assert.equal(payload.params.message.parts[0].text, '# Task task-local: Update the parser\n\nImplement the narrow change.');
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
  const dispatched = await adapter.dispatch({ task, lane, job });
  assert.deepEqual(dispatched, {
    ok: true,
    ref: { id: 'a2a-remote-1', endpoint: 'local', tenant: 'local-tenant' },
    detail: 'A2A task submitted'
  });
  assert.deepEqual(await adapter.status({ task, lane, ref: 'a2a-remote-1' }), {
    state: 'running',
    at: '2026-12-03T05:00:00Z',
    detail: 'Working',
    artifacts: [],
    worktree: false
  });
  assert.deepEqual(await adapter.status({ ref: dispatched.ref }), {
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
      assert.equal(payload.message.parts[0].text, '# Task task-local: Update the parser\n\nImplement the narrow change.');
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
  assert.deepEqual((await adapter.dispatch({ task, lane, job })).ref, {
    id: 'a2a-remote-1', endpoint: 'local', tenant: 'team one'
  });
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
  assert.deepEqual((await adapter.dispatch({ task, lane, job })).ref, { id: 'a2a-remote-1', endpoint: 'local' });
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
  assert.deepEqual((await adapter.dispatch({ task, lane, job })).ref, { id: 'a2a-remote-1', endpoint: 'local', tenant: 'b' });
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
  assert.deepEqual((await adapter.dispatch({ task, lane: configuredLane, job })).ref, {
    id: 'a2a-remote-1', endpoint: 'local', tenant: 'b'
  });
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
  assert.deepEqual((await adapter.dispatch({ task, lane, job })).ref, { id: 'a2a-remote-1', endpoint: 'local', tenant: 'a' });
  assert.deepEqual(calls, ['/.well-known/agent-card.json', '/rpc-a']);
});

test('maps the v1 and lowercase task states and preserves unknown states', async (t) => {
  const states = [
    ['submitted', 'running'], ['TASK_STATE_SUBMITTED', 'running'],
    ['working', 'running'], ['TASK_STATE_WORKING', 'running'],
    ['completed', 'done'], ['TASK_STATE_COMPLETED', 'done'],
    ['failed', 'failed'], ['TASK_STATE_FAILED', 'failed'],
    ['canceled', 'cancelled'], ['TASK_STATE_CANCELED', 'cancelled'],
    ['rejected', 'failed'], ['TASK_STATE_REJECTED', 'failed'],
    ['input-required', 'question'], ['TASK_STATE_INPUT_REQUIRED', 'question'],
    ['auth-required', 'question'], ['TASK_STATE_AUTH_REQUIRED', 'question'],
    ['future-state', 'unknown'], ['TASK_STATE_RUNNING', 'unknown'], ['constructor', 'unknown']
  ];
  let index = 0;
  const server = await startServer(async (request, response) => {
    if (request.url === '/.well-known/agent-card.json') {
      return reply(response, { supportedInterfaces: [{ url: `${server.url}/rpc`, protocolBinding: 'JSONRPC' }] });
    }
    const payload = await body(request);
    const [state] = states[index++];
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
  for (const [raw, expected] of states) {
    const result = await adapter.status({ lane, ref: 'a2a-remote-1' });
    assert.equal(result.state, expected, raw);
    if (raw === 'input-required') assert.equal(result.detail, 'Which file should I change?');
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
  assert.deepEqual(result.ref, { id: 'a2a-remote-1', endpoint: 'local' });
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

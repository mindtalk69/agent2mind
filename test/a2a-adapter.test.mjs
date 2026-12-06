import http from 'node:http';
import { execFile, execFileSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';
import { promisify } from 'node:util';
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

function captureReviewMessage(onMessage) {
  return createA2AAdapter({
    endpoints: { local: { url: 'https://review.example' } },
    fetchImpl: async (url, init) => {
      if (url.pathname === '/.well-known/agent-card.json') {
        return Response.json({ supportedInterfaces: [{ url: 'https://review.example/rpc', protocolBinding: 'JSONRPC' }] });
      }
      onMessage(JSON.parse(init.body).params.message.parts[0].text);
      return Response.json({ result: taskResult('submitted') });
    }
  });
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
  const exec = async () => assert.fail('a non-review dispatch must not call Git');
  assert.equal((await adapter.dispatch({ task: { ...task, brief, briefText: '' }, lane, read, exec })).ok, true);
  assert.equal((await adapter.dispatch({ task: { ...task, brief }, lane, read, exec })).ok, true);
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
  const git = [
    [['diff', 'a123456', 'b123456'], diff],
    [['diff', '--name-only', '--diff-filter=AMR', '-z', 'a123456', 'b123456'], 'parser.mjs\0docs/with space.md\0'],
    [['show', 'b123456:parser.mjs'], 'const fixed = true;\nrunParser();\n'],
    [['show', 'b123456:docs/with space.md'], '```js\nrunParser();\n```\n'],
    [['diff', '--name-only', '--diff-filter=T', '-z', 'a123456', 'b123456'], ''],
  ];
  const dispatched = await adapter.dispatch({ task: review, lane: { a2a: { endpoint: 'local', tenant: 'review' } }, job,
    exec: async (command, args) => {
      const [expected, stdout] = git.shift();
      assert.equal(command, 'git');
      assert.deepEqual(args, ['-C', review.projectRoot, ...expected]);
      return { stdout };
    }
  });
  assert.equal(dispatched.ok, true);
  assert.equal(git.length, 0);
  const message = requests[0].params.message.parts[0].text;
  const start = '# Task task-local: Update the parser\n\nReview the parser change.';
  assert.ok(message.startsWith([
    start,
    `## Diff (git diff a123456 b123456)\n${diff}`,
    '## Changed files at b123456',
    '### parser.mjs\n```\nconst fixed = true;\nrunParser();\n```',
    '### docs/with space.md\n````\n```js\nrunParser();\n```\n````',
    '## Reply format\n'
  ].join('\n\n')));
  assert.ok(message.split('## Reply format\n')[1].includes(
    'Use the changed files at head to check a claim before you report code as missing; cite only lines you can see.'
  ));
  assert.ok(!message.includes(brief));
  assert.doesNotMatch(message, /tasks\/reviews\/report\.md.*Markdown/i);
  assert.match(message, /tasks\/reviews\/report\.verdict\.json.*JSON/);
  assert.match(message, /verdict artifact only/i);
  const ref = JSON.parse(JSON.stringify(dispatched.ref));
  assert.deepEqual(ref, { id: 'a2a-remote-1', endpoint: 'local', tenant: 'review', review: true });
  assert.equal((await adapter.status({ task: review, ref })).state, 'running');
  assert.equal(requests[1].url, '/rpc');
  assert.deepEqual(requests[1].params, { id: 'a2a-remote-1', tenant: 'review' });
});

test('review context excludes deleted, binary and oversized files and lists the omissions', async () => {
  const files = {
    'binary.dat': Buffer.from([0x00, 0xff, 0xfe]),
    'oversized.txt': 'é'.repeat(129 * 512),
    'first.txt': 'a'.repeat(128 * 1024),
    'second.txt': 'b'.repeat(128 * 1024),
    'exact.txt': 'c'.repeat(44 * 1024),
    'remaining.txt': 'd',
    'last.txt': 'e'
  };
  const paths = [];
  let message;
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://review.example' } },
    fetchImpl: async (url, init) => {
      if (url.pathname === '/.well-known/agent-card.json') {
        return Response.json({ supportedInterfaces: [{ url: 'https://review.example/rpc', protocolBinding: 'JSONRPC' }] });
      }
      message = JSON.parse(init.body).params.message.parts[0].text;
      return Response.json({ result: taskResult('submitted') });
    }
  });
  const exec = async (command, args) => {
    assert.equal(command, 'git');
    if (args[2] === 'diff') {
      if (!args.includes('--name-only')) return { stdout: 'diff --git a/deleted.txt b/deleted.txt\ndeleted file mode 100644' };
      if (args.includes('--diff-filter=T')) return { stdout: '' };
      assert.deepEqual(args, ['-C', reviewTask.projectRoot, 'diff', '--name-only', '--diff-filter=AMR', '-z', 'a123456', 'b123456']);
      return { stdout: `${Object.keys(files).join('\0')}\0` };
    }
    const file = args[3].slice('b123456:'.length);
    assert.deepEqual(args, ['-C', reviewTask.projectRoot, 'show', `b123456:${file}`]);
    assert.ok(Object.hasOwn(files, file));
    paths.push(file);
    return { stdout: files[file] };
  };
  assert.equal((await adapter.dispatch({ task: reviewTask, lane, job, exec })).ok, true);
  assert.deepEqual(paths, Object.keys(files));
  assert.deepEqual([...message.matchAll(/^### (.+)$/gm)].map((match) => match[1]), ['first.txt', 'second.txt', 'exact.txt']);
  for (const file of ['first.txt', 'second.txt', 'exact.txt']) {
    assert.ok(message.includes(`### ${file}\n\`\`\`\n${files[file]}\n\`\`\``));
  }
  assert.ok(message.includes([
    '## Files not included',
    '- binary.dat (3 bytes): binary',
    '- oversized.txt (132096 bytes): over 128 KiB',
    '- remaining.txt (1 byte): total limit',
    '- last.txt (1 byte): total limit'
  ].join('\n')));
});

test('review name listing uses a 16 MiB exec buffer', async () => {
  const calls = [];
  const adapter = captureReviewMessage(() => {});
  const exec = async (_command, args, options) => {
    calls.push({ args, options });
    if (args.includes('--diff-filter=T')) return { stdout: '' };
    if (args.includes('--name-only')) return { stdout: 'parser.mjs\0' };
    if (args[2] === 'show') return { stdout: 'const fixed = true;\n' };
    return { stdout: 'diff' };
  };
  assert.equal((await adapter.dispatch({ task: reviewTask, lane, job, exec })).ok, true);
  assert.deepEqual(calls.find(({ args }) => args.includes('--diff-filter=AMR')).options, {
    encoding: 'utf8', maxBuffer: 16 * 1024 * 1024, timeout: 5000
  });
});

test('review context lists unsafe changed paths without reading them', async () => {
  let message;
  const shown = [];
  const adapter = captureReviewMessage((text) => { message = text; });
  const exec = async (_command, args) => {
    if (args.includes('--diff-filter=T')) return { stdout: '' };
    if (args.includes('--name-only')) return { stdout: 'a\nb.md\0safe.md\0' };
    if (args[2] === 'show') {
      shown.push(args[3].slice('b123456:'.length));
      return { stdout: 'safe content\n' };
    }
    return { stdout: 'diff' };
  };
  assert.equal((await adapter.dispatch({ task: reviewTask, lane, job, exec })).ok, true);
  assert.ok(message.includes('- "a\\nb.md": unsafe path'));
  assert.ok(!message.includes('### a'));
  assert.deepEqual(shown, ['safe.md']);
  assert.ok(message.includes('### safe.md\n```\nsafe content\n```'));
});

test('review context lists type-changed files without reading them', async () => {
  let message;
  const shown = [];
  const adapter = captureReviewMessage((text) => { message = text; });
  const exec = async (_command, args) => {
    if (args.includes('--diff-filter=T')) return { stdout: 'old-link\0new-dir/file\0t\nx.md\0' };
    if (args.includes('--name-only')) return { stdout: 'kept.txt\0' };
    if (args[2] === 'show') {
      shown.push(args[3].slice('b123456:'.length));
      return { stdout: 'kept content\n' };
    }
    return { stdout: 'diff' };
  };
  assert.equal((await adapter.dispatch({ task: reviewTask, lane, job, exec })).ok, true);
  assert.ok(message.includes('## Files not included\n- old-link: type changed\n- new-dir/file: type changed\n- "t\\nx.md": unsafe path'));
  assert.ok(!message.includes('t\nx.md: type changed'));
  assert.ok(!message.includes('t\nx.md'));
  assert.deepEqual(shown, ['kept.txt']);
  assert.ok(!message.includes('### old-link'));
});

test('real Git review context handles a blob larger than the default exec buffer', async (t) => {
  const projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'a2m-a2a-context-'));
  t.after(() => fs.rm(projectRoot, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-C', projectRoot, ...args], { encoding: 'utf8' }).trim();
  git('init', '-q');
  const commit = (message) => {
    git('add', '-A');
    git('-c', 'user.name=A2A Test', '-c', 'user.email=test@example.com',
      '-c', 'commit.gpgSign=false', '-c', 'core.hooksPath=/dev/null', 'commit', '-qm', message);
    return git('rev-parse', 'HEAD');
  };
  const largePath = path.join(projectRoot, 'large.txt');
  const largeContent = 'unchanged line\n'.repeat(80000);
  await fs.writeFile(largePath, largeContent);
  const base = commit('base');
  await fs.appendFile(largePath, 'new line\n');
  const quotedPath = path.join(projectRoot, 'file "with quotes".txt');
  await fs.writeFile(quotedPath, 'content at head\n');
  const head = commit('head');
  await fs.writeFile(quotedPath, 'uncommitted content\n');

  let message;
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://review.example' } },
    fetchImpl: async (url, init) => {
      if (url.pathname === '/.well-known/agent-card.json') {
        return Response.json({ supportedInterfaces: [{ url: 'https://review.example/rpc', protocolBinding: 'JSONRPC' }] });
      }
      message = JSON.parse(init.body).params.message.parts[0].text;
      return Response.json({ result: taskResult('submitted') });
    }
  });
  const review = { ...reviewTask, projectRoot, reviewOf: { ...reviewTask.reviewOf, base, head } };
  for (const exec of [undefined, promisify(execFile)]) {
    assert.equal((await adapter.dispatch({ task: review, lane, job, exec })).ok, true);
    assert.ok(message.includes('### file "with quotes".txt\n```\ncontent at head\n```'));
    assert.ok(message.includes('## Files not included\n- large.txt (1200009 bytes): over 128 KiB'));
    assert.ok(!message.includes('uncommitted content'));
  }
});

test('review dispatch reports Git context failures before making a request', async () => {
  let requests = 0;
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://review.example' } },
    fetchImpl: async () => { requests++; return Response.json({}); }
  });
  for (const failing of ['name-only', 'show', 'type-changed']) {
    const exec = async (_command, args) => {
      if (args.includes('--diff-filter=T')) {
        if (failing === 'type-changed') throw new Error('cannot list type changes');
        return { stdout: '' };
      }
      if (args.includes('--name-only')) {
        if (failing === 'name-only') throw new Error('cannot list changed files');
        return { stdout: 'parser.mjs\0' };
      }
      if (args[2] === 'show') throw new Error('cannot read parser.mjs');
      return { stdout: 'diff' };
    };
    assert.deepEqual(await adapter.dispatch({ task: reviewTask, lane, job, exec }), {
      ok: false, error: 'a2a_context_failed'
    });
  }
  assert.equal(requests, 0);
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
          { name: 'tasks/reviews/report.verdict.json', parts: [{ text: '{"verdict":' }, { text: '"accept"}' }] },
          { name: '../sk-unvalidated-path.md', parts: [{ text: 'sk-fixture1234 private-review-' }, { text: 'token' }] },
          { artifactId: 'unnamed', parts: [{ text: 'no path' }] }
        ] }
      }) });
    }
  });
  const exec = async (_command, args) => ({ stdout: args.includes('--name-only') ? '' : 'é'.repeat(200 * 1024) });
  const dispatched = await adapter.dispatch({ task: reviewTask, lane, exec });
  assert.equal(dispatched.ok, true, 'a diff of exactly 400 KiB is allowed');
  const status = await adapter.status({ ref: dispatched.ref });
  assert.deepEqual(status, {
    state: 'done',
    at: '2026-12-03T05:00:00Z',
    detail: 'Review complete',
    artifacts: [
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

test('reuses the resolved Agent Card for five minutes while resolving each token afresh', async () => {
  let time = 0;
  let token = 0;
  let cards = 0;
  const serviceCalls = [];
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://agent.example', tokenRef: 'ref' } },
    now: () => time,
    resolveToken: () => `rotating-token-${++token}`,
    fetchImpl: async (url, init) => {
      if (url.pathname === '/.well-known/agent-card.json') {
        cards++;
        return Response.json({ supportedInterfaces: [
          { url: `https://agent.example/rpc-${cards}`, protocolBinding: 'JSONRPC', tenant: 'team' }
        ] });
      }
      const { method, params } = JSON.parse(init.body);
      assert.equal(params.tenant, 'team');
      serviceCalls.push([method, url.pathname, init.headers.authorization]);
      return Response.json({ result: taskResult('working') });
    }
  });
  const dispatched = await adapter.dispatch({ task, lane, job });
  assert.equal(dispatched.ok, true);
  for (const pollTime of [2000, 4000, 299999]) {
    time = pollTime;
    assert.equal((await adapter.status({ ref: dispatched.ref })).state, 'running');
  }
  assert.equal(cards, 1);
  assert.equal((await adapter.cancel({ ref: dispatched.ref })).ok, true);
  assert.equal(cards, 1);
  time = 300000;
  assert.equal((await adapter.status({ ref: dispatched.ref })).state, 'running');
  assert.equal(cards, 2);
  assert.deepEqual(serviceCalls, [
    ['SendMessage', '/rpc-1', 'Bearer rotating-token-1'],
    ['GetTask', '/rpc-1', 'Bearer rotating-token-2'],
    ['GetTask', '/rpc-1', 'Bearer rotating-token-3'],
    ['GetTask', '/rpc-1', 'Bearer rotating-token-4'],
    ['CancelTask', '/rpc-1', 'Bearer rotating-token-5'],
    ['GetTask', '/rpc-2', 'Bearer rotating-token-6']
  ]);
});

test('Agent Card cache isolates endpoint names, configured tenants, and adapter instances', async () => {
  const calls = [];
  const options = {
    endpoints: {
      local: { url: 'https://agent.example' },
      other: { url: 'https://agent.example' }
    },
    fetchImpl: async (url) => {
      calls.push(url.pathname);
      if (url.pathname === '/.well-known/agent-card.json') {
        return Response.json({ supportedInterfaces: [
          { url: 'https://agent.example/rpc-a', protocolBinding: 'JSONRPC', tenant: 'a' },
          { url: 'https://agent.example/rpc-b', protocolBinding: 'JSONRPC', tenant: 'b' }
        ] });
      }
      return Response.json({ result: taskResult('working') });
    }
  };
  const adapter = createA2AAdapter(options);
  for (const [client, endpoint, tenant] of [
    [adapter, 'local', 'a'], [adapter, 'local', 'b'], [adapter, 'local', 'a'],
    [adapter, 'other', 'a'], [createA2AAdapter(options), 'local', 'a']
  ]) {
    assert.equal((await client.status({ ref: { id: 'remote', endpoint, tenant } })).state, 'running');
  }
  const card = '/.well-known/agent-card.json';
  assert.deepEqual(calls, [card, '/rpc-a', card, '/rpc-b', '/rpc-a', card, '/rpc-a', card, '/rpc-a']);
});

test('network and protocol failures from a cached service force the next status to rediscover it', async () => {
  for (const error of ['a2a_network', 'a2a_protocol']) {
    const calls = [];
    let cards = 0;
    let shouldFail = false;
    const adapter = createA2AAdapter({
      endpoints: { local: { url: 'https://agent.example' } },
      fetchImpl: async (url) => {
        calls.push(url.pathname);
        if (url.pathname === '/.well-known/agent-card.json') {
          cards++;
          return Response.json({ supportedInterfaces: [
            { url: `https://agent.example/rpc-${cards}`, protocolBinding: 'JSONRPC', tenant: 'team' }
          ] });
        }
        if (shouldFail) {
          if (error === 'a2a_network') throw new Error('connection lost');
          return Response.json({ error: { code: -32001, message: 'stale service' } });
        }
        return Response.json({ result: taskResult('working') });
      }
    });
    const { ref } = await adapter.dispatch({ task, lane, job });
    assert.ok(ref);
    shouldFail = true;
    assert.equal((await adapter.status({ ref })).error, error);
    shouldFail = false;
    assert.equal((await adapter.status({ lane, ref })).state, 'running');
    assert.deepEqual(calls, ['/.well-known/agent-card.json', '/rpc-1', '/rpc-1', '/.well-known/agent-card.json', '/rpc-2']);
  }
});

test('HTTP 404 and 410 from a cached service force rediscovery while 500 keeps the cache', async () => {
  for (const [status, rediscover] of [[404, true], [410, true], [500, false]]) {
    const calls = [];
    let cards = 0;
    let shouldFail = false;
    const adapter = createA2AAdapter({
      endpoints: { local: { url: 'https://agent.example' } },
      fetchImpl: async (url) => {
        calls.push(url.pathname);
        if (url.pathname === '/.well-known/agent-card.json') {
          cards++;
          return Response.json({ supportedInterfaces: [
            { url: `https://agent.example/rpc-${cards}`, protocolBinding: 'JSONRPC' }
          ] });
        }
        if (shouldFail) return Response.json({ message: 'stale service' }, { status });
        return Response.json({ result: taskResult('working') });
      }
    });
    const { ref } = await adapter.dispatch({ task, lane, job });
    assert.ok(ref);
    shouldFail = true;
    assert.equal((await adapter.status({ ref })).error, `a2a_http_${status}`);
    shouldFail = false;
    assert.equal((await adapter.status({ lane, ref })).state, 'running');
    assert.deepEqual(calls, [
      '/.well-known/agent-card.json', '/rpc-1', '/rpc-1',
      ...(rediscover ? ['/.well-known/agent-card.json', '/rpc-2'] : ['/rpc-1'])
    ]);
  }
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

test('redacts the exact token before secret patterns in errors, status and artifacts', async () => {
  const token = 'sk-live0123456789abcd';
  const other = 'sk-other0123456789';
  let mode = 'error';
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://review.example', tokenRef: 'ref' } },
    resolveToken: () => token,
    fetchImpl: async (url, init) => {
      if (url.pathname === '/.well-known/agent-card.json') {
        return Response.json({ supportedInterfaces: [{ url: 'https://review.example/rpc', protocolBinding: 'JSONRPC' }] });
      }
      const { method } = JSON.parse(init.body);
      if (method === 'SendMessage') {
        if (mode === 'error') {
          return Response.json({ error: { code: -32000, message: `auth failed for ${token} and TOKEN=${token}` } });
        }
        return Response.json({ result: taskResult('submitted') });
      }
      return Response.json({ result: taskResult('completed', {
        status: { message: { parts: [{ text: `echo ${token} TOKEN=${token} ${other}` }] } },
        task: { artifacts: [{ artifactId: 'log', parts: [{ text: `log ${token} TOKEN=${token} ${other}` }] }] }
      }) });
    }
  });
  const failed = await adapter.dispatch({ task, lane, job });
  assert.deepEqual(failed, {
    ok: false,
    error: 'a2a_protocol',
    detail: 'auth failed for …redacted… and TOKEN=…redacted…'
  });
  mode = 'ok';
  const dispatched = await adapter.dispatch({ task, lane, job });
  assert.equal(dispatched.ok, true);
  const status = await adapter.status({ lane, ref: dispatched.ref });
  assert.equal(status.detail, 'echo …redacted… TOKEN=…redacted… sk-…6789');
  assert.equal(status.artifacts[0].parts[0].text, 'log …redacted… TOKEN=…redacted… sk-…6789');
  for (const value of [failed, dispatched, status]) {
    const serialized = JSON.stringify(value);
    assert.ok(!serialized.includes(token));
    assert.ok(!serialized.includes('sk-…abcd'));
    assert.ok(!serialized.includes(other));
  }
});

test('redacts a longer secret that starts with the token, including regex metacharacters', async () => {
  const token = 'tok.en+1234/abcd';
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://review.example', tokenRef: 'ref' } },
    resolveToken: () => token,
    fetchImpl: async (url, init) => {
      if (url.pathname === '/.well-known/agent-card.json') {
        return Response.json({ supportedInterfaces: [{ url: 'https://review.example/rpc', protocolBinding: 'JSONRPC' }] });
      }
      const { method } = JSON.parse(init.body);
      assert.equal(method, 'SendMessage');
      return Response.json({ error: { code: -32000, message: `auth failed for ${token}XYZW9876` } });
    }
  });
  const failed = await adapter.dispatch({ task, lane, job });
  assert.equal(failed.ok, false);
  assert.equal(failed.error, 'a2a_protocol');
  assert.ok(failed.detail.includes('…redacted…'));
  assert.ok(!failed.detail.includes(token));
  assert.ok(!failed.detail.includes('XYZW9876'));
  assert.ok(!JSON.stringify(failed).includes(token));
});

test('token redaction stops at non-secret characters and redacts every occurrence', async () => {
  const token = 'boundary-token-value';
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://review.example', tokenRef: 'ref' } },
    resolveToken: () => token,
    fetchImpl: async (url, init) => {
      if (url.pathname === '/.well-known/agent-card.json') {
        return Response.json({ supportedInterfaces: [{ url: 'https://review.example/rpc', protocolBinding: 'JSONRPC' }] });
      }
      const { method } = JSON.parse(init.body);
      assert.equal(method, 'SendMessage');
      return Response.json({ error: { code: -32000, message: `echo ${token} word "${token}" ${token},${token}` } });
    }
  });
  const failed = await adapter.dispatch({ task, lane, job });
  assert.equal(failed.ok, false);
  assert.equal(failed.detail, 'echo …redacted… word "…redacted…" …redacted…,…redacted…');
  assert.ok(!JSON.stringify(failed).includes(token));
});

test('a missing token leaves error detail unchanged', async () => {
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://review.example' } },
    fetchImpl: async (url, init) => {
      if (url.pathname === '/.well-known/agent-card.json') {
        return Response.json({ supportedInterfaces: [{ url: 'https://review.example/rpc', protocolBinding: 'JSONRPC' }] });
      }
      const { method } = JSON.parse(init.body);
      assert.equal(method, 'SendMessage');
      return Response.json({ error: { code: -32000, message: 'plain failure detail' } });
    }
  });
  const failed = await adapter.dispatch({ task, lane, job });
  assert.equal(failed.ok, false);
  assert.equal(failed.detail, 'plain failure detail');
});

test('review artifacts require the verdict and allow an optional legacy report', async () => {
  const reportPath = 'tasks/reviews/sk-abcdef12-review.md';
  const verdictPath = 'tasks/reviews/sk-abcdef12-review.verdict.json';
  const review = { ...reviewTask, reviewOf: { ...reviewTask.reviewOf, reportPath } };
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://review.example' } },
    fetchImpl: async (url, init) => {
      if (url.pathname === '/.well-known/agent-card.json') {
        return Response.json({ supportedInterfaces: [{ url: 'https://review.example/rpc', protocolBinding: 'JSONRPC' }] });
      }
      const { method } = JSON.parse(init.body);
      if (method === 'SendMessage') return Response.json({ result: taskResult('submitted') });
      return Response.json({ result: taskResult('completed', { task: { artifacts: [
        { name: reportPath, parts: [{ text: '# legacy report\n' }] },
        { name: verdictPath, parts: [{ text: '{"verdict":"accept"}' }] },
        { name: 'notes sk-zzzzzzzzzzzz.md', parts: [{ text: 'notes\n' }] }
      ] } }) });
    }
  });
  const exec = async (_command, args) => ({ stdout: args.includes('--name-only') ? '' : 'diff' });
  const dispatched = await adapter.dispatch({ task: review, lane, job, exec });
  assert.equal(dispatched.ok, true);
  const status = await adapter.status({ task: review, lane, ref: dispatched.ref });
  assert.deepEqual(status.artifacts, [
    { path: reportPath, text: '# legacy report\n' },
    { path: verdictPath, text: '{"verdict":"accept"}' },
    { path: 'notes sk-…zzzz.md', text: 'notes\n' }
  ]);
});

test('completed A2A review without a verdict is not returned as an artifact', async () => {
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://review.example' } },
    fetchImpl: async (url, init) => {
      if (url.pathname === '/.well-known/agent-card.json') {
        return Response.json({ supportedInterfaces: [{ url: 'https://review.example/rpc', protocolBinding: 'JSONRPC' }] });
      }
      const { method } = JSON.parse(init.body);
      if (method === 'SendMessage') return Response.json({ result: taskResult('submitted') });
      return Response.json({ result: taskResult('completed', { task: { artifacts: [
        { name: 'tasks/reviews/report.md', parts: [{ text: '# Legacy only\n' }] }
      ] } }) });
    }
  });
  const dispatched = await adapter.dispatch({ task: reviewTask, lane, job, exec: async () => ({ stdout: 'diff' }) });
  assert.equal(dispatched.ok, true);
  assert.deepEqual((await adapter.status({ task: reviewTask, lane, ref: dispatched.ref })).artifacts, []);
});

test('dispatch rejects an oversized brief from stat without reading it', async () => {
  const adapter = createA2AAdapter({
    endpoints: { local: { url: 'https://agent.example' } },
    fetchImpl: async () => assert.fail('an oversized brief must not call A2A')
  });
  const read = async () => assert.fail('an oversized brief must not be read');
  const stat = async () => ({ size: 256 * 1024 + 1 });
  assert.deepEqual(
    await adapter.dispatch({ task: { ...task, brief: '/briefs/large.md', briefText: '' }, lane, read, stat }),
    { ok: false, error: 'a2a_brief_too_large' }
  );
  assert.deepEqual(
    await adapter.dispatch({
      task: { ...task, brief: '/briefs/grew.md', briefText: '' },
      lane,
      read: async () => 'x'.repeat(256 * 1024 + 1),
      stat: async () => ({ size: 1 })
    }),
    { ok: false, error: 'a2a_brief_too_large' }
  );
});

test('review context escapes DEL in unsafe path listings', async () => {
  let message;
  const adapter = captureReviewMessage((text) => { message = text; });
  const exec = async (_command, args) => {
    if (args.includes('--diff-filter=T')) return { stdout: 'del\u007ftype.md\0' };
    if (args.includes('--name-only')) return { stdout: 'del\u007fname.md\0' };
    return { stdout: 'diff' };
  };
  assert.equal((await adapter.dispatch({ task: reviewTask, lane, job, exec })).ok, true);
  assert.ok(message.includes('- "del\\u007fname.md": unsafe path'));
  assert.ok(message.includes('- "del\\u007ftype.md": unsafe path'));
  assert.ok(!message.includes('\u007f'));
});

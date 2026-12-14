import test from 'node:test';
import assert from 'node:assert/strict';
import childProcess, { execFileSync, spawnSync } from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAdapter, listAdapters, registerAdapter } from '../src/runtime-adapter.mjs';
import { workerScope, resetWorkerScopeProbeCache } from '../src/runtimes/agent-dispatch.mjs';
import { createAssessor, defaultDispatch } from '../src/assessment.mjs';
import { saveProviderKey } from '../src/provider-vault.mjs';
import { readPinnedRoles } from './helpers/pinned-roles.mjs';
import { okBriefCommitted } from './helpers/brief-committed.mjs';
const createTestAssessor = (overrides = {}) => createAssessor({ briefCommitted: okBriefCommitted, ...overrides });

test('agent-dispatch is the built-in default runtime', () => {
  const adapter = getAdapter({});
  assert.equal(adapter.id, 'agent-dispatch');
  assert.equal(getAdapter(), adapter);
  assert.equal(getAdapter({ runtime: 'agent-dispatch' }), adapter);
  assert.equal(adapter.dispatch, defaultDispatch);
  assert.ok(listAdapters().includes('agent-dispatch'));
});

test('A2A registration is opt-in and uses only the provider vault for its token', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-runtime-config-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const stateDir = path.join(root, 'state');
  const file = path.join(root, 'runtimes.json');
  const tokenRef = 'review-token';
  const token = 'vault-test-token';
  const run = (code) => execFileSync(process.execPath, ['--input-type=module', '-e', code], {
    env: {
      ...process.env,
      AGENT2MIND_DATA: root,
      AGENT2MIND_STATE: stateDir,
      [tokenRef]: 'wrong-env-token',
      A2A_TEST_TOKEN: 'wrong-env-token'
    },
    encoding: 'utf8'
  });
  const runtimeUrl = JSON.stringify(new URL('../src/runtime-adapter.mjs', import.meta.url).href);
  const imports = `
    import assert from 'node:assert/strict';
    import { loadA2AConfig } from ${JSON.stringify(new URL('../src/runtimes/a2a.mjs', import.meta.url).href)};
  `;
  assert.equal(run(`${imports}
    const { listAdapters } = await import(${runtimeUrl});
    assert.equal(loadA2AConfig(), null);
    assert.ok(!listAdapters().includes('a2a'));
  `), '');

  const endpoints = { review: { url: 'https://review.example', tokenRef, envKey: 'A2A_TEST_TOKEN' } };
  fs.writeFileSync(file, JSON.stringify({ endpoints }));
  const dispatch = `${imports}
    const auth = [];
    globalThis.fetch = async (url, init) => {
      auth.push(init.headers.authorization);
      return Response.json(url.pathname === '/.well-known/agent-card.json'
        ? { supportedInterfaces: [{ url: 'https://review.example/rpc', protocolBinding: 'JSONRPC' }] }
        : { result: { id: 'remote-review' } });
    };
    const { getAdapter, listAdapters } = await import(${runtimeUrl});
    assert.deepEqual(loadA2AConfig({ file: ${JSON.stringify(file)} }), { endpoints: ${JSON.stringify(endpoints)} });
    assert.ok(listAdapters().includes('a2a'));
    const { ok, ref } = await getAdapter({ runtime: 'a2a' }).dispatch({
      task: { id: 'local-review', objective: 'Review the change', briefText: 'Check the diff.' },
      lane: { a2a: 'review' }
    });
  `;
  assert.equal(run(`${dispatch}
    assert.equal(ok, false);
    assert.deepEqual(auth, []);
  `), '');
  saveProviderKey(tokenRef, token, { stateDir });
  assert.equal(run(`${dispatch}
    assert.equal(ok, true);
    assert.deepEqual(ref, { id: 'remote-review', endpoint: 'review' });
    assert.deepEqual(auth, [${JSON.stringify(`Bearer ${token}`)}, ${JSON.stringify(`Bearer ${token}`)}]);
  `), '');
});

test('invalid A2A configuration is reported once without preventing registry startup', (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-runtime-invalid-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'runtimes.json');
  const runtimeUrl = JSON.stringify(new URL('../src/runtime-adapter.mjs', import.meta.url).href);
  const a2aUrl = JSON.stringify(new URL('../src/runtimes/a2a.mjs', import.meta.url).href);
  const run = (source) => spawnSync(process.execPath, ['--input-type=module', '-e', `
    import assert from 'node:assert/strict';
    ${source}
  `], { env: { ...process.env, AGENT2MIND_DATA: root }, encoding: 'utf8' });

  for (const [contents, code, message] of [
    ['{"token": CONFIG_CONTENT_MUST_STAY_PRIVATE}', 'invalid', 'invalid JSON'],
    ['{}', 'invalid', 'endpoints must be an object'],
    ['{"endpoints":[]}', 'invalid', 'endpoints must be an object'],
    [null, 'EISDIR', 'EISDIR']
  ]) {
    if (contents === null) {
      fs.unlinkSync(file);
      fs.mkdirSync(file);
    } else {
      fs.writeFileSync(file, contents);
    }

    const load = run(`
      import { loadA2AConfig } from ${a2aUrl};
      assert.equal(loadA2AConfig(), null);
    `);
    assert.equal(load.status, 0, load.stderr);
    assert.equal(load.stderr, `a2a: data/runtimes.json ignored (${code})\n`);

    const registry = run(`
      import { listAdapters } from ${runtimeUrl};
      assert.deepEqual(listAdapters(), ['agent-dispatch']);
    `);
    assert.equal(registry.status, 0, registry.stderr);
    assert.equal(registry.stderr, `a2a runtime disabled: data/runtimes.json is invalid (${message})\n`);
  }
});

test('registerAdapter rejects a missing id or method and duplicate ids', () => {
  const adapter = { id: 'invalid', dispatch() {}, async status() {}, async cancel() {} };
  for (const key of Object.keys(adapter)) {
    const incomplete = { ...adapter };
    delete incomplete[key];
    assert.throws(() => registerAdapter(incomplete), { message: key === 'id'
      ? 'runtime adapter requires an id'
      : `runtime adapter invalid requires ${key}()` });
  }
  const builtIn = getAdapter();
  assert.throws(() => registerAdapter({ ...builtIn }), { message: 'duplicate_runtime:agent-dispatch' });
  assert.equal(getAdapter(), builtIn);
});

test('assessment dispatch invokes the registered runtime with the supplied executor', async () => {
  const execDispatch = async () => ({ stdout: 'accepted' });
  const adapter = {
    id: 'test-runtime',
    async dispatch({ task, lane, job, exec }) {
      assert.equal(task.id, 'test-task');
      assert.equal(lane.runtime, 'test-runtime');
      assert.equal(job.id, 'asm-test');
      assert.equal(exec, execDispatch);
      return { ok: true, ref: 'test-ref' };
    },
    async status() { return null; },
    async cancel() { return { ok: true }; }
  };
  registerAdapter(adapter);
  assert.equal(getAdapter({ runtime: adapter.id }), adapter);
  assert.ok(listAdapters().includes(adapter.id));
  const assessor = createTestAssessor({ readRoles: readPinnedRoles, execDispatch });
  const result = await assessor.deps.dispatch({
    task: { id: 'test-task' }, lane: { runtime: adapter.id }, job: { id: 'asm-test' }
  });
  assert.deepEqual(result, { ok: true, ref: 'test-ref' });
});

test('assessment dispatch reports an unknown runtime without spawning', async () => {
  const lane = { agent: 'codex', runtime: 'nope' };
  assert.throws(() => getAdapter(lane), { message: 'unknown_runtime:nope' });
  const assessor = createTestAssessor({ readRoles: readPinnedRoles, execDispatch: async () => assert.fail('dispatcher must not spawn') });
  const result = await assessor.deps.dispatch({ task: { id: 'test-task' }, lane, job: { id: 'asm-test' } });
  assert.deepEqual(result, { ok: false, error: 'unknown_runtime', detail: 'unknown_runtime:nope' });
});

test('agent-dispatch preserves the launcher argv and assessment environment', async (t) => {
  resetWorkerScopeProbeCache();
  t.after(() => resetWorkerScopeProbeCache());
  const task = {
    id: 'Parser Update', projectRoot: '/tmp/project', brief: '/tmp/project/tasks/parser.md',
    base: 'main', timeout: '45m'
  };
  const lane = { agent: 'codex' };
  const job = { id: 'asm-test', run: 2 };
  const branch = 'agent/codex/parser-update-run-2';
  const now = () => 1700000000000;
  const bin = fileURLToPath(new URL('../bin/agent-project', import.meta.url));
  const innerArgs = [bin, '--project', task.projectRoot, '--agent', 'codex', '--brief', task.brief,
    '--branch', branch, '--bg', '--base', 'main', '--timeout', '45m'];
  const scope = workerScope({ branch, job, now });
  let dispatchedUnit = null;
  const result = await getAdapter(lane).dispatch({
    task, lane, job, now,
    ...(scope ? { probeCache: new Map() } : {}),
    exec: async (command, args, options) => {
      if (scope) {
        assert.equal(command, 'systemd-run');
        if (args.at(-1) === 'true') return { stdout: '' };
        const unitIndex = args.indexOf('--unit');
        assert.notEqual(unitIndex, -1);
        dispatchedUnit = args[unitIndex + 1];
        assert.match(dispatchedUnit, /^a2m-worker-agent-codex-parser-update-run-2-2-[0-9a-f]{8}\.scope$/);
        assert.deepEqual(args, ['--user', '--scope', '--quiet', '--collect', '--unit', dispatchedUnit, '--', process.execPath, ...innerArgs]);
        assert.deepEqual(options, { encoding: 'utf8', timeout: 120000, env: { ...process.env, ...scope.env, A2M_ASSESSMENT_ID: 'asm-test' } });
      } else {
        assert.equal(command, process.execPath);
        assert.deepEqual(args, innerArgs);
        assert.deepEqual(options, { encoding: 'utf8', timeout: 120000, env: { ...process.env, A2M_ASSESSMENT_ID: 'asm-test' } });
      }
      return { stdout: 'accepted\n' };
    }
  });
  assert.deepEqual(result, { ok: true, branch, detail: 'accepted', ...(scope && { scope: dispatchedUnit }) });
});

test('agent-dispatch launches both runners from the continuation branch', async (t) => {
  const task = {
    id: 'parser-update', projectRoot: '/tmp/project', brief: '/tmp/project/tasks/parser.md',
    base: 'main', continueFrom: 'agent/codex/parser-update'
  };
  const lane = { agent: 'codex' };
  const job = { id: 'asm-test', run: 2 };
  const launches = [];
  t.mock.method(childProcess, 'spawnSync', (_command, args) => {
    launches.push(args);
    return { status: 0 };
  });
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });

  assert.equal(defaultDispatch({ task, lane, job, scope: null }).ok, true);
  const asyncResult = await defaultDispatch({ task, lane, job, scope: null, exec: async (_command, args) => {
    launches.push(args);
    return {};
  } });
  assert.equal(asyncResult.ok, true);
  assert.deepEqual(launches.map((args) => args.slice(-2)), [
    ['--base', task.continueFrom], ['--base', task.continueFrom]
  ]);
});

test('agent-dispatch refuses an option-looking continuation before launching', async () => {
  const result = await defaultDispatch({
    task: { id: 'parser-update', base: 'main', continueFrom: '--foo' }, lane: { agent: 'codex' },
    job: { id: 'asm-test', run: 2 }, scope: null, exec: async () => assert.fail('dispatcher must not spawn')
  });
  assert.equal(result.error, 'invalid_dispatch_args');
  assert.match(result.detail, /"--foo" is not a plain git ref/);
});

test('agent-dispatch status reads the existing run status for the branch', async (t) => {
  const projectRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-runtime-status-'));
  t.after(() => fs.rmSync(projectRoot, { recursive: true, force: true }));
  fs.writeFileSync(path.join(projectRoot, '.agent-status'), 'state=running');
  const branch = 'agent/codex/test-task';
  const result = await getAdapter().status({ task: { projectRoot }, branch, exec: async (command, args) => {
    assert.equal(command, 'git');
    assert.deepEqual(args, ['-C', projectRoot, 'worktree', 'list', '--porcelain', '-z']);
    return { stdout: `worktree ${projectRoot}\0branch refs/heads/${branch}\0\0` };
  } });
  assert.deepEqual(result, { state: 'running', exit: null, commits: null, finished: null, logTail: '' });
});

test('agent-dispatch cancel reports that cancellation is unsupported', async () => {
  assert.deepEqual(await getAdapter().cancel({}), {
    ok: false, error: 'not_supported', detail: 'agent-dispatch has no cancel; use agent-dispatch clean'
  });
});

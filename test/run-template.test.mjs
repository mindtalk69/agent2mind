import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-run-template-'));
const registry = path.join(dir, 'agents.json');
const dispatcher = path.join(dir, 'agent-dispatch');
const envFile = path.join(dir, 'env.sh');
Object.assign(process.env, {
  HOME: dir, AGENT2MIND_AGENT_HOME: dir, AGENT2MIND_DATA: dir,
  AGENT2MIND_STATE: dir, AGENT2MIND_DISPATCH: dispatcher, AGENT2MIND_PROJECT_ROOTS: dir
});
fs.writeFileSync(registry, JSON.stringify({ agents: [{ id: 'codex', bin: 'codex' }] }));
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));

const agents = await import('../src/agents.mjs');
const { envFileContent } = await import('../src/strategy.mjs');
const scan = await import('../src/scan.mjs');
const { verifyAgent } = await import('../src/verify.mjs');

const branches = 'run_agent() {\n  case $agent in\n    codex) ;;\n    copilot) ;;\n  esac\n}\n';
const whitelist = 'cmd_run() {\n  case $agent in codex|copilot) ;; *) die "unknown agent";; esac\n}\n';
const generic = branches + 'run_template() {\n  :\n}\n';
const kiloRun = ['kilocode', 'run', '--auto'];
const kiloStrategy = { id: 'kilocode', enabled: true, model: 'vendor/model', modelFlag: '--model', extraFlags: '--quiet' };
const check = (out, id) => out.checks.find((c) => c.id === id);

test('registration rejects invalid templates and keeps an owner-only backup', () => {
  for (const run of [
    ['demo', '$(x)'], ['demo', 'run;'], ['other', 'run'], [], 'demo run',
    ['demo', 1], Array(9).fill('demo')
  ]) {
    assert.throws(() => agents.addAgent({ id: 'demo', headless: { run } }), /headless.*run/);
  }
  const before = fs.readFileSync(registry, 'utf8');
  const added = agents.addAgent({ id: 'demo', headless: {
    run: ['demo', 'run', 'provider/model'], test: { ok: true }
  } });
  assert.deepEqual(added.headless.run, ['demo', 'run', 'provider/model']);
  assert.equal(added.headless.test, undefined, 'only a recorded live test can enable dispatch');
  const [name] = fs.readdirSync(dir).filter((file) => file.startsWith('agents.json.agent2mind.bak.'));
  assert.ok(name, 'agents.json has a neighboring backup');
  assert.equal(fs.readFileSync(path.join(dir, name), 'utf8'), before);
  assert.equal(fs.statSync(path.join(dir, name)).mode & 0o777, 0o600);
});

test('dispatcher detection prefers cmd_run and limits its fallback to run_agent', () => {
  const unrelated = 'cmd_other() {\n  case $x in\n    demo) ;;\n  esac\n}\n';
  const withAdditionalBranch = branches.replace('    copilot) ;;', '    copilot) ;;\n    demo) ;;');
  assert.deepEqual(scan.dispatcherBranches(withAdditionalBranch + whitelist), {
    ids: new Set(['codex', 'copilot']), generic: false
  });
  assert.deepEqual(scan.dispatcherBranches(generic + unrelated), {
    ids: new Set(['codex', 'copilot']), generic: true
  });
  const installed = '/usr/local/bin/agent-dispatch';
  if (fs.existsSync(installed)) {
    const raw = fs.readFileSync(installed, 'utf8');
    const detected = scan.dispatcherBranches(raw);
    assert.ok(detected.ids.has('codex'));
    assert.ok(detected.ids.has('copilot'));
    assert.equal(detected.generic, raw.includes('run_template()'));
  }
});

test('probeBin captures stderr help on success and both streams on failure', () => {
  const bin = path.join(dir, '.local', 'bin', 'a2m-help-fixture');
  fs.mkdirSync(path.dirname(bin), { recursive: true });
  fs.writeFileSync(bin, `#!/bin/sh
case "$*" in
  '--version') echo '1.0.0' ;;
  'run --help') echo '--auto --model' >&2 ;;
  '--help') echo 'Usage:'; echo '--model' >&2; exit 1 ;;
  *) exit 2 ;;
esac
`, { mode: 0o755 });

  const probe = scan.probeBin('a2m-help-fixture', { helpArgs: ['run', '--help'] });
  assert.equal(probe.help, '--auto --model\n');
  assert.equal(probe.modelFlag, '--model');
  assert.equal(scan.probeBin('a2m-help-fixture').help, 'Usage:\n--model\n');
});

test('scan preserves registry dispatchability for manual agents with a missing or empty dispatcher', (t) => {
  const manual = agents.addAgent({ id: 'manual-runner', headless: { run: ['manual-runner', 'run'] } });
  const disabled = agents.addAgent({ id: 'disabled-runner', dispatchable: false });
  t.after(() => fs.rmSync(dispatcher, { force: true }));

  for (const contents of [null, '']) {
    if (contents === null) fs.rmSync(dispatcher, { force: true });
    else fs.writeFileSync(dispatcher, contents);

    const scanned = scan.scanAgents();
    for (const registered of [manual, disabled]) {
      const agent = scanned.find((a) => a.id === registered.id);
      assert.equal(agent.dispatchable, registered.dispatchable);
      assert.equal(agent.dispatchVia, 'unknown');
    }
  }
});

test('Verify warns when the dispatcher file is missing', () => {
  const agent = { id: 'manual-runner', bin: 'manual-runner', binPath: '/fixture/manual-runner', ready: true };
  const probe = { found: true, version: '1.0.0' };
  const out = verifyAgent(agent, { probe, orcaId: 'manual-runner' });
  assert.equal(check(out, 'dispatcher').status, 'warn');
  assert.equal(out.ok, true);
});

test('env.sh rewrites managed run defaults and omits built-in, disabled and unsafe templates', (t) => {
  fs.writeFileSync(dispatcher, branches + whitelist);
  fs.writeFileSync(envFile, 'export A2M_RUN_KILOCODE="old"\nexport A2M_RUN_REMOVED="old"\nexport OPERATOR_TOKEN="kept"\n');
  t.after(() => fs.rmSync(envFile, { force: true }));
  agents.addAgent({ id: 'kilocode' });
  agents.byId('codex').headless = { run: ['codex', 'exec'] };
  agents.byId('demo').headless.run = ['demo', '$(x)']; // simulate a hand-edited registry
  const output = envFileContent({ agents: [kiloStrategy, { id: 'codex', enabled: true }, { id: 'demo', enabled: true }] });
  assert.match(output, /^export A2M_RUN_KILOCODE="\$\{A2M_RUN_KILOCODE-kilocode run --auto\}"$/m);
  assert.match(output, /^export OPERATOR_TOKEN="kept"$/m);
  assert.match(output, /^# A2M_RUN_DEMO left out:/m);
  assert.doesNotMatch(output, /^export A2M_RUN_(?:CODEX|DEMO|REMOVED)=|="old"/m);
  assert.doesNotMatch(envFileContent({ agents: [{ ...kiloStrategy, enabled: false }] }), /^export A2M_RUN_KILOCODE=/m);
  delete agents.byId('codex').headless;
  agents.byId('demo').headless.run = ['demo', 'run'];
});

test('scan requires a passing recorded test and a generic dispatcher for run templates', () => {
  const get = (id) => scan.scanAgents().find((a) => a.id === id);
  fs.writeFileSync(dispatcher, generic);
  assert.equal(get('codex').dispatchVia, 'branch');
  assert.equal(get('kilocode').dispatchable, false);
  assert.equal(get('kilocode').dispatchVia, null);
  assert.deepEqual(get('kilocode').runTemplate, kiloRun);

  const at = '2026-11-29T07:00:00.000Z';
  agents.recordHeadlessTest('kilocode', { ok: true, at, output: 'OK'.repeat(150) });
  assert.equal(get('kilocode').dispatchable, true);
  assert.equal(get('kilocode').dispatchVia, 'template');
  assert.deepEqual(get('kilocode').headless.test, { ok: true, at, output: 'OK'.repeat(100) });
  fs.writeFileSync(dispatcher, branches);
  assert.equal(get('kilocode').dispatchable, false);

  agents.addAgent({ id: 'copilot', dispatchable: false });
  assert.equal(get('copilot').dispatchable, false);
  assert.equal(get('copilot').dispatchVia, null);
});

test('Verify checks generic wiring before a live test has passed', () => {
  const agent = { id: 'kilocode', bin: 'kilocode', binPath: '/fixture/kilocode', ready: true, flag: '--model', dispatchable: false };
  const probe = { found: true, version: '7.8.40', modelFlag: '--model', help: '--model --auto' };
  const options = { strategy: kiloStrategy, probe };
  const missing = verifyAgent(agent, { ...options, dispatcher: branches });
  assert.equal(check(missing, 'dispatcher').status, 'fail');
  const commands = missing.manual.find((m) => m.id === 'dispatcher').commands;
  assert.ok(commands.includes('node tools/patch-dispatcher.mjs --agent generic --out ~/agent-dispatch.new'));
  assert.ok(commands.some((line) => line.startsWith('sudo install ')));
  assert.ok(commands.every((line) => !line.startsWith('sudoedit')));
  const wired = verifyAgent(agent, { ...options, dispatcher: generic });
  assert.equal(check(wired, 'dispatcher').status, 'pass');
  assert.match(check(wired, 'dispatcher').detail, /A2M_RUN_KILOCODE/);
  assert.equal(check(wired, 'live'), undefined);
});

test('Verify runs the template and composed flags as argv in a temporary directory', () => {
  const agent = { id: 'kilocode', bin: 'kilocode', binPath: '/fixture/kilocode', ready: true, flag: '--model' };
  const options = {
    strategy: kiloStrategy, dispatcher: generic, live: true,
    probe: { found: true, version: '7.8.40', modelFlag: '--model', help: '--model --auto' }
  };
  let invocation;
  const ok = verifyAgent(agent, { ...options, runLive: (bin, args, options) => {
    invocation = { bin, args, options, empty: fs.readdirSync(options.cwd).length === 0 };
    return 'OK\n';
  } });
  assert.equal(check(ok, 'live').status, 'pass');
  assert.equal(invocation.bin, 'kilocode');
  assert.deepEqual(invocation.args, ['run', '--auto', '--model', 'vendor/model', '--quiet', 'Reply with exactly: OK']);
  assert.deepEqual(invocation.options, { cwd: invocation.options.cwd, timeout: 120000, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' });
  assert.ok(invocation.empty);
  assert.equal(fs.existsSync(invocation.options.cwd), false);

  let failedCwd;
  const error = verifyAgent(agent, { ...options, runLive: (bin, args, { cwd }) => {
    failedCwd = cwd;
    throw Object.assign(new Error('exited with status 1'), { stdout: 'OK' });
  } });
  assert.equal(check(error, 'live').status, 'fail');
  assert.equal(fs.existsSync(failedCwd), false);
  assert.equal(check(verifyAgent(agent, { ...options, runLive: () => 'other response' }), 'live').status, 'fail');
});

test('default live Verify sources env.sh and passes template arguments literally', (t) => {
  const bin = path.join(dir, 'live fixture');
  fs.writeFileSync(envFile, 'export A2M_TEST_LIVE_ENV=sourced\n');
  t.after(() => fs.rmSync(envFile, { force: true }));
  fs.writeFileSync(bin, `#!/bin/sh
if [ "$A2M_TEST_LIVE_ENV" = sourced ] && [ "$#" -eq 2 ] &&
    [ "$1" = '$(touch x)' ] && [ "$2" = 'Reply with exactly: OK' ] && [ ! -e x ]; then
  echo 'OK'
else
  echo 'fixture environment or arguments did not match'
fi
`, { mode: 0o755 });
  const agent = { id: 'demo', bin, binPath: bin, ready: true, headless: { run: [bin, '$(touch x)'] } };
  const out = verifyAgent(agent, { dispatcher: generic, live: true, probe: { found: true } });
  assert.equal(check(out, 'live').status, 'pass', check(out, 'live').output);
});

test('POST Verify records only explicitly requested live checks and refreshes dispatchability', async () => {
  const home = fs.mkdtempSync(path.join(dir, 'server-'));
  const bin = path.join(home, 'kilocode');
  fs.writeFileSync(bin, `#!/bin/sh
case "$*" in
  '--version') echo '7.8.40' ;;
  'run --help') echo '--auto --model' ;;
  'run --auto --model vendor/model --quiet Reply with exactly: OK') echo 'OK' ;;
  *) exit 1 ;;
esac
`, { mode: 0o755 });
  const serverRegistry = path.join(home, 'agents.json');
  fs.writeFileSync(serverRegistry, JSON.stringify({ agents: [{ id: 'kilocode', bin: 'kilocode', flag: '--model' }] }));
  fs.writeFileSync(path.join(home, 'strategy.json'), JSON.stringify({ agents: [kiloStrategy], projects: {} }));
  fs.writeFileSync(dispatcher, generic);
  const fixture = path.join(home, 'verify-route.mjs');
  const server = new URL('../src/server.mjs', import.meta.url).href;
  fs.writeFileSync(fixture, `await (${exerciseVerifyRoute})(${JSON.stringify(server)})`);
  await promisify(execFile)(process.execPath, [fixture], {
    timeout: 20_000,
    env: {
      ...process.env, HOME: home, AGENT2MIND_AGENT_HOME: home, AGENT2MIND_DATA: home,
      AGENT2MIND_STATE: home, AGENT2MIND_PROJECT_ROOTS: home, PATH: `${home}:/usr/bin:/bin`,
      HOST: '127.0.0.1', PORT: '0', A2M_TOKEN: '', NODE_ENV: 'test',
      A2M_FLEET_AUDIT: 'off', A2M_ASSESSMENTS: 'off', A2M_GEO_REFRESH: 'off', A2M_CAPABILITY_REGISTRY: 'off'
    }
  });
});

async function exerciseVerifyRoute(server) {
  const { default: assert } = await import('node:assert/strict');
  const { default: fs } = await import('node:fs');
  const { default: http } = await import('node:http');
  const { Readable } = await import('node:stream');
  globalThis.fetch = async () => { throw new Error('network disabled in test'); };

  let route;
  http.createServer = (handle) => {
    route = handle;
    return { listen() {} };
  };
  await import(server);

  async function request(url, payload, method = 'GET') {
    const chunks = payload === undefined ? [] : [Buffer.from(JSON.stringify(payload))];
    const req = Object.assign(Readable.from(chunks), { url, method, headers: {}, socket: { remoteAddress: '127.0.0.1' } });
    let status;
    let result;
    await route(req, {
      setHeader() {},
      writeHead(code) { status = code; },
      end(data) { result = JSON.parse(data); }
    });
    assert.equal(status, 200, JSON.stringify(result));
    return result;
  }
  const send = (payload) => request('/api/agents/kilocode/verify', payload, 'POST');
  const state = async () => (await request('/api/state')).scan.agents.find((a) => a.id === 'kilocode');
  const stored = () => JSON.parse(fs.readFileSync(process.env.HOME + '/agents.json', 'utf8')).agents[0].headless?.test;
  const liveCheck = (out) => out.checks.find((c) => c.id === 'live');

  assert.equal((await state()).dispatchable, false);
  assert.equal(liveCheck(await send()), undefined);
  assert.equal(stored(), undefined);
  const live = await send({ live: true });
  assert.equal(liveCheck(live).status, 'pass');
  assert.deepEqual(stored(), { ok: true, at: live.checkedAt, output: 'OK\n' });
  assert.equal((await state()).dispatchVia, 'template');

  fs.writeFileSync(process.env.HOME + '/kilocode', '#!/bin/sh\nexit 1\n');
  const failure = await send({ live: true });
  assert.equal(liveCheck(failure).status, 'fail');
  assert.equal(stored().ok, false);
  assert.equal((await state()).dispatchable, false);
}

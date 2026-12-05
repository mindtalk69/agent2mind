import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyAgent } from '../src/verify.mjs';

const agent = (over = {}) => ({
  id: 'demo', bin: 'demo', ready: true, binPath: '/opt/demo', flag: '--model',
  flagVerified: true, advertised: ['model-a'], models: ['model-a'], model: { value: 'model-a' },
  dispatchable: true, ...over
});
const strategy = (model = 'model-a') => ({ model });
const probe = { found: true, path: '/opt/demo', modelFlag: '--model', version: '1.0.0' };
const dispatcher = '  demo) need demo; demo ${DEMO_FLAGS:-} "$prompt" ;;\n';

test('verify passes static checks for a wired agent', () => {
  const out = verifyAgent(agent(), { strategy: strategy(), probe, dispatcher, orcaId: 'demo' });
  assert.equal(out.ok, true);
  assert.equal(out.status, 'ready');
  assert.equal(out.checks.find((c) => c.id === 'model').status, 'pass');
  assert.equal(out.checks.find((c) => c.id === 'dispatcher').status, 'pass');
  assert.equal(out.manual.length, 0);
});

test('an unadvertised model is blocking and gives a copyable step', () => {
  const out = verifyAgent(agent(), { strategy: strategy('model-b'), probe, dispatcher, orcaId: 'demo' });
  assert.equal(out.ok, false);
  assert.equal(out.status, 'blocked');
  assert.equal(out.checks.find((c) => c.id === 'model').status, 'fail');
  assert.ok(out.manual.some((m) => m.id === 'model' && m.commands.length));
});

test('a missing binary is blocking and never invokes the probe', () => {
  let probed = false;
  const out = verifyAgent(agent({ ready: false, binPath: null }), {
    strategy: strategy(), dispatcher, orcaId: 'demo',
    probe: () => { probed = true; return probe; }
  });
  assert.equal(probed, false);
  assert.equal(out.ok, false);
  assert.equal(out.checks.find((c) => c.id === 'binary').status, 'fail');
  assert.ok(out.manual.some((m) => m.id === 'install'));
});

test('a missing dispatcher branch is blocking', () => {
  const out = verifyAgent(agent(), { strategy: strategy(), probe, dispatcher: '', orcaId: 'demo' });
  assert.equal(out.ok, false);
  assert.equal(out.checks.find((c) => c.id === 'dispatcher').status, 'fail');
  assert.ok(out.manual.some((m) => m.id === 'dispatcher'));
});

test('a flagless vendor-managed agent skips model checks', () => {
  const out = verifyAgent(agent({ flag: '', advertised: [], model: { value: null } }), {
    strategy: { model: '' }, probe: { ...probe, modelFlag: null }, dispatcher, orcaId: 'demo'
  });
  assert.equal(out.checks.find((c) => c.id === 'model').status, 'skip');
  assert.equal(out.checks.find((c) => c.id === 'flag').status, 'skip');
});

test('goose checks its documented headless subcommand, not top-level help', () => {
  const out = verifyAgent(agent({ id: 'goose', bin: 'goose', advertised: ['model-a'] }), {
    strategy: strategy(),
    probe: { found: true, path: '/opt/goose', modelFlag: '--model', version: '1.57', help: 'Usage: goose run --no-session -t --text' },
    dispatcher: '  goose) need goose; goose run ${GOOSE_FLAGS:-} -t "$prompt" ;;\n',
    orcaId: 'goose'
  });
  const headless = out.checks.find((c) => c.id === 'headless');
  assert.equal(headless.status, 'pass');
  assert.match(headless.detail, /goose run --no-session/);
});

test('a headless contract with missing flags is blocking and gives the docs command', () => {
  const out = verifyAgent(agent({ id: 'goose', bin: 'goose' }), {
    strategy: strategy(),
    probe: { found: true, path: '/opt/goose', modelFlag: '--model', version: '1.57', help: 'Usage: goose run --help' },
    dispatcher: '  goose) need goose; goose ${GOOSE_FLAGS:-} "$prompt" ;;\n',
    orcaId: 'goose'
  });
  assert.equal(out.checks.find((c) => c.id === 'headless').status, 'fail');
  const step = out.manual.find((m) => m.id === 'headless');
  assert.ok(step);
  assert.ok(step.commands.some((c) => c.includes('goose-docs.ai')));
});

test('a dispatcher branch that ignores its flags variable is a warning with a step', () => {
  const out = verifyAgent(agent({ id: 'goose', bin: 'goose' }), {
    strategy: strategy(),
    probe: { found: true, path: '/opt/goose', modelFlag: '--model', version: '1.57', help: 'goose run --no-session -t --text' },
    dispatcher: '  goose) need goose; goose run -t "$prompt" ;;\n',
    orcaId: 'goose'
  });
  const check = out.checks.find((c) => c.id === 'dispatcher-flags');
  assert.equal(check.status, 'warn');
  assert.match(check.detail, /GOOSE_FLAGS/);
  assert.equal(out.ok, true);
  assert.equal(out.status, 'needs_attention');
  const step = out.manual.find((m) => m.id === 'dispatcher-flags');
  assert.ok(step.commands.some((c) => c.includes('GOOSE_FLAGS')));
});

test('a dispatcher branch that passes its flags variable is a pass', () => {
  const out = verifyAgent(agent({ id: 'goose', bin: 'goose' }), {
    strategy: strategy(),
    probe: { found: true, path: '/opt/goose', modelFlag: '--model', version: '1.57', help: 'goose run --no-session -t --text' },
    dispatcher: '  goose) need goose; goose run ${GOOSE_FLAGS:-} -t "$prompt" ;;\n',
    orcaId: 'goose'
  });
  assert.equal(out.checks.find((c) => c.id === 'dispatcher-flags').status, 'pass');
});

test('unverified headless research is surfaced on the card and in Verify', () => {
  const out = verifyAgent(agent({ research: { status: 'unverified', source: 'context7', error: 'no headless command extracted', docs: 'https://example.test/docs' } }), {
    strategy: strategy(), probe, dispatcher, orcaId: 'demo'
  });
  assert.equal(out.checks.find((c) => c.id === 'research').status, 'warn');
  const step = out.manual.find((m) => m.id === 'research');
  assert.ok(step);
  assert.ok(step.commands.some((c) => c.includes('example.test')));
});

test("grok's curated headless contract matches the dispatcher invocation", () => {
  const out = verifyAgent(agent({ id: 'grok', bin: 'grok', advertised: ['grok-4.7'], model: { value: 'grok-4.7' } }), {
    strategy: strategy('grok-4.7'),
    probe: {
      found: true, path: '/opt/grok', modelFlag: '--model', version: 'grok 1.0.62',
      // `grok agent` is the ACP server; `-p/--single` is the one-shot prompt dispatch uses.
      help: '  -p, --single <PROMPT>  Single-turn prompt\n  --output-format <FORMAT>  Output format for headless mode\n  --agent <NAME>  Agent name or definition file path'
    },
    dispatcher: '  grok) need grok; grok ${GROK_FLAGS:---always-approve} -p "$prompt" </dev/null ;;\n',
    orcaId: 'grok'
  });
  const headless = out.checks.find((c) => c.id === 'headless');
  assert.equal(headless.status, 'pass');
  assert.match(headless.detail, /grok --always-approve -p/);
});

test('a grok build without --single is a blocking headless gap', () => {
  const out = verifyAgent(agent({ id: 'grok', bin: 'grok', advertised: ['grok-4.7'], model: { value: 'grok-4.7' } }), {
    strategy: strategy('grok-4.7'),
    probe: { found: true, path: '/opt/grok', modelFlag: '--model', version: 'grok 1.0.62', help: 'Usage: grok [OPTIONS]' },
    dispatcher: '  grok) need grok; grok ${GROK_FLAGS:---always-approve} -p "$prompt" </dev/null ;;\n',
    orcaId: 'grok'
  });
  assert.equal(out.checks.find((c) => c.id === 'headless').status, 'fail');
});

const a2aAgent = (over = {}) => ({
  id: 'adk-pilot', runtime: 'a2a', a2a: 'adk-pilot', bin: null, binPath: null,
  ready: true, dispatchable: true, dispatchVia: 'a2a', flag: '--model', flagVerified: false,
  advertised: ['gemini-4-hydrogen'], models: ['gemini-4-hydrogen'], model: { value: 'gemini-4-hydrogen' },
  ...over
});

test('an a2a agent is verified by its endpoint, not as a CLI binary', () => {
  let probed = false;
  const out = verifyAgent(a2aAgent(), {
    strategy: strategy('gemini-4-hydrogen'), orcaId: 'adk-pilot',
    probe: () => { probed = true; return probe; }
  });
  assert.equal(probed, false);
  for (const id of ['binary', 'cli', 'flag', 'headless']) {
    const check = out.checks.find((c) => c.id === id);
    assert.equal(check.status, 'skip', id);
    assert.equal(check.detail, 'A2A agent: no CLI binary', id);
  }
  assert.equal(out.checks.find((c) => c.id === 'a2a-endpoint').status, 'pass');
  assert.equal(out.checks.find((c) => c.id === 'dispatcher').status, 'pass');
  assert.equal(out.ok, true);
  assert.equal(out.manual.length, 0);
});

test('an a2a agent does not get a CLI research step', () => {
  const out = verifyAgent(a2aAgent({
    research: { status: 'unverified', error: 'no headless command extracted' }
  }), {
    strategy: strategy('gemini-4-hydrogen'), orcaId: 'adk-pilot'
  });
  assert.equal(out.checks.some((check) => check.id === 'research'), false);
  assert.equal(out.manual.some((step) => step.id === 'research'), false);
  assert.equal(out.manual.some((step) => step.commands.some((command) => command.includes('null'))), false);
});

test('an a2a agent whose endpoint is not ready fails with the scan note', () => {
  const out = verifyAgent(a2aAgent({
    ready: false, note: "A2A endpoint 'adk-pilot' is not configured"
  }), { strategy: strategy('gemini-4-hydrogen'), orcaId: 'adk-pilot' });
  const endpoint = out.checks.find((c) => c.id === 'a2a-endpoint');
  assert.equal(endpoint.status, 'fail');
  assert.equal(endpoint.detail, "A2A endpoint 'adk-pilot' is not configured");
  assert.equal(out.ok, false);
  assert.ok(!out.manual.some((m) => m.id === 'install'), 'no install step for a binless a2a agent');
});

test('a live verify of an a2a agent skips the CLI run-template live test', () => {
  let ran = false;
  const out = verifyAgent(a2aAgent(), {
    strategy: strategy('gemini-4-hydrogen'), orcaId: 'adk-pilot', live: true,
    runLive: () => { ran = true; return 'OK'; }
  });
  assert.equal(ran, false);
  const live = out.checks.find((c) => c.id === 'live');
  assert.equal(live.status, 'skip');
  assert.equal(out.ok, true);
});

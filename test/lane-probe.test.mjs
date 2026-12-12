import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import * as lanes from '../src/lane.mjs';
import { liveCheck, verifyAgent } from '../src/verify.mjs';
const pin = 'azfoundry/gpt-6-astra';
const lane = { agent: 'kilocode', lane: 'core', model: pin, flags: `--model ${pin}`, capabilities: ['core'] };
const agent = { id: 'kilocode' };
const at = '2026-12-12T00:00:00.000Z';
const prompt = 'Reply with exactly: OK';

test('splitFlags splits whitespace and preserves quoted values', () => {
  assert.deepEqual(lanes.splitFlags(`--model ${pin}\t--auto`), ['--model', pin, '--auto']);
  assert.deepEqual(lanes.splitFlags('--model "a b"'), ['--model', 'a b']);
  assert.deepEqual(lanes.splitFlags("--model 'a b'"), ['--model', 'a b']);
  assert.deepEqual(lanes.splitFlags('--model="a b" --label \'\''), ['--model=a b', '--label', '']);
  assert.deepEqual(lanes.splitFlags(''), []);
  assert.deepEqual(lanes.splitFlags(' \t'), []);
  assert.deepEqual(lanes.splitFlags(), []);
});

test('probeLane uses the lane flags and returns dated model evidence', () => {
  const stdout = 'OK\n' + 'x'.repeat(300);
  let invocation;
  const result = lanes.probeLane(lane, agent, {
    now: () => new Date(at),
    runLive: (bin, args, { cwd, timeout }) => {
      invocation = { bin, args, cwd, timeout, cwdExists: fs.existsSync(cwd) };
      return stdout;
    }
  });
  assert.deepEqual(result, { ok: true, at, used: pin, output: stdout.slice(0, 200) });
  assert.equal(invocation.bin, 'kilocode');
  assert.deepEqual(invocation.args, ['run', '--auto', '--model', pin, prompt]);
  assert.equal(invocation.timeout, 120000);
  assert.equal(path.dirname(invocation.cwd), tmpdir());
  assert.equal(invocation.cwdExists, true);
  assert.equal(fs.existsSync(invocation.cwd), false);
});

test('probeLane fails when stdout does not contain OK', () => {
  const result = lanes.probeLane(lane, agent, { runLive: () => 'provider error' });
  assert.deepEqual(result, { ok: false, reason: 'stdout did not contain OK', output: 'provider error' });
});

test('probeLane fails and removes the temporary directory when the live runner throws', () => {
  const stderr = 'provider error\n' + 'x'.repeat(300);
  let cwd;
  const result = lanes.probeLane(lane, agent, {
    runLive: (_bin, _args, options) => {
      cwd = options.cwd;
      throw Object.assign(new Error('command failed'), { stderr });
    }
  });
  assert.deepEqual(result, {
    ok: false, reason: 'the live command could not complete successfully', output: stderr.slice(0, 200)
  });
  assert.equal(fs.existsSync(cwd), false);
});

test('probeLane skips the live runner when the agent has no run template', () => {
  const runLive = () => assert.fail('live runner should not be called');
  assert.deepEqual(lanes.probeLane(lane, { id: 'no-template' }, { runLive }), {
    ok: false, reason: 'no run template is configured'
  });
});

test('liveCheck splices flags and prompt into a probe template', () => {
  let invocation;
  const result = liveCheck(
    ['copilot', '-s', '--yolo', '{flags}', '-p', '{prompt}'],
    ['--model', 'fusion'],
    (bin, args) => {
      invocation = { bin, args };
      return 'OK';
    }
  );
  assert.equal(result.status, 'pass');
  assert.deepEqual(invocation, {
    bin: 'copilot',
    args: ['-s', '--yolo', '--model', 'fusion', '-p', prompt]
  });
});

test('liveCheck keeps the legacy prefix-flags-prompt order without placeholders', () => {
  let invocation;
  liveCheck(['demo', '-p'], ['--model', 'm'], (bin, args) => {
    invocation = { bin, args };
    return 'OK';
  });
  assert.deepEqual(invocation, { bin: 'demo', args: ['-p', '--model', 'm', prompt] });
});

test('liveCheck appends the prompt when a template only has a flags placeholder', () => {
  let invocation;
  liveCheck(['demo', '{flags}'], ['--model', 'm'], (_bin, args) => {
    invocation = args;
    return 'OK';
  });
  assert.deepEqual(invocation, ['--model', 'm', prompt]);
});

test('probeLane probes pi with its probe argv and records the model from flags', () => {
  let invocation;
  const result = lanes.probeLane(
    { agent: 'pi', model: 'grok-4.7', flags: '--model azure/grok-4.7' },
    { id: 'pi' },
    { runLive: (bin, args) => { invocation = { bin, args }; return 'OK'; } }
  );
  assert.equal(result.ok, true);
  assert.equal(result.used, 'azure/grok-4.7');
  assert.deepEqual(invocation, { bin: 'pi', args: ['-p', '--model', 'azure/grok-4.7', prompt] });
});

test('probeLane probes copilot through its probe template', () => {
  let invocation;
  const result = lanes.probeLane(
    { agent: 'copilot', model: 'fusion', flags: '--model fusion' },
    { id: 'copilot' },
    { runLive: (bin, args) => { invocation = { bin, args }; return 'OK'; } }
  );
  assert.equal(result.ok, true, JSON.stringify(result));
  assert.equal(result.used, 'fusion');
  assert.deepEqual(invocation, {
    bin: 'copilot',
    args: ['-s', '--yolo', '--model', 'fusion', '-p', prompt]
  });
});

test('flagModel reads the last model flag', () => {
  assert.equal(lanes.flagModel(''), null);
  assert.equal(lanes.flagModel('-m a --model b'), 'b');
});

test('verifyAgent still uses composed strategy flags for its live check', () => {
  let invocation;
  const result = verifyAgent({
    id: 'demo', bin: 'demo', ready: true, binPath: '/opt/demo', flag: '--model', flagVerified: true,
    advertised: ['model-a'], headless: { run: ['demo', '-p'] }
  }, {
    strategy: { model: 'model-a', modelFlag: '--model', extraFlags: '--quiet' },
    probe: { found: true, path: '/opt/demo', version: '1.0.0', modelFlag: '--model' },
    dispatcher: '  demo) need demo; demo ${DEMO_FLAGS:-} -p "$prompt" ;;\n',
    orcaId: 'demo', live: true,
    runLive: (bin, args) => {
      invocation = { bin, args };
      return 'OK';
    }
  });
  assert.equal(result.ok, true, result.checks.filter((check) => check.status === 'fail').map((check) => check.detail).join('\n'));
  assert.equal(result.checks.find((check) => check.id === 'live').status, 'pass');
  assert.deepEqual(invocation, { bin: 'demo', args: ['-p', '--model', 'model-a', '--quiet', prompt] });
});

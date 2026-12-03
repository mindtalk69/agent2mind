import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  parseServiceArgs, serviceName, servicePlan, uninstallPlan, inNpxCache, applyServicePlan, runServiceCli
} from '../src/install-service.mjs';

const ctx = { home: '/home/dev', uid: 501, node: '/usr/bin/node', entry: '/opt/a2m/bin/agent2mind.mjs', pathEnv: '/usr/bin:/bin' };

test('parseServiceArgs defaults to loopback on the server default port', () => {
  assert.deepEqual(parseServiceArgs([]), { port: 7317, host: '127.0.0.1', state: '', name: '', dryRun: false, force: false });
});

test('parseServiceArgs rejects a bad port, a missing value and an unknown flag', () => {
  assert.throws(() => parseServiceArgs(['--port', '0']), /--port/);
  assert.throws(() => parseServiceArgs(['--port', 'abc']), /--port/);
  assert.throws(() => parseServiceArgs(['--host']), /needs a value/);
  assert.throws(() => parseServiceArgs(['--host', '--dry-run']), /needs a value/);
  assert.throws(() => parseServiceArgs(['--nope']), /unknown option/);
  assert.throws(() => parseServiceArgs(['--name', '../evil']), /--name/);
});

test('a second port gets its own unit name', () => {
  assert.equal(serviceName(parseServiceArgs([])), 'agent2mind');
  assert.equal(serviceName(parseServiceArgs(['--port', '7417'])), 'agent2mind-7417');
  assert.equal(serviceName(parseServiceArgs(['--port', '7417', '--name', 'orca-a2m'])), 'orca-a2m');
});

test('linux plan is a systemd user unit on loopback with no token file', () => {
  const plan = servicePlan(parseServiceArgs(['--port', '7417']), { ...ctx, platform: 'linux' });
  assert.equal(plan.kind, 'systemd');
  assert.equal(plan.url, 'http://127.0.0.1:7417');
  assert.equal(plan.files.length, 1);
  const unit = plan.files[0];
  assert.equal(unit.path, '/home/dev/.config/systemd/user/agent2mind-7417.service');
  assert.match(unit.content, /^Environment="PORT=7417"$/m);
  assert.match(unit.content, /^Environment="HOST=127\.0\.0\.1"$/m);
  assert.match(unit.content, /^Environment="PATH=\/usr\/bin:\/bin"$/m);
  assert.match(unit.content, /^ExecStart="\/usr\/bin\/node" "\/opt\/a2m\/bin\/agent2mind\.mjs" serve$/m);
  assert.match(unit.content, /^WantedBy=default\.target$/m);
  assert.doesNotMatch(unit.content, /EnvironmentFile|A2M_TOKEN|AGENT2MIND_STATE/);
  assert.deepEqual(plan.commands.at(-1), ['systemctl', '--user', 'restart', 'agent2mind-7417.service']);
});

test('the A2A install and uninstall plans target the separate systemd user unit', () => {
  const opts = parseServiceArgs(['--a2a', '--port', '7418', '--host', '0.0.0.0']);
  const plan = servicePlan(opts, { ...ctx, platform: 'linux' });
  assert.equal(plan.name, 'agent2mind-a2a');
  assert.equal(plan.url, 'http://0.0.0.0:7418');
  assert.equal(plan.files.length, 1);
  const [unit] = plan.files;
  assert.equal(unit.path, '/home/dev/.config/systemd/user/agent2mind-a2a.service');
  assert.match(unit.content, /^ExecStart="\/usr\/bin\/node" "\/opt\/a2m\/bin\/a2a-gateway\.mjs"$/m);
  assert.match(unit.content, /^Environment="A2M_A2A_GATEWAY=on"$/m);
  assert.match(unit.content, /^Environment="A2M_A2A_HOST=0\.0\.0\.0"$/m);
  assert.match(unit.content, /^Environment="A2M_A2A_PORT=7418"$/m);
  assert.match(unit.content, /^Restart=on-failure$/m);
  assert.doesNotMatch(unit.content, /EnvironmentFile|A2M_TOKEN|agent2mind\.mjs/);
  assert.deepEqual(plan.commands.at(-1), ['systemctl', '--user', 'restart', 'agent2mind-a2a.service']);
  const uninstall = uninstallPlan(parseServiceArgs(['--a2a']), { ...ctx, platform: 'linux' });
  assert.deepEqual(uninstall.remove, [unit.path]);
  assert.deepEqual(uninstall.commands[0], ['systemctl', '--user', 'disable', '--now', 'agent2mind-a2a.service']);
});

test('the installed CLI prints the default A2A unit in a dry run', { skip: process.platform !== 'linux' }, (t) => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-a2a-unit-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const cli = fileURLToPath(new URL('../bin/agent2mind.mjs', import.meta.url));
  const result = spawnSync(process.execPath, [cli, 'install-service', '--a2a', '--dry-run'], {
    encoding: 'utf8', env: { ...process.env, HOME: home }
  });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /would write .*\/agent2mind-a2a\.service/);
  assert.match(result.stdout, /ExecStart=.*\/bin\/a2a-gateway\.mjs/);
  assert.match(result.stdout, /^Environment="A2M_A2A_HOST=127\.0\.0\.1"$/m);
  assert.match(result.stdout, /^Environment="A2M_A2A_PORT=7318"$/m);
  assert.deepEqual(fs.readdirSync(home), []);
});

test('a non-loopback host needs a token and keeps it out of the unit', () => {
  const opts = parseServiceArgs(['--host', '100.64.0.5', '--state', '/data/a2m']);
  assert.throws(() => servicePlan(opts, { ...ctx, platform: 'linux' }), /token is required/);
  const plan = servicePlan(opts, { ...ctx, platform: 'linux', token: 's3cret' });
  const [envFile, unit] = plan.files;
  assert.equal(envFile.path, '/data/a2m/agent2mind.service.env');
  assert.equal(envFile.mode, 0o600);
  assert.equal(envFile.content, 'A2M_TOKEN=s3cret\n');
  assert.doesNotMatch(unit.content, /s3cret/);
  assert.match(unit.content, /^EnvironmentFile=\/data\/a2m\/agent2mind\.service\.env$/m);
  assert.match(unit.content, /^Environment="AGENT2MIND_STATE=\/data\/a2m"$/m);
});

test('systemd values with spaces, quotes and percent signs are escaped', () => {
  const plan = servicePlan(parseServiceArgs([]), { ...ctx, platform: 'linux', entry: '/opt/my "a2m" 100%/bin/agent2mind.mjs' });
  assert.match(plan.files[0].content, /^ExecStart="\/usr\/bin\/node" "\/opt\/my \\"a2m\\" 100%%\/bin\/agent2mind\.mjs" serve$/m);
  assert.throws(() => servicePlan(parseServiceArgs([]), { ...ctx, platform: 'linux', entry: '/opt/x\nExecStartPre=/bin/evil' }), /line break/);
});

test('macOS plan is a LaunchAgent; the plist is owner-only when it holds a token', () => {
  const plan = servicePlan(parseServiceArgs(['--port', '7417']), { ...ctx, platform: 'darwin', home: '/Users/dev' });
  assert.equal(plan.kind, 'launchd');
  assert.equal(plan.files[0].path, '/Users/dev/Library/LaunchAgents/com.mindtalk69.agent2mind-7417.plist');
  assert.equal(plan.files[0].mode, 0o644);
  assert.match(plan.files[0].content, /<key>PORT<\/key><string>7417<\/string>/);
  assert.match(plan.files[0].content, /<string>\/opt\/a2m\/bin\/agent2mind\.mjs<\/string>\s*<string>serve<\/string>/);
  assert.deepEqual(plan.commands[1], ['launchctl', 'bootstrap', 'gui/501', plan.files[0].path]);
  const open = servicePlan(parseServiceArgs(['--host', '0.0.0.0']), { ...ctx, platform: 'darwin', home: '/Users/dev', token: 'a<b&c', entry: '/opt/R&D/agent2mind.mjs' });
  assert.equal(open.files[0].mode, 0o600);
  assert.match(open.files[0].content, /<key>A2M_TOKEN<\/key><string>a&lt;b&amp;c<\/string>/);
  assert.match(open.files[0].content, /<string>\/opt\/R&amp;D\/agent2mind\.mjs<\/string>/);
});

test('an unsupported platform says how to run it by hand', () => {
  const plan = servicePlan(parseServiceArgs(['--port', '7417']), { ...ctx, platform: 'win32' });
  assert.equal(plan.kind, 'unsupported');
  assert.match(plan.notes[0], /agent2mind serve --port 7417/);
});

test('uninstall plan targets the same unit the install wrote', () => {
  const opts = parseServiceArgs(['--port', '7417']);
  const install = servicePlan(opts, { ...ctx, platform: 'linux' });
  const plan = uninstallPlan(opts, { platform: 'linux', home: ctx.home });
  assert.deepEqual(plan.remove, [install.unitFile]);
  assert.deepEqual(plan.commands[0], ['systemctl', '--user', 'disable', '--now', 'agent2mind-7417.service']);
});

test('the npx cache is recognised on both path styles', () => {
  assert.equal(inNpxCache('/home/dev/.npm/_npx/ab12/node_modules/agent2mind/bin/agent2mind.mjs'), true);
  assert.equal(inNpxCache('C:\\Users\\dev\\AppData\\npm-cache\\_npx\\ab12\\node_modules\\agent2mind\\bin\\agent2mind.mjs'), true);
  assert.equal(inNpxCache('/usr/lib/node_modules/agent2mind/bin/agent2mind.mjs'), false);
});

test('applyServicePlan writes files with their mode and stops on a failed command', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-install-'));
  const opts = parseServiceArgs(['--host', '100.64.0.5', '--state', path.join(home, 'state')]);
  const plan = servicePlan(opts, { ...ctx, platform: 'linux', home, token: 'tok' });
  const ran = [];
  applyServicePlan(plan, { spawnImpl: (c, a) => { ran.push([c, ...a].join(' ')); return { status: 0 }; }, log: () => {} });
  assert.equal(fs.statSync(plan.files[0].path).mode & 0o777, 0o600);
  assert.equal(fs.readFileSync(plan.files[0].path, 'utf8'), 'A2M_TOKEN=tok\n');
  assert.ok(fs.existsSync(plan.unitFile));
  assert.equal(ran.length, 3);
  assert.throws(
    () => applyServicePlan(plan, { spawnImpl: () => ({ status: 1, stderr: 'Failed to connect to bus' }), log: () => {} }),
    /daemon-reload` failed: Failed to connect to bus/
  );
});

test('install-service refuses to point a service at the npx cache', () => {
  const errors = [];
  const code = runServiceCli('install-service', ['--dry-run'], {
    entry: '/home/dev/.npm/_npx/ab12/node_modules/agent2mind/bin/agent2mind.mjs', log: () => {}, error: (m) => errors.push(m)
  });
  assert.equal(code, 1);
  assert.match(errors.join('\n'), /npm install -g agent2mind/);
});

test('a dry run prints the plan, hides the token and writes nothing', () => {
  if (process.platform !== 'linux' && process.platform !== 'darwin') return;
  const out = [];
  const code = runServiceCli('install-service', ['--dry-run', '--host', '100.64.0.5', '--name', 'a2m-dry-run-test'], {
    entry: '/opt/a2m/bin/agent2mind.mjs', log: (m) => out.push(m), error: (m) => out.push(m)
  });
  const text = out.join('\n');
  assert.equal(code, 0);
  assert.match(text, /would write/);
  assert.match(text, /A2M_TOKEN<?[^\n]*<token>/);
  assert.doesNotMatch(text, /[0-9a-f]{48}/);
});

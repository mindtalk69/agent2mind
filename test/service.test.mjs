import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseSystemctlShow, serviceStatus, requestRestart, serviceSetup } from '../src/service.mjs';

function tempFile() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-service-'));
  return path.join(dir, 'restart-request');
}

test('parseSystemctlShow reads systemctl key=value output', () => {
  const out = parseSystemctlShow('ActiveState=active\nSubState=running\nMainPID=1234\n\n');
  assert.deepEqual(out, { ActiveState: 'active', SubState: 'running', MainPID: '1234' });
});

test('serviceStatus reports active unit and active restart trigger', () => {
  const spawnImpl = (cmd, args) => {
    assert.equal(cmd, 'systemctl');
    if (args[0] === 'show' && args[1] === 'agent2mind.service') {
      return { status: 0, stdout: 'ActiveState=active\nSubState=running\nMainPID=4242\nExecMainStartTimestamp=Sun 2026-11-09 14:00:00 WIB\n' };
    }
    if (args[0] === 'show' && args[1] === 'agent2mind-restart.service') {
      return { status: 0, stdout: 'NeedDaemonReload=no\nExecStart={ path=/usr/sbin/runuser ; argv[]=/usr/sbin/runuser -u mlk -- systemctl --user restart hermes-gateway.service }\n' };
    }
    if (args[0] === 'is-active') return { status: 0, stdout: 'active\n' };
    return { status: 1, stdout: '' };
  };
  const out = serviceStatus({ spawnImpl, file: '/tmp/restart-request', exists: () => false });
  assert.equal(out.active, true);
  assert.equal(out.sub, 'running');
  assert.equal(out.pid, 4242);
  assert.equal(out.trigger.active, true);
  assert.equal(out.trigger.includesHermes, true);
  assert.equal(out.trigger.needsDaemonReload, false);
  assert.equal(out.canRestart, true);
  assert.equal(out.restartFile, '/tmp/restart-request');
});

test('serviceStatus refuses restart when the trigger unit is inactive', () => {
  const spawnImpl = (cmd, args) => {
    if (args[0] === 'show') return { status: 3, stdout: 'ActiveState=inactive\nSubState=dead\nMainPID=0\n' };
    if (args[0] === 'is-active') return { status: 3, stdout: 'inactive\n' };
    return { status: 1 };
  };
  const out = serviceStatus({ spawnImpl, file: '/tmp/restart-request', exists: () => false });
  assert.equal(out.active, false);
  assert.equal(out.trigger.active, false);
  assert.equal(out.trigger.installed, false);
  assert.equal(out.canRestart, false);
});

test('requestRestart writes a 600 trigger file with the requested timestamp', () => {
  const file = tempFile();
  const out = requestRestart({ file, now: new Date('2026-11-09T07:00:00.000Z') });
  assert.equal(out.restarting, true);
  assert.equal(fs.readFileSync(file, 'utf8'), '2026-11-09T07:00:00.000Z\n');
  assert.equal(fs.statSync(file).mode & 0o777, 0o600);
});

test('serviceSetup is copyable and names both units', () => {
  const text = serviceSetup('/home/orca/.config/agent2mind/restart-request');
  assert.match(text, /sudo tee \/etc\/systemd\/system\/agent2mind-restart\.service/);
  assert.match(text, /PathExists=\/home\/orca\/\.config\/agent2mind\/restart-request/);
  assert.match(text, /systemctl enable --now agent2mind-restart\.path/);
  assert.match(text, /systemctl restart agent2mind\.service/);
  assert.match(text, /sudo-capable host user/);
});

test('serviceSetup restarts the Hermes user gateway with the dashboard', () => {
  const text = serviceSetup('/home/orca/.config/agent2mind/restart-request', 'agent2mind.service', {
    hermesUser: 'mlk', hermesUid: '1000', hermesUnit: 'hermes-gateway.service'
  });
  assert.match(text, /runuser -u mlk/);
  assert.match(text, /XDG_RUNTIME_DIR=\/run\/user\/1000/);
  assert.match(text, /systemctl --user restart hermes-gateway\.service/);
  assert.match(text, /Hermes failure from blocking/);
  const off = serviceSetup('/tmp/restart-request', 'agent2mind.service', { hermesRestart: false });
  assert.doesNotMatch(off, /runuser|hermes-gateway/);
  const custom = serviceSetup('/tmp/restart-request', 'agent2mind.service', { hermesUser: 'orca', hermesUid: '988', hermesUnit: 'h.service' });
  assert.match(custom, /runuser -u orca/);
  assert.match(custom, /systemctl --user restart h\.service/);
});

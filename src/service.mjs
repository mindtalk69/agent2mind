import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as P from './paths.mjs';

// The dashboard runs as orca and cannot sudo. A root-owned path unit watches
// one file and restarts agent2mind.service when it changes; the dashboard only
// writes that file. No arbitrary command ever crosses the privilege boundary.
export const SERVICE_UNIT = 'agent2mind.service';
export const RESTART_SERVICE_UNIT = 'agent2mind-restart.service';
export const RESTART_PATH_UNIT = 'agent2mind-restart.path';
export const HERMES_GATEWAY_UNIT = process.env.A2M_HERMES_UNIT || 'hermes-gateway.service';
export const HERMES_GATEWAY_USER = process.env.A2M_HERMES_USER || 'mlk';
export const HERMES_GATEWAY_UID = process.env.A2M_HERMES_UID || '1000';
export const HERMES_GATEWAY_RESTART = process.env.A2M_HERMES_RESTART !== 'off';
export const RESTART_FILE = () => process.env.AGENT2MIND_RESTART_FILE || path.join(P.STATE_DIR, 'restart-request');

export function parseSystemctlShow(raw) {
  const out = {};
  for (const line of String(raw || '').split('\n')) {
    const m = line.match(/^([A-Za-z0-9_]+)=(.*)$/);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export function serviceStatus({
  spawnImpl = spawnSync,
  file = RESTART_FILE(),
  unit = SERVICE_UNIT,
  restartUnit = RESTART_SERVICE_UNIT,
  pathUnit = RESTART_PATH_UNIT,
  exists = (p) => { try { return fs.existsSync(p); } catch { return false; } }
} = {}) {
  const run = (args) => {
    try { return spawnImpl('systemctl', args, { encoding: 'utf8', timeout: 3000 }); } catch { return null; }
  };
  const show = run(['show', unit, '--property=ActiveState,SubState,MainPID,ExecMainStartTimestamp', '--no-pager']);
  const props = parseSystemctlShow(show && show.stdout);
  const restartShow = run(['show', restartUnit, '--property=NeedDaemonReload,ExecStart', '--no-pager']);
  const restartProps = parseSystemctlShow(restartShow && restartShow.stdout);
  const pathState = run(['is-active', pathUnit]);
  const triggerActive = !!pathState && pathState.status === 0 && String(pathState.stdout || '').trim() === 'active';
  const triggerInstalled = triggerActive || exists('/etc/systemd/system/' + pathUnit) || exists('/lib/systemd/system/' + pathUnit);
  const active = props.ActiveState === 'active';
  const needsDaemonReload = restartProps.NeedDaemonReload === 'yes';
  const includesHermes = /hermes-gateway/i.test(String(restartProps.ExecStart || ''));
  return {
    unit,
    active,
    sub: props.SubState || null,
    pid: Number(props.MainPID) || null,
    since: props.ExecMainStartTimestamp || null,
    trigger: {
      unit: pathUnit,
      active: triggerActive,
      installed: triggerInstalled,
      restartUnit,
      includesHermes,
      needsDaemonReload
    },
    restartFile: file,
    canRestart: triggerActive,
    checkedAt: new Date().toISOString()
  };
}

export function requestRestart({ file = RESTART_FILE(), now = new Date() } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const at = now.toISOString();
  fs.writeFileSync(file, at + '\n', { mode: 0o600 });
  fs.chmodSync(file, 0o600);
  return { ok: true, restarting: true, file, at };
}

// Copyable one-time setup. Run as a sudo-capable host user (for example mlk),
// not from the dashboard and not as orca: orca has no sudo.
//
// The dashboard runs as orca; Hermes gateway is normally the mlk *user* unit
// hermes-gateway.service. The root helper restarts it through runuser so one
// dashboard action refreshes both processes and the MCP tool list.
const safeToken = (value, fallback, pattern) => {
  const text = String(value == null ? '' : value);
  return pattern.test(text) ? text : fallback;
};
export function serviceSetup(file = RESTART_FILE(), unit = SERVICE_UNIT, {
  hermesUnit = HERMES_GATEWAY_UNIT,
  hermesUser = HERMES_GATEWAY_USER,
  hermesUid = HERMES_GATEWAY_UID,
  hermesRestart = HERMES_GATEWAY_RESTART
} = {}) {
  const hUnit = safeToken(hermesUnit, 'hermes-gateway.service', /^[A-Za-z0-9_.@:-]+$/);
  const hUser = safeToken(hermesUser, 'mlk', /^[A-Za-z0-9_.-]+$/);
  const hUid = safeToken(hermesUid, '1000', /^[0-9]+$/);
  const hermesLine = hermesRestart
    ? `\n# Hermes gateway is ${hUser}'s user unit; restart it with the dashboard.\n# The leading '-' keeps a Hermes failure from blocking the dashboard restart.\n# Set A2M_HERMES_RESTART=off to omit this line.\nExecStart=-/usr/sbin/runuser -u ${hUser} -- env XDG_RUNTIME_DIR=/run/user/${hUid} DBUS_SESSION_BUS_ADDRESS=unix:path=/run/user/${hUid}/bus systemctl --user restart ${hUnit}`
    : '';
  return `# one-time, run as a sudo-capable host user (for example mlk), on mlk-server
sudo tee /etc/systemd/system/agent2mind-restart.service >/dev/null <<'EOF'
[Unit]
Description=Restart agent2mind after a dashboard request

[Service]
Type=oneshot
# Clear the trigger before restarting so the path unit cannot loop.
ExecStartPre=-/bin/rm -f ${file}
ExecStart=/bin/systemctl restart ${unit}${hermesLine}
EOF

sudo tee /etc/systemd/system/agent2mind-restart.path >/dev/null <<'EOF'
[Unit]
Description=agent2mind dashboard restart trigger

[Path]
PathExists=${file}
Unit=agent2mind-restart.service

[Install]
WantedBy=multi-user.target
EOF

sudo systemctl daemon-reload
sudo systemctl enable --now agent2mind-restart.path
systemctl is-active agent2mind-restart.path   # expect: active

# manual fallback, also as a sudo-capable host user
sudo systemctl restart ${unit}`;
}

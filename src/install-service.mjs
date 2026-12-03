import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawnSync } from 'node:child_process';

// `agent2mind install-service` keeps the dashboard running without a terminal:
// a systemd user unit on Linux, a LaunchAgent on macOS. Both are per-user and
// need no sudo. The plan is built as plain data first, so --dry-run and the tests
// see exactly what an install would write and run.

export const LOOPBACK_HOSTS = new Set(['127.0.0.1', '::1', 'localhost']);
export const A2A_PORT = 7318;
const DEFAULT_PORT = 7317;

export function parseServiceArgs(argv = []) {
  const opts = { port: undefined, host: '127.0.0.1', state: '', name: '', dryRun: false, force: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    const value = () => {
      const v = argv[++i];
      if (v === undefined || v.startsWith('--')) throw new Error(arg + ' needs a value');
      return v;
    };
    if (arg === '--port') opts.port = Number(value());
    else if (arg === '--host') opts.host = value();
    else if (arg === '--state') opts.state = value();
    else if (arg === '--name') opts.name = value();
    else if (arg === '--dry-run') opts.dryRun = true;
    else if (arg === '--force') opts.force = true;
    else if (arg === '--a2a') opts.a2a = true;
    else throw new Error('unknown option: ' + arg);
  }
  opts.port ??= opts.a2a ? A2A_PORT : DEFAULT_PORT;
  if (!Number.isInteger(opts.port) || opts.port < 1 || opts.port > 65535) throw new Error('--port must be 1-65535');
  if (opts.name && !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(opts.name)) throw new Error('--name may hold letters, digits, dot, dash and underscore');
  if (opts.a2a && opts.name) throw new Error('--a2a uses the fixed service name agent2mind-a2a');
  return opts;
}

/** The default port keeps the plain name; any other port gets its own unit, so two instances can coexist. */
export function serviceName(opts) {
  if (opts.a2a) return 'agent2mind-a2a';
  return opts.name || (opts.port === DEFAULT_PORT ? 'agent2mind' : 'agent2mind-' + opts.port);
}

const dashboardNeedsToken = (opts) => !opts.a2a && !LOOPBACK_HOSTS.has(opts.host);

const xml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// systemd: quote the value, escape backslash and quote, and double % (a specifier otherwise).
const unitQuote = (s) => '"' + String(s).replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/%/g, '%%') + '"';

function assertSafe(label, value) {
  if (/[\r\n\0]/.test(String(value))) throw new Error(label + ' contains a line break');
}

/**
 * Everything an install would do, as data. `token` is only used for a
 * non-loopback host, where the server refuses to start without one.
 */
export function servicePlan(opts, {
  platform = process.platform,
  home = os.homedir(),
  uid = typeof process.getuid === 'function' ? process.getuid() : 0,
  node = process.execPath,
  entry,
  pathEnv = process.env.PATH || '',
  token = ''
} = {}) {
  const name = serviceName(opts);
  const stateDir = opts.state ? path.resolve(opts.state) : path.join(home, '.config', 'agent2mind');
  const needsToken = dashboardNeedsToken(opts);
  if (needsToken && !token) throw new Error('a token is required to bind ' + opts.host);
  const env = opts.a2a
    ? { A2M_A2A_GATEWAY: 'on', A2M_A2A_HOST: opts.host, A2M_A2A_PORT: String(opts.port) }
    : { PORT: String(opts.port), HOST: opts.host };
  if (opts.state) env.AGENT2MIND_STATE = stateDir;
  // A service starts with a bare PATH; the dashboard finds the agent CLIs on PATH, so carry today's.
  if (pathEnv) env.PATH = [...new Set(pathEnv.split(path.delimiter).filter(Boolean))].join(path.delimiter);
  for (const [k, v] of Object.entries({ node, entry, stateDir, ...env })) assertSafe(k, v);
  const url = 'http://' + (opts.host.includes(':') ? '[' + opts.host + ']' : opts.host) + ':' + opts.port;
  const base = { name, url, stateDir, needsToken, files: [], commands: [], notes: [] };
  if (opts.a2a && platform !== 'linux') {
    return { ...base, kind: 'unsupported', notes: ['--a2a requires a Linux systemd user service'] };
  }

  if (platform === 'linux') {
    const unitFile = path.join(home, '.config', 'systemd', 'user', name + '.service');
    const envFile = path.join(stateDir, name + '.service.env');
    const program = opts.a2a ? path.join(path.dirname(entry), 'a2a-gateway.mjs') : entry;
    const serviceOption = opts.a2a ? ' --a2a' : '';
    const lines = [
      '# Written by `agent2mind install-service' + serviceOption + '`; remove with `agent2mind uninstall-service' + serviceOption + '`.',
      '[Unit]',
      'Description=agent2mind - ' + (opts.a2a ? 'A2A gateway' : 'coding-agent fleet dashboard') + ' (' + url + ')',
      'After=network-online.target',
      'Wants=network-online.target',
      '',
      '[Service]',
      'Type=simple',
      ...Object.entries(env).map(([k, v]) => 'Environment=' + unitQuote(k + '=' + v)),
      ...(needsToken ? ['EnvironmentFile=' + envFile.replace(/%/g, '%%')] : []),
      'ExecStart=' + unitQuote(node) + ' ' + unitQuote(program) + (opts.a2a ? '' : ' serve'),
      'Restart=' + (opts.a2a ? 'on-failure' : 'always'),
      'RestartSec=3',
      '',
      '[Install]',
      'WantedBy=default.target',
      ''
    ];
    const files = [{ path: unitFile, mode: 0o644, content: lines.join('\n') }];
    if (needsToken) files.unshift({ path: envFile, mode: 0o600, content: 'A2M_TOKEN=' + token + '\n', secret: true });
    return {
      ...base, kind: 'systemd', unitFile, files,
      commands: [
        ['systemctl', '--user', 'daemon-reload'],
        ['systemctl', '--user', 'enable', name + '.service'],
        ['systemctl', '--user', 'restart', name + '.service']
      ],
      notes: [
        'logs: journalctl --user -u ' + name + ' -f',
        'to start at boot before you log in: sudo loginctl enable-linger ' + (os.userInfo().username || '$USER')
      ]
    };
  }

  if (platform === 'darwin') {
    const label = 'com.mindtalk69.' + name;
    const plist = path.join(home, 'Library', 'LaunchAgents', label + '.plist');
    const log = path.join(stateDir, name + '.log');
    const vars = needsToken ? { ...env, A2M_TOKEN: token } : env;
    const dict = Object.entries(vars).map(([k, v]) => '    <key>' + xml(k) + '</key><string>' + xml(v) + '</string>').join('\n');
    const content = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
      '<!-- Written by `agent2mind install-service`; remove with `agent2mind uninstall-service`. -->',
      '<plist version="1.0">',
      '<dict>',
      '  <key>Label</key><string>' + xml(label) + '</string>',
      '  <key>ProgramArguments</key>',
      '  <array>',
      '    <string>' + xml(node) + '</string>',
      '    <string>' + xml(entry) + '</string>',
      '    <string>serve</string>',
      '  </array>',
      '  <key>EnvironmentVariables</key>',
      '  <dict>',
      dict,
      '  </dict>',
      '  <key>RunAtLoad</key><true/>',
      '  <key>KeepAlive</key><true/>',
      '  <key>StandardOutPath</key><string>' + xml(log) + '</string>',
      '  <key>StandardErrorPath</key><string>' + xml(log) + '</string>',
      '</dict>',
      '</plist>',
      ''
    ].join('\n');
    return {
      ...base, kind: 'launchd', unitFile: plist, label,
      // The plist holds the token when there is one, so it is owner-only then.
      files: [{ path: plist, mode: needsToken ? 0o600 : 0o644, content, secret: needsToken }],
      commands: [
        ['launchctl', 'bootout', 'gui/' + uid + '/' + label],
        ['launchctl', 'bootstrap', 'gui/' + uid, plist]
      ],
      // bootout fails when the agent was never loaded; that is the normal first install.
      optional: new Set([0]),
      notes: ['logs: tail -f ' + log]
    };
  }

  return { ...base, kind: 'unsupported', notes: ['no service installer for ' + platform + ' yet; run it in a terminal: agent2mind serve --port ' + opts.port] };
}

export function uninstallPlan(opts, { platform = process.platform, home = os.homedir(), uid = typeof process.getuid === 'function' ? process.getuid() : 0 } = {}) {
  const name = serviceName(opts);
  if (platform === 'linux') {
    const unitFile = path.join(home, '.config', 'systemd', 'user', name + '.service');
    return {
      kind: 'systemd', name, remove: [unitFile],
      commands: [['systemctl', '--user', 'disable', '--now', name + '.service']],
      after: [['systemctl', '--user', 'daemon-reload']]
    };
  }
  if (platform === 'darwin' && !opts.a2a) {
    const label = 'com.mindtalk69.' + name;
    return {
      kind: 'launchd', name, remove: [path.join(home, 'Library', 'LaunchAgents', label + '.plist')],
      commands: [['launchctl', 'bootout', 'gui/' + uid + '/' + label]], after: []
    };
  }
  return { kind: 'unsupported', name, remove: [], commands: [], after: [] };
}

/** npx unpacks into a cache that npm may clear; a service must not point there. */
export const inNpxCache = (entry) => String(entry).split(/[\\/]/).includes('_npx');

function run(cmd, { spawnImpl = spawnSync } = {}) {
  const r = spawnImpl(cmd[0], cmd.slice(1), { encoding: 'utf8', timeout: 30000 });
  const ok = !!r && !r.error && r.status === 0;
  return { ok, detail: ok ? '' : String((r && (r.stderr || (r.error && r.error.message))) || 'exit ' + (r && r.status)).trim() };
}

export function applyServicePlan(plan, { spawnImpl = spawnSync, log = console.log } = {}) {
  for (const f of plan.files) {
    fs.mkdirSync(path.dirname(f.path), { recursive: true });
    fs.writeFileSync(f.path, f.content, { mode: f.mode });
    fs.chmodSync(f.path, f.mode); // writeFileSync keeps the old mode of an existing file
    log('  wrote     ' + f.path + (f.secret ? '  (owner-only)' : ''));
  }
  for (const [i, cmd] of plan.commands.entries()) {
    const r = run(cmd, { spawnImpl });
    if (r.ok) { log('  ran       ' + cmd.join(' ')); continue; }
    if (plan.optional && plan.optional.has(i)) continue;
    throw new Error('`' + cmd.join(' ') + '` failed: ' + r.detail);
  }
}

export function applyUninstallPlan(plan, { spawnImpl = spawnSync, log = console.log } = {}) {
  for (const cmd of plan.commands) {
    const r = run(cmd, { spawnImpl });
    log((r.ok ? '  ran       ' : '  skipped   ') + cmd.join(' ') + (r.ok ? '' : '  (' + r.detail.split('\n')[0] + ')'));
  }
  let removed = 0;
  for (const file of plan.remove) {
    if (!fs.existsSync(file)) continue;
    fs.rmSync(file);
    removed++;
    log('  removed   ' + file);
  }
  for (const cmd of plan.after) run(cmd, { spawnImpl });
  return removed;
}

/** CLI entry for `install-service` and `uninstall-service`; returns the exit code. */
export function runServiceCli(cmd, argv, { entry, log = console.log, error = console.error } = {}) {
  let opts;
  try { opts = parseServiceArgs(argv); } catch (e) { error(e.message); return 2; }

  if (cmd === 'uninstall-service') {
    const plan = uninstallPlan(opts);
    if (plan.kind === 'unsupported') { error('no service installer for ' + process.platform + ' yet'); return 1; }
    if (opts.dryRun) {
      for (const c of plan.commands) log('  would run     ' + c.join(' '));
      for (const f of plan.remove) log('  would remove  ' + f);
      return 0;
    }
    const removed = applyUninstallPlan(plan, { log });
    log(removed ? 'agent2mind service "' + plan.name + '" removed.' : 'no service "' + plan.name + '" was installed.');
    return 0;
  }

  if (inNpxCache(entry) && !opts.force) {
    error('agent2mind is running from the npx cache, which npm may clear at any time.');
    error('install it first, then run install-service again:  npm install -g agent2mind');
    return 1;
  }
  const needsToken = dashboardNeedsToken(opts);
  const token = needsToken ? (process.env.A2M_TOKEN || crypto.randomBytes(24).toString('hex')) : '';
  let plan;
  try { plan = servicePlan(opts, { entry, token }); } catch (e) { error(e.message); return 2; }
  if (plan.kind === 'unsupported') { error(plan.notes[0]); return 1; }

  if (opts.dryRun) {
    for (const f of plan.files) {
      log('--- would write ' + f.path + ' (mode ' + f.mode.toString(8) + ')');
      log(f.secret ? f.content.replace(token, '<token>') : f.content);
    }
    for (const c of plan.commands) log('  would run  ' + c.join(' '));
    return 0;
  }
  try { applyServicePlan(plan, { log }); } catch (e) { error(e.message); return 1; }
  log('');
  log('agent2mind service "' + plan.name + '" is installed and starts with your login.');
  log('  url       ' + plan.url);
  if (needsToken) log('  token     stored in ' + plan.files.find((f) => f.secret).path + ' (A2M_TOKEN); give the same value to each client');
  for (const n of plan.notes) log('  ' + n);
  return 0;
}

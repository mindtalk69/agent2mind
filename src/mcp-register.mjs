import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { which } from './scan.mjs';

const NAME = 'jcodemunch';
const JCM_BIN = 'jcodemunch-mcp';

const TARGETS = [
  { id: 'claude', bin: 'claude' },
  { id: 'codex', bin: 'codex', list: ['mcp', 'list'] },
  { id: 'agy', bin: 'agy', list: ['mcp', 'list'] },
  { id: 'pi', bin: 'pi', list: ['mcp', 'list', '--json'] },
  { id: 'grok', bin: 'grok', list: ['mcp', 'list'] },
  { id: 'opencode', bin: 'opencode', list: ['mcp', 'list'] },
  { id: 'hermes', bin: 'hermes', list: ['mcp', 'list'] },
  { id: 'muse', bin: 'muse' }
];

const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const isMap = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);

function backup(file) {
  if (!fs.existsSync(file)) return null;
  const out = `${file}.agent2mind.bak.${new Date().toISOString().replace(/[:.]/g, '-')}`;
  fs.copyFileSync(file, out);
  fs.chmodSync(out, 0o600);
  return out;
}

function run(cmd, args, { env = {}, timeout = 30000 } = {}) {
  const r = spawnSync(cmd, args, {
    encoding: 'utf8', timeout, input: '',
    env: { ...process.env, ...env }
  });
  return {
    cmd: [cmd, ...args].join(' '),
    status: r.status,
    signal: r.signal,
    stdout: String(r.stdout || '').trim(),
    stderr: String(r.stderr || '').trim()
  };
}

// Claude Code stores MCP servers in ~/.claude.json. Merge the one entry and
// leave every other server/project untouched; the file is 600 in practice.
export function mergeClaudeConfig(raw, command) {
  let config = {};
  if (raw) {
    try { config = JSON.parse(raw); }
    catch { throw new Error('~/.claude.json is not valid JSON'); }
  }
  if (!config || typeof config !== 'object' || Array.isArray(config)) config = {};
  const servers = config.mcpServers && typeof config.mcpServers === 'object' && !Array.isArray(config.mcpServers)
    ? config.mcpServers : {};
  const current = servers[NAME];
  const desired = { type: 'stdio', command, args: [], env: {} };
  // A bare command already resolves through PATH; do not churn a working config
  // just to make it absolute. A different path is a real change.
  const sameCommand = current && (current.command === desired.command
    || (!String(current.command).includes('/') && path.basename(String(current.command)) === path.basename(desired.command)));
  const same = current && current.type === desired.type && sameCommand
    && JSON.stringify(current.args || []) === JSON.stringify(desired.args)
    && JSON.stringify(current.env || {}) === JSON.stringify(desired.env);
  if (same) return { changed: false, config, desired };
  return { changed: true, config: { ...config, mcpServers: { ...servers, [NAME]: desired } }, desired };
}

export function applyClaudeRegistration({ home, command }) {
  const file = path.join(home, '.claude.json');
  const raw = read(file);
  const merged = mergeClaudeConfig(raw, command);
  if (!merged.changed) return { action: 'skip', file, reason: 'already registered' };
  const saved = backup(file);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(merged.config, null, 2) + '\n');
  fs.chmodSync(file, 0o600);
  return { action: 'add', file, backup: saved, command };
}

// Muse reads `${XDG_CONFIG_HOME:-$HOME/.config}/muse/settings.json`. `mcpServers`
// is the live key; `mcp_servers` is the legacy spelling, and the loader drops the
// whole MCP member when both are present. Fold the legacy map into the canonical
// one and remove the old key. An existing `jcodemunch` entry is left alone.
export function museSettingsPath({ home = process.env.HOME, xdgConfigHome = process.env.XDG_CONFIG_HOME } = {}) {
  const base = xdgConfigHome && path.isAbsolute(xdgConfigHome) ? xdgConfigHome : path.join(home, '.config');
  return path.join(base, 'muse', 'settings.json');
}

export function mergeMuseConfig(raw, command) {
  let config = {};
  if (raw) {
    try { config = JSON.parse(raw); }
    catch { throw new Error('~/.config/muse/settings.json is not valid JSON'); }
  }
  if (!isMap(config)) config = {};
  const hasLegacy = Object.prototype.hasOwnProperty.call(config, 'mcp_servers');
  const hasCanonical = Object.prototype.hasOwnProperty.call(config, 'mcpServers');
  const legacy = isMap(config.mcp_servers) ? config.mcp_servers : {};
  const canonical = isMap(config.mcpServers) ? config.mcpServers : {};
  const servers = { ...legacy, ...canonical };
  const next = { ...config, mcpServers: { ...servers } };
  if (hasLegacy) delete next.mcp_servers;

  let changed = hasLegacy || (hasCanonical && !isMap(config.mcpServers));
  if (next.schema_version == null) {
    next.schema_version = 1;
    changed = true;
  }
  const existing = servers[NAME];
  const usable = isMap(existing)
    && ((typeof existing.command === 'string' && existing.command.trim())
      || (typeof existing.url === 'string' && existing.url.trim()));
  if (!usable) {
    next.mcpServers[NAME] = { type: 'stdio', command, args: [], mode: 'optional' };
    changed = true;
  }
  return { changed, config: next };
}

export function applyMuseRegistration({ home, xdgConfigHome, file, command }) {
  const target = file || museSettingsPath({ home, xdgConfigHome });
  const merged = mergeMuseConfig(read(target), command);
  if (!merged.changed) return { action: 'skip', file: target, reason: 'already registered' };
  const saved = backup(target);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, JSON.stringify(merged.config, null, 2) + '\n');
  fs.chmodSync(target, 0o600);
  return { action: 'add', file: target, backup: saved, command };
}

function addArgs(id, command) {
  if (id === 'codex') return ['mcp', 'add', NAME, '--', command];
  if (id === 'agy') return ['mcp', 'add', NAME, command];
  if (id === 'pi') return ['mcp', 'add', NAME, '--', command];
  if (id === 'grok') return ['mcp', 'add', NAME, command];
  if (id === 'opencode') return ['mcp', 'add', '--global', NAME, '--', command];
  if (id === 'hermes') return ['mcp', 'add', NAME, '--command', command];
  return null;
}

// ~/.hermes/config.yaml is the source of truth; the Hermes CLI can fail its
// startup update while still having a valid MCP config. Check the file first.
function hermesConfigured(home) {
  const raw = read(path.join(home, '.hermes', 'config.yaml')) || '';
  return /^\s{2,}jcodemunch:\s*$/m.test(raw);
}

export function planMcpRegistration({ home = process.env.HOME, whichFn = which, runFn = run, xdgConfigHome = process.env.XDG_CONFIG_HOME } = {}) {
  const command = whichFn(JCM_BIN) || null;
  const actions = [];
  for (const t of TARGETS) {
    const binPath = whichFn(t.bin);
    if (!binPath) {
      actions.push({ id: t.id, action: 'missing', reason: `${t.bin} not on PATH` });
      continue;
    }
    if (!command) {
      actions.push({ id: t.id, binPath, action: 'error', reason: `${JCM_BIN} not on PATH` });
      continue;
    }
    if (t.id === 'claude') {
      const file = path.join(home, '.claude.json');
      try {
        const merged = mergeClaudeConfig(read(file), command);
        actions.push({
          id: t.id, binPath, file, command,
          action: merged.changed ? 'add' : 'skip',
          reason: merged.changed ? 'register jcodemunch' : 'already registered'
        });
      } catch (e) {
        actions.push({ id: t.id, binPath, file, action: 'error', reason: String((e && e.message) || e) });
      }
      continue;
    }
    if (t.id === 'hermes' && hermesConfigured(home)) {
      actions.push({ id: t.id, binPath, action: 'skip', reason: 'already in ~/.hermes/config.yaml' });
      continue;
    }
    if (t.id === 'muse') {
      const file = museSettingsPath({ home, xdgConfigHome });
      try {
        const merged = mergeMuseConfig(read(file), command);
        actions.push({
          id: t.id, binPath, file, command,
          action: merged.changed ? 'add' : 'skip',
          reason: merged.changed ? 'register jcodemunch' : 'already registered'
        });
      } catch (e) {
        actions.push({ id: t.id, binPath, file, action: 'error', reason: String((e && e.message) || e) });
      }
      continue;
    }
    const listed = runFn(binPath, t.list);
    const present = listed.status === 0 && new RegExp(`(^|[^A-Za-z0-9_])${NAME}([^A-Za-z0-9_]|$)`).test(listed.stdout);
    if (present) {
      actions.push({ id: t.id, binPath, action: 'skip', reason: 'already registered' });
    } else if (listed.status !== 0 && listed.stdout.trim()) {
      actions.push({ id: t.id, binPath, action: 'error', reason: (listed.stderr || listed.stdout).slice(-300) });
    } else {
      actions.push({ id: t.id, binPath, command, action: 'add', reason: 'register jcodemunch' });
    }
  }
  return { command, home, xdgConfigHome, actions };
}

export function applyMcpRegistration(plan, { env = {} } = {}) {
  const results = [];
  const command = plan && plan.command;
  const home = plan && plan.home;
  const xdgConfigHome = plan && plan.xdgConfigHome;
  for (const a of (plan && plan.actions) || []) {
    if (a.action !== 'add') { results.push({ ...a, applied: false }); continue; }
    if (a.id === 'claude') {
      try { results.push({ ...a, applied: true, ...applyClaudeRegistration({ home, command }) }); }
      catch (e) { results.push({ ...a, applied: false, error: String((e && e.message) || e) }); }
      continue;
    }
    if (a.id === 'muse') {
      try { results.push({ ...a, applied: true, ...applyMuseRegistration({ home, xdgConfigHome, file: a.file, command }) }); }
      catch (e) { results.push({ ...a, applied: false, error: String((e && e.message) || e) }); }
      continue;
    }
    const args = addArgs(a.id, command);
    if (!args) { results.push({ ...a, applied: false, error: 'no add command' }); continue; }
    const r = run(a.binPath, args, { env });
    results.push({ ...a, applied: r.status === 0, cmd: r.cmd, status: r.status, stdout: r.stdout, stderr: r.stderr });
  }
  return { command, results };
}

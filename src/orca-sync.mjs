import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';
import { backupFile } from './backup.mjs';

const BIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._@+-]{0,63}$/;
const isExecutable = (file) => {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch { return false; }
};
const canWriteDir = (dir) => {
  // Preview must not create directories. If the leaf exists it must be writable;
  // if absent, the nearest existing ancestor must be writable and apply creates it.
  let st = null;
  try { st = fs.statSync(dir); } catch {}
  if (st) {
    if (!st.isDirectory()) return false;
    try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; }
  }
  let d = path.dirname(dir);
  for (;;) {
    try { fs.accessSync(d, fs.constants.W_OK); return true; } catch {}
    const parent = path.dirname(d);
    if (parent === d) return false;
    d = parent;
  }
};

function searchDirs(home, root, extra = []) {
  const dirs = [
    ...extra,
    ...(process.env.PATH || '').split(path.delimiter).filter(Boolean),
    path.join(home, '.local', 'bin'),
    path.join(root, '.agents', 'bin'),
    path.join(home, '.minimax-code', 'bin'),
    path.join(home, '.minimax', 'bin'),
    path.join(home, '.mcode', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.cargo', 'bin'),
    '/usr/local/bin', '/usr/bin', '/bin',
    '/home/orca/.local/bin', '/home/mlk/.local/bin'
  ];
  const nvm = path.join(home, '.nvm', 'versions', 'node');
  try { for (const v of fs.readdirSync(nvm)) dirs.push(path.join(nvm, v, 'bin')); } catch {}
  return [...new Set(dirs)];
}

// Plan only; never writes. A missing binary is reported, not guessed. A target
// that already exists is a conflict, not something we overwrite.
export function planOrcaSync(scan, strategy, { home = P.HOME, root = P.ROOT, dataDir = P.DATA_DIR, extraDirs = [] } = {}) {
  const hasStrategy = !!(strategy && Array.isArray(strategy.agents));
  const enabled = new Set(
    (hasStrategy ? strategy.agents : [])
      .filter((a) => a && a.enabled).map((a) => a.id)
  );
  const dirs = searchDirs(home, root, extraDirs);
  const targets = [path.join(home, '.local', 'bin'), path.join(root, '.agents', 'bin')];
  const targetDir = targets.find(canWriteDir) || null;
  const out = [];
  for (const a of (scan && scan.agents) || []) {
    if (!a || !a.id || !BIN_NAME.test(String(a.bin || ''))) continue;
    if (hasStrategy && !enabled.has(a.id)) continue;
    if (a.ready) continue;
    const source = dirs.map((d) => path.join(d, a.bin)).find(isExecutable) || null;
    if (!source) {
      out.push({ agent: a.id, bin: a.bin, action: 'missing', reason: 'not found in known bin dirs' });
      continue;
    }
    if (!targetDir) {
      out.push({ agent: a.id, bin: a.bin, action: 'error', source, reason: 'no writable target bin dir' });
      continue;
    }
    const target = path.join(targetDir, a.bin);
    let existing = null;
    try { existing = fs.readlinkSync(target); } catch {}
    if (existing) {
      const resolved = path.resolve(path.dirname(target), existing);
      if (path.resolve(resolved) === path.resolve(source)) {
        out.push({ agent: a.id, bin: a.bin, action: 'skip', source, target, reason: 'already linked' });
      } else {
        out.push({ agent: a.id, bin: a.bin, action: 'error', source, target, reason: `target already links to ${existing}` });
      }
      continue;
    }
    if (fs.existsSync(target)) {
      out.push({ agent: a.id, bin: a.bin, action: 'error', source, target, reason: 'target exists and is not a symlink' });
      continue;
    }
    out.push({ agent: a.id, bin: a.bin, action: 'symlink', source, target });
  }
  // Claude Code/Orca MCP registration is per Unix account. Sync is the place
  // that writes the orca account's config, so the checkbox also fixes MCP.
  const claudeConfig = path.join(home, '.claude.json');
  const script = path.join(root, 'mcp', 'capabilities.mjs');
  const desired = {
    type: 'stdio',
    command: process.execPath,
    args: [script],
    env: { AGENT2MIND_CAPABILITIES: path.join(dataDir, 'capabilities.json') }
  };
  let existing = null;
  try { existing = JSON.parse(fs.readFileSync(claudeConfig, 'utf8')); } catch (e) {
    if (e && e.code !== 'ENOENT') {
      out.push({ agent: 'claude', bin: 'claude', action: 'error', target: claudeConfig, reason: 'existing .claude.json is not valid JSON' });
      return { targetDir, actions: out };
    }
  }
  const current = existing && existing.mcpServers && existing.mcpServers.agent2mind;
  const same = current && current.type === desired.type && current.command === desired.command
    && JSON.stringify(current.args) === JSON.stringify(desired.args)
    && JSON.stringify(current.env) === JSON.stringify(desired.env);
  if (same) {
    out.push({ agent: 'claude', bin: 'claude', action: 'skip', target: claudeConfig, reason: 'MCP already registered' });
  } else if (existing && existing.mcpServers && typeof existing.mcpServers !== 'object') {
    out.push({ agent: 'claude', bin: 'claude', action: 'error', target: claudeConfig, reason: 'mcpServers is not an object' });
  } else if (!canWriteDir(path.dirname(claudeConfig))) {
    out.push({ agent: 'claude', bin: 'claude', action: 'error', target: claudeConfig, reason: 'no writable .claude.json directory' });
  } else {
    out.push({ agent: 'claude', bin: 'claude', action: 'mcp', target: claudeConfig, script, desired, reason: current ? 'update agent2mind MCP registration' : 'register agent2mind MCP server' });
  }
  return { targetDir, actions: out };
}

export function applyOrcaSync(plan) {
  const actions = (plan && plan.actions) || [];
  const done = [];
  const backupStamp = new Date().toISOString().replace(/[:.]/g, '-');
  for (const a of actions) {
    if (a.action === 'symlink') {
      try {
        fs.mkdirSync(path.dirname(a.target), { recursive: true });
        fs.symlinkSync(a.source, a.target);
        done.push({ ...a, applied: true });
      } catch (e) {
        done.push({ ...a, applied: false, error: String((e && e.message) || e) });
      }
      continue;
    }
    if (a.action !== 'mcp') continue;
    try {
      let config = {};
      try { config = JSON.parse(fs.readFileSync(a.target, 'utf8')); } catch (e) {
        if (!e || e.code !== 'ENOENT') throw new Error('existing .claude.json is not valid JSON');
      }
      config.mcpServers = { ...(config.mcpServers || {}), agent2mind: a.desired };
      const backup = backupFile(a.target, backupStamp);
      fs.mkdirSync(path.dirname(a.target), { recursive: true });
      fs.writeFileSync(a.target, JSON.stringify(config, null, 2) + '\n');
      fs.chmodSync(a.target, 0o600);
      done.push({ ...a, applied: true, backup });
    } catch (e) {
      done.push({ ...a, applied: false, error: String((e && e.message) || e) });
    }
  }
  return done;
}

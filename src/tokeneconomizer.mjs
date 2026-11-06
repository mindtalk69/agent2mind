import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import * as P from './paths.mjs';
import { which } from './scan.mjs';

// TokenEconomizer is a plugin for the coding agents themselves, not a project
// file generator: the clone is shared, while each agent's registration and the
// learned state live in that user's home. Everything here is read from real
// files or the agent CLIs; nothing is inferred from a version string.

const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const exists = (p) => { try { return fs.existsSync(p); } catch { return false; } };

export const TE_AGENTS = ['claude', 'codex', 'pi', 'opencode', 'hermes'];

export function tePaths(home = P.HOME) {
  return {
    home,
    state: path.join(home, '.tokeneconomizer'),
    claudePlugins: path.join(home, '.claude', 'plugins', 'installed_plugins.json'),
    codexConfig: path.join(home, '.codex', 'config.toml'),
    piSettings: path.join(home, '.pi', 'agent', 'settings.json'),
    piGit: path.join(home, '.pi', 'agent', 'git'),
    opencodePlugin: path.join(home, '.config', 'opencode', 'plugins', 'tokeneconomizer.ts'),
    hermesPlugin: path.join(home, '.hermes', 'plugins', 'tokeneconomizer'),
    hermesConfig: path.join(home, '.hermes', 'config.yaml'),
    opencodeSource: (clone) => path.join(clone, 'plugin', 'opencode', 'tokeneconomizer.ts'),
    hermesSource: (clone) => path.join(clone, 'plugin', 'hermes')
  };
}

// The clone may live anywhere; keep the README's default first, then the two
// common layouts, and always let TOKENECONOMIZER_DIR win.
export function findTeClone(home = P.HOME, env = process.env) {
  const candidates = [
    env.TOKENECONOMIZER_DIR ? path.resolve(env.TOKENECONOMIZER_DIR) : null,
    path.join(home, 'TokenEconomizer'),
    path.join(home, 'projects', 'TokenEconomizer'),
    path.join(home, 'src', 'TokenEconomizer')
  ].filter(Boolean);
  for (const dir of candidates) {
    if (exists(path.join(dir, 'plugin', 'scripts', 'te'))) return dir;
  }
  return null;
}

function claudePlugin(p) {
  const raw = read(p);
  if (!raw) return false;
  try {
    const data = JSON.parse(raw);
    return Object.keys(data.plugins || {}).some((key) => /^tokeneconomizer@/i.test(key));
  } catch { return false; }
}

function tomlSection(raw, header) {
  const re = new RegExp('^' + header.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*$', 'm');
  const m = raw.match(re);
  if (!m) return null;
  const rest = raw.slice(m.index + m[0].length);
  const next = rest.search(/^\[/m);
  return next === -1 ? rest : rest.slice(0, next);
}

function codexPlugin(file) {
  const raw = read(file);
  if (!raw) return false;
  const body = tomlSection(raw, '[plugins."tokeneconomizer@tokeneconomizer"]');
  if (body == null) return false;
  // Codex writes `enabled = true`; a section with no flag is installed too.
  return !/^\s*enabled\s*=\s*false\s*$/im.test(body);
}

function namesIn(dir, pattern, depth = 4) {
  if (!exists(dir) || depth < 0) return false;
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return false; }
  for (const e of entries) {
    if (pattern.test(e.name)) return true;
    if (e.isDirectory() && depth > 0 && namesIn(path.join(dir, e.name), pattern, depth - 1)) return true;
  }
  return false;
}

function piPlugin(paths) {
  const raw = read(paths.piSettings);
  if (raw) {
    try {
      const data = JSON.parse(raw);
      const list = [...(data.packages || []), ...(data.extensions || [])];
      if (list.some((x) => /tokeneconomizer/i.test(String(x)))) return true;
    } catch { /* keep looking at the git checkout */ }
  }
  return namesIn(paths.piGit, /tokeneconomizer/i, 4);
}

function opencodePlugin(paths, clone) {
  let st;
  try { st = fs.lstatSync(paths.opencodePlugin); } catch { return false; }
  if (st.isSymbolicLink()) {
    if (!clone) return true;
    try { return fs.realpathSync(paths.opencodePlugin) === fs.realpathSync(paths.opencodeSource(clone)); } catch { return false; }
  }
  return /tokeneconomizer/i.test(read(paths.opencodePlugin) || '');
}

function hermesLinked(paths, clone) {
  let st;
  try { st = fs.lstatSync(paths.hermesPlugin); } catch { return false; }
  if (st.isSymbolicLink()) {
    if (!clone) return true;
    try { return fs.realpathSync(paths.hermesPlugin) === fs.realpathSync(paths.hermesSource(clone)); } catch { return false; }
  }
  try { return st.isDirectory() && fs.readdirSync(paths.hermesPlugin).length > 0; } catch { return false; }
}

// `hermes plugins enable` records the plugin in plugins.enabled in config.yaml.
// A link alone still shows "not enabled" in `hermes plugins list`.
function hermesEnabled(paths) {
  const raw = read(paths.hermesConfig) || '';
  return /^\s*-\s*tokeneconomizer\s*$/m.test(raw);
}

// The dashboard runs as the agent account, so inspect that account's home. The
// cli/plan paths accept another home only for tests and fixtures.
export function inspectTokeneconomizer({ home = P.HOME, python } = {}) {
  const paths = tePaths(home);
  const clone = findTeClone(home);
  const te = clone ? path.join(clone, 'plugin', 'scripts', 'te') : null;
  const linked = {
    opencode: opencodePlugin(paths, clone),
    hermes: hermesLinked(paths, clone)
  };
  const agents = {
    claude: claudePlugin(paths.claudePlugins),
    codex: codexPlugin(paths.codexConfig),
    pi: piPlugin(paths),
    opencode: linked.opencode,
    hermes: linked.hermes && hermesEnabled(paths)
  };
  const installedAgents = TE_AGENTS.filter((id) => agents[id]);
  const bins = Object.fromEntries(TE_AGENTS.map((id) => [id, which(id)]));
  const py = python !== undefined ? python : (which('python3') || which('python'));
  return {
    home,
    clone,
    cloneExists: !!clone,
    te,
    python: py,
    state: exists(paths.state),
    agents,
    linked,
    installedAgents,
    installed: installedAgents.length > 0,
    ready: !!(clone && py && installedAgents.length),
    bins
  };
}

function command(agent, cmd, args, extra = {}) {
  return { agent, action: 'command', cmd, args, line: [cmd, ...args].join(' '), ...extra };
}

// A plan never writes. It is built from the same status the dashboard shows, so
// an agent that is already registered is not touched and a missing binary is
// reported instead of invented.
export function planTokeneconomizer({ home = P.HOME, env = process.env, bins } = {}) {
  const status = inspectTokeneconomizer({ home });
  const available = bins || status.bins;
  const clone = status.clone || (env.TOKENECONOMIZER_DIR ? path.resolve(env.TOKENECONOMIZER_DIR) : path.join(home, 'TokenEconomizer'));
  const actions = [];

  if (!status.clone) {
    actions.push({
      agent: '*', action: 'clone', cmd: 'git', args: ['clone', 'https://github.com/microsoft/TokenEconomizer.git', clone],
      line: `git clone https://github.com/microsoft/TokenEconomizer.git ${clone}`, reason: 'clone is missing'
    });
  }
  const paths = tePaths(home);
  if (available.claude && !status.agents.claude) {
    actions.push(command('claude', 'claude', ['plugin', 'marketplace', 'add', clone]));
    actions.push(command('claude', 'claude', ['plugin', 'install', 'tokeneconomizer@tokeneconomizer']));
  }
  if (available.codex && !status.agents.codex) {
    actions.push(command('codex', 'codex', ['plugin', 'marketplace', 'add', clone]));
    actions.push(command('codex', 'codex', ['plugin', 'add', 'tokeneconomizer@tokeneconomizer']));
  }
  if (available.pi && !status.agents.pi) {
    actions.push(command('pi', 'pi', ['install', 'git:github.com/microsoft/TokenEconomizer']));
  }
  if (available.opencode && !status.agents.opencode) {
    const source = paths.opencodeSource(clone);
    actions.push(exists(source)
      ? { agent: 'opencode', action: 'symlink', source, target: paths.opencodePlugin, line: `link ${source} → ${paths.opencodePlugin}` }
      : { agent: 'opencode', action: 'skip', line: `link ${source} → ${paths.opencodePlugin}`, reason: 'opencode plugin is missing from the clone; update it with git pull' });
  }
  if (available.hermes && !status.agents.hermes) {
    const source = paths.hermesSource(clone);
    if (!exists(source)) {
      actions.push({ agent: 'hermes', action: 'skip', line: `link ${source} → ${paths.hermesPlugin}`, reason: 'hermes plugin is missing from the clone; update it with git pull' });
    } else {
      if (!status.linked.hermes) actions.push({ agent: 'hermes', action: 'symlink', source, target: paths.hermesPlugin, line: `link ${source} → ${paths.hermesPlugin}` });
      // A link is not an enable: Hermes still lists it as "not enabled".
      if (!hermesEnabled(paths)) actions.push(command('hermes', 'hermes', ['plugins', 'enable', 'tokeneconomizer']));
    }
  }
  return { home, clone, cloneTarget: clone, status, available: TE_AGENTS.filter((id) => available[id]), actions };
}

function spawnRun(cmd, args, { env = {}, timeout = 120000 } = {}) {
  const r = spawnSync(cmd, args, {
    encoding: 'utf8', timeout, input: '', env: { ...process.env, ...env }
  });
  return {
    status: r.status, signal: r.signal,
    stdout: String(r.stdout || '').trim(), stderr: String(r.stderr || '').trim()
  };
}

export function applyTokeneconomizer(plan, { run = spawnRun, env = {} } = {}) {
  const results = [];
  for (const action of plan.actions || []) {
    if (action.action === 'skip') {
      results.push({ ...action, cmd: action.line, status: 0, stdout: action.reason || 'skipped', stderr: '' });
      continue;
    }
    if (action.action === 'symlink') {
      if (!exists(action.source)) {
        results.push({ ...action, cmd: action.line, status: 1, stdout: '', stderr: `source missing: ${action.source}` });
        continue;
      }
      try {
        fs.mkdirSync(path.dirname(action.target), { recursive: true });
        let existing = null;
        try { existing = fs.lstatSync(action.target); } catch { /* absent */ }
        if (existing) {
          const linked = existing.isSymbolicLink() && fs.readlinkSync(action.target) === action.source;
          results.push({ ...action, cmd: action.line, status: linked ? 0 : 1, stdout: linked ? 'already linked' : '', stderr: linked ? '' : `target exists: ${action.target}` });
        } else {
          fs.symlinkSync(action.source, action.target);
          results.push({ ...action, cmd: action.line, status: 0, stdout: 'linked', stderr: '' });
        }
      } catch (e) {
        results.push({ ...action, cmd: action.line, status: 1, stdout: '', stderr: String(e.message || e) });
      }
      continue;
    }
    if (action.action === 'clone') {
      try { fs.mkdirSync(path.dirname(action.args[2]), { recursive: true }); } catch { /* git reports it */ }
    }
    const r = run(action.cmd, action.args, { env });
    results.push({ ...action, cmd: action.line, ...r });
  }
  const status = inspectTokeneconomizer({ home: plan.home });
  return { results, status, ok: results.every((r) => r.status === 0) && status.installed };
}

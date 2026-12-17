import fs from 'node:fs';
import path from 'node:path';
import { hostname, userInfo } from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { setImmediate as yieldToLoop } from 'node:timers/promises';
import { execFileAsync } from './exec-file.mjs';
import { AGENTS, byId, COORDINATORS, EXCLUDED, envVar, runTemplate, a2aModelsError } from './agents.mjs';
import * as P from './paths.mjs';
import { parseRoutingLog, classify } from './health.mjs';
import { codexRunnableModels, providerModels } from './providers.mjs';
import { FALLBACK as AGY_FALLBACK_MODELS, parseAgyModelsOutput } from './agy.mjs';
import { detectStack } from './stack.mjs';
import { projectIcon } from './project-icon.mjs';
import { docPresence } from './docs.mjs';
import { loadA2AConfig } from './runtimes/a2a.mjs';

const exec = execFileAsync;
const execText = async (bin, args, options) => (await exec(bin, args, options)).stdout;

const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const exists = (p) => { try { return fs.statSync(p); } catch { return null; } };

// A bin is a command name, never a path. Without this guard, `which('../../…')`
// path.joins out of PATH and `/api/agents/probe` executes an arbitrary file as orca.
const BIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._@+-]{0,63}$/;

// Windows lists executables on PATH with ';' and resolves them through PATHEXT,
// so a bare `codex` is really `codex.cmd` there. Both are handled here.
const PATH_EXT = process.platform === 'win32'
  ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.COM').split(';').filter(Boolean).map((e) => e.toLowerCase())
  : [];

function candidates(dir, bin) {
  const names = [bin];
  if (PATH_EXT.length) for (const ext of PATH_EXT) names.push(bin + ext);
  return names.map((name) => path.join(dir, name));
}

export function which(bin) {
  if (typeof bin !== 'string' || !BIN_NAME.test(bin)) return null;
  const dirs = [
    ...(process.env.PATH || '').split(path.delimiter),
    path.join(P.HOME, '.local', 'bin'),
    // Repo-local shared installs: the orca service can execute these through the
    // repo ACL even though /home/orca/.local is 700 for the agent shell.
    path.join(P.ROOT, '.agents', 'bin'),
    // Installer-local bins. These are on the interactive shell's PATH but the
    // systemd service does not source .bashrc, so search them explicitly.
    path.join(P.HOME, '.minimax-code', 'bin'),
    path.join(P.HOME, '.minimax', 'bin'),
    path.join(P.HOME, '.mcode', 'bin'),
    path.join(P.HOME, '.npm-global', 'bin'),
    path.join(P.HOME, '.bun', 'bin'),
    path.join(P.HOME, '.cargo', 'bin'),
    '/usr/local/bin', '/usr/bin', '/bin'
  ];
  const nvm = path.join(P.HOME, '.nvm', 'versions', 'node');
  try { for (const v of fs.readdirSync(nvm)) dirs.push(path.join(nvm, v, 'bin')); } catch {}
  for (const d of dirs) { if (!d) continue; for (const f of candidates(d, bin)) if (exists(f)) return f; }
  return null;
}

export function probeBin(bin, { helpArgs = ['--help'] } = {}) {
  const p = which(bin);
  if (!p) return { bin, found: false, path: null, modelFlag: null, effortFlag: null, version: null, help: '', helpArgs };
  const args = Array.isArray(helpArgs) && helpArgs.length ? helpArgs : ['--help'];
  let help = '';
  try {
    const { stdout, stderr } = spawnSync(p, args, { timeout: 6000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    help = (stdout ?? '') + (stderr ?? '');
  } catch {}
  let version = null;
  try { version = execFileSync(p, ['--version'], { timeout: 6000, encoding: 'utf8' }).trim().split('\n')[0]; } catch {}
  const modelFlag = (help.match(/--[a-z-]*model[a-z-]*/) || [])[0] || null;
  const effortFlag = (help.match(/--[a-z-]*effort[a-z-]*/) || [])[0] || null;
  const providerLine = (help.split('\n').find((l) => /provider/i.test(l)) || '').trim().slice(0, 120);
  return { bin, found: true, path: p, modelFlag, effortFlag, version, providerLine, help, helpArgs: args };
}

function accountName() {
  try { return userInfo().username; } catch { return process.env.USER || process.env.LOGNAME || null; }
}

// Read-only evidence for the coordinators (Claude, Hermes, JEV). They are never
// roster agents, so this is the only machine fact the Fleet can show about them:
// whether this account can resolve the CLI. Presence is not a lane.
export function scanCoordinators({ whichFn = which, coordinators = COORDINATORS } = {}) {
  return coordinators.map((c) => {
    const binPath = c.bin ? whichFn(c.bin) : null;
    return { id: c.id, role: c.role, bin: c.bin, found: !!binPath, path: binPath || null };
  });
}

// Models an agent's own CLI lists (e.g. `opencode models`), cached for 6 h. The Orca model
// catalog only exists where the Orca desktop app runs; on a server the CLI is the ground truth.
// A failed or slow listing returns the last good list (or none), never invented ids.
// One line of a CLI model listing. Bare ids (`opencode models`) pass as they are;
// `qwen --list-models` prints `Qwen4-Max (qmodel_latest)` under a `MODEL` header,
// and the CLI accepts either the name or the id, so both are advertised.
const MODEL_ID = /^[A-Za-z0-9][\w.:@/-]*$/;
export function parseModelLine(line) {
  const l = String(line).trim();
  if (/^models?$/i.test(l)) return [];
  // A help heading ("Options:", "Commands:") is never a model id; a CLI listing in --help reached line mode
  // once and cached them (codebuddy, 2026-11-29).
  if (/:$/.test(l)) return [];
  const named = /^(\S+)\s+\(([^()\s]+)\)$/.exec(l);
  if (named) return [named[1], named[2]].filter((m) => MODEL_ID.test(m));
  return MODEL_ID.test(l) ? [l] : [];
}

// A CLI without a listing command can print its model ids in --help instead: codebuddy 2.187.0
// prints `--model <model> ... Currently supported: (default-model, hy3, ...)`. `modelsParse:
// 'supported-list'` reads exactly that parenthesised list; anything else is parsed line by line.
export function parseModelListing(out, how = 'lines') {
  const text = String(out);
  if (how === 'supported-list') {
    const m = /Currently supported:\s*\(([^)]*)\)/.exec(text);
    return m ? [...new Set(m[1].split(',').map((s) => s.trim()).filter((s) => MODEL_ID.test(s)))].slice(0, 1000) : [];
  }
  return [...new Set(text.split('\n').flatMap(parseModelLine))].slice(0, 1000);
}

export function cliModels(def, { file = path.join(P.STATE_DIR, 'cli-models.json'), now = Date.now(), ttlMs = 6 * 3600e3, run = null } = {}) {
  if (!def || !Array.isArray(def.modelsCmd) || !def.bin) return [];
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch {}
  const hit = cache[def.id];
  // A cached list made with another parse mode is not evidence for this one (stale line-parsed headings).
  const last = hit && (hit.parse || 'lines') === (def.modelsParse || 'lines') ? hit.models || [] : [];
  if (last.length && now - Date.parse(hit.at) < ttlMs) return last;
  let models = null;
  try {
    const out = run ? run(def.bin, def.modelsCmd) : execFileSync(def.bin, def.modelsCmd, { timeout: 5000, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    models = parseModelListing(out, def.modelsParse);
  } catch { models = null; }
  if (!models || !models.length) return last;
  cache[def.id] = { at: new Date(now).toISOString(), models, parse: def.modelsParse || 'lines' };
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(cache)); } catch {}
  return models;
}

// Async listings re-read before writing: other listings can finish while this
// command is running, and their successful cache entries must survive.
export async function cliModelsAsync(def, { file = path.join(P.STATE_DIR, 'cli-models.json'), now = Date.now(), ttlMs = 6 * 3600e3, run = execText } = {}) {
  if (!def || !Array.isArray(def.modelsCmd) || !def.bin) return [];
  let cache = {};
  try { cache = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch {}
  const hit = cache[def.id];
  // A cached list made with another parse mode is not evidence for this one (stale line-parsed headings).
  const last = hit && (hit.parse || 'lines') === (def.modelsParse || 'lines') ? hit.models || [] : [];
  if (last.length && now - Date.parse(hit.at) < ttlMs) return last;
  let models;
  try {
    const out = await run(def.bin, def.modelsCmd, { timeout: 5000, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 });
    models = parseModelListing(out, def.modelsParse);
  } catch { return last; }
  if (!models.length) return last;
  try {
    try { cache = JSON.parse(fs.readFileSync(file, 'utf8')) || {}; } catch {}
    cache[def.id] = { at: new Date(now).toISOString(), models, parse: def.modelsParse || 'lines' };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(cache));
  } catch {}
  return models;
}

// providerModels('agy') shells out with spawnSync. The async scan lists the same
// account models here instead, on the shared queue, and keeps the same 10-minute
// freshness for a live listing. A missing binary, a failed listing or an empty
// listing returns the known FALLBACK list directly: calling providerModels('agy')
// here would run another spawnSync on the event loop, which is the blocking path
// this async listing exists to avoid.
const AGY_MODELS_TTL = 10 * 60e3;
const agyModelsCache = { at: 0, models: null };

async function agyModelsAsync(run, now = Date.now()) {
  if (!AGENTS.some((def) => def.id === 'agy' && def.runtime !== 'a2a')) return null;
  if (agyModelsCache.models && now - agyModelsCache.at < AGY_MODELS_TTL) return agyModelsCache.models;
  const bin = which('agy');
  if (!bin) return AGY_FALLBACK_MODELS;
  try {
    const models = parseAgyModelsOutput(await run(bin, ['models'], { timeout: 5000, encoding: 'utf8' }));
    if (!models.length) return AGY_FALLBACK_MODELS;
    agyModelsCache.at = now;
    agyModelsCache.models = models;
    return models;
  } catch { return AGY_FALLBACK_MODELS; }
}

export function readCatalog() {
  const raw = read(P.CATALOG);
  if (!raw) return {};
  let j; try { j = JSON.parse(raw); } catch { return {}; }
  const entries = Array.isArray(j) ? j : (j.entries || []);
  const out = {};
  for (const e of entries) {
    const models = (e.discovered && e.discovered.models) || [];
    out[e.agent] = { models: models.map((m) => ({ id: m.id, label: m.label || m.id, isDefault: !!m.isDefault })), at: (e.discovered && e.discovered.at) || null };
  }
  return out;
}

export function dispatcherBranches(raw = read(P.DISPATCH)) {
  const source = raw || '';
  const cmdRun = source.match(/^cmd_run\(\)[ \t]*\{([\s\S]*?)^}/m)?.[1] || '';
  const whitelist = cmdRun.match(/^[ \t]*case[ \t]+\$agent[ \t]+in[ \t]+([a-z][a-z0-9_-]*(?:\|[a-z][a-z0-9_-]*)*)\)[ \t]*;;/m)?.[1];
  const runAgent = source.match(/^run_agent\(\)[ \t]*\{([\s\S]*?)^}/m)?.[1] || '';
  const ids = whitelist ? whitelist.split('|') : [...runAgent.matchAll(/^[ \t]*([a-z][a-z0-9_-]*)\)/gm)].map((m) => m[1]);
  return { ids: new Set(ids), generic: source.includes('run_template()') };
}

// default flags live in the dispatcher: `codex) need codex; codex exec ${CODEX_FLAGS:---approve-for-me} "$prompt" ;;`
export function readDispatcherDefaults(raw = read(P.DISPATCH)) {
  const out = {};
  if (!raw) return out;
  const re = /^\s*([a-z][a-z0-9]*)\)\s*need\s+\w+;\s*\w+\s+\w*\s*\$\{([A-Z_]+):-([^}]*)\}/gm;
  let m;
  while ((m = re.exec(raw))) out[m[1]] = { var: m[2], base: m[3].trim(), known: true };
  const re2 = /^\s*([a-z][a-z0-9]*)\)\s*need\s+\w+;\s*\w+\s+\w*\s*\$\{([A-Z_]+):-\}/gm;
  while ((m = re2.exec(raw))) if (!out[m[1]]) out[m[1]] = { var: m[2], base: '', known: true };
  // agy is wrapped in `script -qec`, so the generic regex above does not see its
  // default. Keep --dangerously-skip-permissions when a model flag is applied,
  // otherwise headless agy blocks on approval prompts.
  const agy = raw.match(/agy\)[\s\S]*?\$\{AGY_FLAGS:-([^}]*)\}/);
  if (agy) out.agy = { var: 'AGY_FLAGS', base: agy[1].trim(), known: true };
  // codebuddy is invoked as `codebuddy -p ${CODEBUDDY_FLAGS:-...}`, which the generic
  // regex above misses because of the -p flag.
  const cb = raw.match(/codebuddy\)[\s\S]*?\$\{CODEBUDDY_FLAGS:-([^}]*)\}/);
  if (cb) out.codebuddy = { var: 'CODEBUDDY_FLAGS', base: cb[1].trim(), known: true };
  return out;
}

// flags currently exported in dotfiles / env file: VAR="..." or VAR=-...
export function readEnvFlags() {
  const files = [P.PROFILE, P.BASHRC, P.ENV_FILE];
  const out = {};
  for (const f of files) {
    const raw = read(f);
    if (!raw) continue;
    for (const line of raw.split('\n')) {
      const m = line.match(/^\s*export\s+([A-Z][A-Z0-9_]*)=(?:"([^"]*)"|'([^']*)'|(\S+))/);
      if (!m || !m[1].endsWith('_FLAGS')) continue;
      let value = m[2] ?? m[3] ?? m[4] ?? '';
      // env.sh writes defaults as X="${X-value}" (T31; earlier builds wrote ${X:-value}); the
      // configured value is the default part.
      const def = value.match(/^\$\{([A-Z][A-Z0-9_]*):?-(.*)\}$/);
      if (def && def[1] === m[1]) value = def[2];
      out[m[1]] = { value, file: f };
    }
  }
  return out;
}

export function readPiSettings() {
  const f = path.join(P.HOME, '.pi', 'agent', 'settings.json');
  const raw = read(f);
  if (!raw) return null;
  try { const j = JSON.parse(raw); return { file: f, provider: j.defaultProvider, model: j.defaultModel }; } catch { return null; }
}

export function readPiModels(file = path.join(P.HOME, '.pi', 'agent', 'models.json')) {
  try {
    const providers = JSON.parse(fs.readFileSync(file, 'utf8'))?.providers;
    if (!providers || typeof providers !== 'object' || Array.isArray(providers)) return [];
    const models = [];
    for (const [provider, config] of Object.entries(providers)) {
      if (!config || typeof config !== 'object' || !Array.isArray(config.models)) continue;
      for (const model of config.models) {
        if (typeof model?.id === 'string') models.push(qualifyPiModel(model.id, provider));
      }
    }
    return models;
  } catch { return []; }
}

export function qualifyPiModel(model, provider) {
  if (typeof provider === 'string' && provider && typeof model === 'string' && model && !model.includes('/')) {
    return `${provider}/${model}`;
  }
  return model;
}

// Codex keeps its effective model and provider in ~/.codex/config.toml, not in a
// `_FLAGS` variable. With a custom provider (Azure, an internal gateway, …) that
// `model` is the deployment name the endpoint serves, so a `--model` exported from
// env.sh would override it with the wrong name. Parse the file so the dashboard
// reports what codex will actually run.
export function readCodexConfig(file = path.join(P.HOME, '.codex', 'config.toml')) {
  const raw = read(file) || '';
  const one = (re) => (raw.match(re) || [])[1] || null;
  // Read the [[model_providers.*]] tables so the active provider's own endpoint wins.
  // A single first-`base_url` match would report whichever provider happens to appear
  // first in the file.
  const providers = {};
  let scope = null;
  for (const line of raw.split('\n')) {
    const t = line.trim();
    if (t.startsWith('[')) {
      const m = t.match(/^\[model_providers\.([A-Za-z0-9_.-]+)\]$/);
      scope = m ? m[1] : null;
      if (m && !providers[scope]) providers[scope] = { name: null, baseUrl: null, envKey: null, wireApi: null };
      continue;
    }
    if (!scope) continue;
    const kv = t.match(/^([A-Za-z0-9_]+)\s*=\s*"([^"]*)"/);
    const key = kv && { name: 'name', base_url: 'baseUrl', env_key: 'envKey', wire_api: 'wireApi' }[kv[1]];
    if (key) providers[scope][key] = kv[2];
  }
  const provider = one(/^\s*model_provider\s*=\s*"([^"]+)"/m) || one(/^\s*provider\s*=\s*"([^"]+)"/m);
  const block = provider ? providers[provider] : null;
  const providerSource = !provider ? null : block ? 'config' : 'config-missing-block';
  // Codex's own provider block wins. Only when the active block is missing does the
  // Azure endpoint agent2mind knows about stand in — the model is still a deployment
  // name there, so it must not fall back to a --model flag.
  let baseUrl = block?.baseUrl || null;
  let envKey = block?.envKey || null;
  let source = providerSource;
  if (!baseUrl && providers.azure?.baseUrl) {
    baseUrl = providers.azure.baseUrl;
    envKey = envKey || providers.azure.envKey || null;
    source = 'azure-fallback';
  }
  if (!baseUrl) {
    const endpoint = process.env.AZURE_OPENAI_ENDPOINT || process.env.CODEX_AZURE_BASE_URL || null;
    if (endpoint) { baseUrl = endpoint.replace(/\/+$/, ''); source = 'env-fallback'; }
  }
  return {
    file,
    present: !!raw,
    // `#model = …` is a commented-out leftover from another provider, never the value.
    model: one(/^\s*model\s*=\s*"([^"]+)"/m),
    provider,
    baseUrl,
    envKey,
    providerSource: source,
    providers
  };
}

// A provider other than codex's built-in OpenAI one owns the model name, so config.toml
// — not a --model flag — is the source of truth for it.
export function codexModelInConfig(cfg) {
  return !!(cfg && cfg.present && cfg.model && cfg.provider && cfg.provider !== 'openai');
}

// Providers whose model is a plain vendor model id, where a --model choice is meaningful.
const GOOSE_FIRST_PARTY = new Set(['openai', 'anthropic', 'google', 'xai', 'ollama', 'openrouter']);

// Goose keeps the active provider and each provider's model in ~/.config/goose/config.yaml
// (a small flat YAML subset: `active_provider:` plus `providers:` with 2-space children).
// On Azure the model is the deployment name, so a --model flag would point goose at a
// deployment its endpoint does not serve.
export function readGooseConfig(file = path.join(P.HOME, '.config', 'goose', 'config.yaml')) {
  return { file, ...parseGooseConfig(read(file) || '') };
}

export function parseGooseConfig(raw) {
  const scalars = {};
  const providers = {};
  let inProviders = false;
  let current = null;
  const unquote = (v) => String(v || '').replace(/^['"]|['"]$/g, '');
  for (const line of raw.split('\n')) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const indent = line.match(/^[ ]*/)[0].length;
    const kv = t.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
    if (!kv) continue;
    const [, key, value] = kv;
    if (indent === 0) {
      inProviders = key === 'providers';
      current = null;
      if (!inProviders) scalars[key] = unquote(value);
      continue;
    }
    if (!inProviders) continue;
    if (indent === 2) { current = key; if (!providers[current]) providers[current] = { model: null, enabled: false }; continue; }
    if (!current) continue;
    if (key === 'model') providers[current].model = unquote(value);
    else if (key === 'enabled') providers[current].enabled = /^true$/i.test(String(value).trim());
  }
  const provider = scalars.active_provider || scalars.GOOSE_PROVIDER || null;
  const fromDeployment = scalars.AZURE_OPENAI_DEPLOYMENT_NAME || scalars.AZURE_FOUNDRY_MODEL || scalars.GOOSE_MODEL || null;
  const active = provider ? providers[provider] : null;
  const model = (active && active.model) || fromDeployment || null;
  const fallbacks = Object.entries(providers)
    .filter(([name, p]) => p.model && name !== provider)
    .map(([name, p]) => ({ name, model: p.model }));
  const url = scalars.AZURE_OPENAI_ENDPOINT || scalars.AZURE_FOUNDRY_ENDPOINT || scalars.GOOSE_PROVIDER_URL || null;
  return { present: !!raw, provider, model, providers, fallbacks, baseUrl: url, scalars };
}

// Azure/Foundry (and any gateway named by a custom provider) makes the YAML model the
// deployment goose will call, so it wins over the flag.
export function gooseModelInConfig(cfg) {
  return !!(cfg && cfg.present && cfg.model && cfg.provider && !GOOSE_FIRST_PARTY.has(String(cfg.provider).toLowerCase()));
}

// Kimi stores its login/default in ~/.kimi-code/config.toml. The CLI's own error
// message names `default_model` as the setting, so read that key rather than
// trying to model the provider tables. This is display evidence, not authority:
// an explicit --model/KIMI_FLAGS still wins, because kimi supports -m.
export function readKimiConfig(file = path.join(P.HOME, '.kimi-code', 'config.toml')) {
  const raw = read(file);
  const present = raw != null;
  const m = present ? raw.match(/^\s*default_model\s*=\s*["']?([^"'\s#]+)/m) : null;
  return { file, present, model: m ? m[1] : null };
}

export function readAiderConfig(file = path.join(P.HOME, '.aider.conf.yml')) {
  const raw = read(file);
  const present = raw != null;
  const m = present ? raw.match(/^model:\s*["']?([^"'\s#]+)/m) : null;
  return { file, present, model: m ? m[1] : null };
}

// CodeBuddy has no verified --model flag; the model the CLI runs is the `model` key in
// ~/.codebuddy/settings.json (written by its own /model picker). Read it so the lane
// reports a real model instead of "assigned without a model". Each account has its own
// file, so mlk and orca can legitimately report different values.
export function readCodebuddySettings(file = path.join(P.HOME, '.codebuddy', 'settings.json')) {
  const raw = read(file);
  const present = raw != null;
  let model = null;
  if (present) {
    try {
      const j = JSON.parse(raw);
      if (j && typeof j.model === 'string' && j.model.trim()) model = j.model.trim();
    } catch { /* unreadable settings: present, but no model */ }
  }
  return { file, present, model };
}

const KILO_CONFIG = '~/.config/kilo/kilo.jsonc';
const KILO_STATE = '~/.local/state/kilo/model.json';

export function readKiloModel({ configFile = P.expand(KILO_CONFIG), stateFile = P.expand(KILO_STATE) } = {}) {
  try {
    // Keep quoted strings (including escaped quotes and URLs) when stripping comments.
    const config = read(configFile)?.replace(/("(?:\\[\s\S]|[^"\\])*")|\/\/[^\r\n]*|\/\*[\s\S]*?\*\//g,
      (_match, quoted) => quoted ?? ' ');
    const model = JSON.parse(config ?? 'null')?.model;
    if (typeof model === 'string' && model.includes('/')) return { model, source: KILO_CONFIG };
  } catch { /* fall back to the model picker state */ }
  try {
    // Headless Kilo runs in code mode.
    const { providerID, modelID } = JSON.parse(read(stateFile) ?? 'null')?.model?.code ?? {};
    if (typeof providerID === 'string' && providerID && typeof modelID === 'string' && modelID) {
      return { model: `${providerID}/${modelID}`, source: KILO_STATE };
    }
  } catch { /* invalid model picker state */ }
  return { model: null, source: null };
}

export function orcaVersion() {
  try { return execFileSync('orca', ['--version'], { timeout: 4000, encoding: 'utf8' }).trim(); } catch { return null; }
}

export function isWorktreeCheckout(dir) {
  try { return fs.statSync(path.join(dir, '.git')).isFile() && /^gitdir:\s*.+\/worktrees\//m.test(fs.readFileSync(path.join(dir, '.git'), 'utf8')); } catch { return false; }
}

export function scanProjects() {
  return [...projectEntries((dir) => {
    try { return execFileSync('git', ['-C', dir, 'branch', '--show-current'], { timeout: 4000, encoding: 'utf8' }).trim(); } catch { return null; }
  })].sort(byDispatches);
}

const byDispatches = (a, b) => b.dispatches - a.dispatches;

// The audit only needs project metadata. The full scan probes branches and
// agents separately. Yield between projects so metadata reads don't arrive
// as one synchronous burst on the dashboard loop.
export async function scanProjectInventory() {
  const projects = [];
  for (const project of projectEntries(() => null)) {
    projects.push(project);
    await yieldToLoop();
  }
  return projects.sort(byDispatches);
}

function* projectEntries(branchFor) {
  for (const root of P.PROJECT_ROOTS) {
    let names = [];
    try { names = fs.readdirSync(root); } catch { continue; }
    for (const name of names) {
      const dir = path.join(root, name);
      // A git checkout is the normal shape; a `new --git=false` project is
      // still a fleet project if it carries the marker files. Do not enumerate
      // every unrelated directory under the roots.
      const isRepo = !!exists(path.join(dir, '.git'));
      const hasFleetMarker = !!exists(path.join(dir, 'tasks', 'ROUTING-LOG.md')) || !!exists(path.join(dir, 'docs', 'agents', 'fleet.json'));
      if (!isRepo && !hasFleetMarker) continue;
      // A linked git worktree (".git" is a file pointing at another repo) is a second checkout of
      // a project already listed, not a project of its own.
      if (isWorktreeCheckout(dir)) continue;
      const branch = branchFor(dir);
      const logPath = path.join(dir, 'tasks', 'ROUTING-LOG.md');
      const logRaw = read(logPath);
      const rows = logRaw ? parseRoutingLog(logRaw) : [];
      const briefs = (() => { try { return fs.readdirSync(path.join(dir, 'tasks')).filter((f) => f.startsWith('agent-')).length; } catch { return 0; } })();
      const fleetPath = path.join(dir, 'docs', 'agents', 'fleet.json');
      let fleet = null;
      let fleetAgents = [];
      let fleetUpdated = null;
      try {
        fleet = JSON.parse(read(fleetPath) || '{}');
        fleetAgents = [...new Set((Array.isArray(fleet.lanes) ? fleet.lanes : []).map((l) => l && l.agent).filter(Boolean))];
        fleetUpdated = fleet.updated || null;
      } catch { fleet = null; }
      yield {
        name, dir, branch, briefs,
        dispatches: rows.length,
        lastDispatch: rows.length ? rows[rows.length - 1].date : null,
        hasRoutingLog: !!logRaw, hasFleet: !!exists(fleetPath), fleetPath,
        fleet, fleetAgents, fleetUpdated,
        hasSetupHook: !!exists(path.join(dir, '.agent-setup.sh')),
        // cheap presence check only; the full scan and lint run on demand at /context.
        // One map for both paths, so a key cannot exist in one and not the other.
        docs: docPresence(dir),
        stack: detectStack(dir),
        icon: projectIcon(dir),
        agentsUsed: [...new Set(rows.map((r) => r.agent))],
        failures: sumClasses(rows)
      };
    }
  }
}

function sumClasses(rows) {
  const out = {};
  for (const r of rows) for (const c of classify(r.note)) out[c] = (out[c] || 0) + 1;
  return out;
}

export function scanAgents() {
  return [...agentEntries(cliModels)];
}

function* agentEntries(modelsFor, providerModelsFor = providerModels) {
  const a2aEndpoints = AGENTS.some((def) => def.runtime === 'a2a')
    ? loadA2AConfig()?.endpoints ?? {} : {};
  const catalog = readCatalog();
  const dispatcher = read(P.DISPATCH);
  const dispatch = readDispatcherDefaults(dispatcher);
  const { ids: branches, generic } = dispatcherBranches(dispatcher);
  const env = readEnvFlags();
  const pi = readPiSettings();
  const piModel = qualifyPiModel(pi?.model, pi?.provider);
  const piModels = readPiModels();
  const codex = readCodexConfig();
  const codexManaged = codexModelInConfig(codex);
  const goose = readGooseConfig();
  const gooseManaged = gooseModelInConfig(goose);
  const kimi = readKimiConfig();
  const aider = readAiderConfig();
  const codebuddy = readCodebuddySettings();

  for (const def of AGENTS) {
    const isA2A = def.runtime === 'a2a';
    const binPath = isA2A ? null : which(def.bin);
    const modelsError = isA2A ? a2aModelsError(def.models) : null;
    const a2aModels = isA2A && !modelsError ? def.models : [];
    let note;
    if (isA2A) {
      if (def.models == null) note = 'a2a entry has no models';
      else if (modelsError) note = modelsError;
      else if (typeof def.a2a !== 'string' || !def.a2a.trim()) note = 'a2a entry has no endpoint name';
      else if (!Object.hasOwn(a2aEndpoints, def.a2a)) note = `A2A endpoint '${def.a2a}' is not configured`;
      else {
        const url = a2aEndpoints[def.a2a]?.url;
        if (typeof url !== 'string' || !url.trim()) note = `A2A endpoint '${def.a2a}' has no usable URL`;
      }
    }
    const ready = isA2A ? !note : !!binPath;
    const d = dispatch[def.id] || {};
    const flagsVar = d.var || envVar(def.id);
    const observedFlags = env[flagsVar] ? env[flagsVar].value : (d.base || '');
    const baseFlags = stripModel(observedFlags || d.base || '');
    const modelFromFlags = pickModel(observedFlags);
    const kilo = def.id === 'kilocode' && !modelFromFlags ? readKiloModel() : null;
    const cat = (!isA2A && def.catalog && catalog[def.catalog]) || { models: [] };
    const catModels = cat.models || [];
    const provider = isA2A ? [] : providerModelsFor(def.id);
    const catalogAgeDays = cat.at ? Math.floor((Date.now() - cat.at) / 86400000) : null;
    const model = isA2A
      ? { value: a2aModels[0] ?? null, source: 'agent roster' }
      : def.id === 'pi' && piModel
        ? { value: piModel, source: '~/.pi/agent/settings.json' }
        : def.id === 'codex' && codexManaged
          ? { value: codex.model, source: '~/.codex/config.toml' }
          : def.id === 'goose' && gooseManaged
            ? { value: goose.model, source: '~/.config/goose/config.yaml' }
            : modelFromFlags
              ? { value: modelFromFlags, source: env[flagsVar]?.file || P.DISPATCH }
              : def.id === 'kimi' && kimi.model
                ? { value: kimi.model, source: '~/.kimi-code/config.toml' }
                : def.id === 'aider' && aider.model
                  ? { value: aider.model, source: '~/.aider.conf.yml' }
                  : def.id === 'codebuddy' && codebuddy.model
                  ? { value: codebuddy.model, source: '~/.codebuddy/settings.json' }
                  : kilo?.model
                    ? { value: kilo.model, source: kilo.source }
                    : catModels.length
                      ? { value: (catModels.find((m) => m.isDefault) || catModels[0]).id, source: 'orca catalog default' }
                      : provider.length
                        ? { value: provider[0], source: 'provider catalog' }
                        : { value: null, source: 'unknown' };
    // Keep the agent's advertised catalog separate from the current model:
    // scanAgents adds the current value to `models` so the UI can show it, but
    // that must not make an unadvertised model look verified.
    const advertised = isA2A ? [...a2aModels]
      : [...new Set([...provider, ...catModels.map((m) => m.id), ...modelsFor(binPath ? { ...def, bin: binPath } : def)])];
    if (!isA2A) {
      if (def.catalog === 'pi') {
        for (const piConfiguredModel of [...piModels].reverse()) {
          if (!advertised.includes(piConfiguredModel)) advertised.unshift(piConfiguredModel);
        }
        if (piModel && !advertised.includes(piModel)) advertised.unshift(piModel);
      }
      // A deployment name configured for a custom provider is the model the agent will use,
      // even when the vendor catalog advertises different ids.
      if (def.id === 'codex' && codexManaged && !advertised.includes(codex.model)) advertised.unshift(codex.model);
      if (def.id === 'goose' && gooseManaged && !advertised.includes(goose.model)) advertised.unshift(goose.model);
      if (def.id === 'kimi' && kimi.model && !advertised.includes(kimi.model)) advertised.unshift(kimi.model);
      if (def.id === 'aider' && aider.model && !advertised.includes(aider.model)) advertised.unshift(aider.model);
      if (def.id === 'codebuddy' && codebuddy.model && !advertised.includes(codebuddy.model)) advertised.unshift(codebuddy.model);
      if (kilo?.model && !advertised.includes(kilo.model)) advertised.unshift(kilo.model);
      // cline talks to an OpenAI-compatible endpoint (Azure): the deployment named in its flags is
      // the model it runs; there is no vendor catalog to list it from.
      if (def.id === 'cline' && modelFromFlags && !advertised.includes(modelFromFlags)) advertised.unshift(modelFromFlags);
    }
    const models = [...advertised];
    if (model.value && !models.includes(model.value)) models.unshift(model.value);
    const template = isA2A ? null : runTemplate(def);
    const dispatchSupported = def.dispatchable !== false;
    let dispatchVia = null;
    if (isA2A) dispatchVia = dispatchSupported ? 'a2a' : null;
    else if (!dispatcher) dispatchVia = 'unknown';
    else if (dispatchSupported) {
      if (branches.has(def.id)) dispatchVia = 'branch';
      else if (generic && template && def.headless?.test?.ok === true) dispatchVia = 'template';
    }
    yield {
      id: def.id, lane: def.lane, bin: isA2A ? null : def.bin, binPath, ready,
      ...(isA2A ? { runtime: 'a2a', a2a: def.a2a } : {}),
      ...(note ? { note } : {}),
      flagsVar, baseFlags, dispatcherDefault: d.base ?? '', knownDefault: !!d.known,
      observedFlags, model, models, advertised,
      routerModels: Array.isArray(def.routerModels) ? def.routerModels.filter((id) => typeof id === 'string' && id.trim()).map((id) => id.trim()) : [],
      runnable: def.id === 'codex' ? codexRunnableModels() : [],
      flag: def.flag, effort: def.effort || null, flagVerified: def.flagVerified, flagNote: def.flagNote, headless: def.headless || null, research: def.research || null,
      source: def.source || 'manual', addedAt: def.addedAt || null,
      dispatchable: dispatchSupported && dispatchVia !== null, runTemplate: template, dispatchVia,
      settingsFile: def.settings ? P.expand(def.settings) : null,
      // codex/goose: the file that owns the model, and whether it overrides --model.
      configFile: def.id === 'codex' && codex.present ? codex.file
        : def.id === 'goose' && goose.present ? goose.file
          : def.id === 'kimi' && kimi.present ? kimi.file
            : def.id === 'codebuddy' && codebuddy.present ? codebuddy.file : null,
      configManaged: def.id === 'codex' ? codexManaged : def.id === 'goose' ? gooseManaged : false,
      // aiProvider, not `provider`: the dashboard's Architecture view treats `provider`
      // as the agent's identity (logo, accent), which must stay codex.
      aiProvider: def.id === 'codex' ? codex.provider : def.id === 'goose' ? goose.provider : null,
      providerUrl: def.id === 'codex' ? codex.baseUrl : def.id === 'goose' ? goose.baseUrl : null,
      // 'config' = the agent's own block; 'azure-fallback' / 'env-fallback' = it was missing.
      providerSource: def.id === 'codex' ? codex.providerSource : def.id === 'goose' && goose.present ? 'config' : null,
      providerIncomplete: def.id === 'codex' ? (codexManaged && !codex.baseUrl) : def.id === 'goose' ? (gooseManaged && !goose.baseUrl) : false,
      // goose: other configured providers (e.g. a second Azure deployment ready as a fallback).
      providerFallbacks: def.id === 'goose' && goose.fallbacks.length ? goose.fallbacks : null,
      catalogAgeDays,
      openrouter: def.openrouter || 'vendor', orPrefix: def.orPrefix ?? null, orNote: def.orNote || '',
      canWrite: canWrite(def)
    };
  }
}

function canWrite(def) {
  const targets = [P.ENV_FILE, P.PROFILE, P.BASHRC];
  if (def.settings) targets.push(P.expand(def.settings));
  return targets.some((t) => { try { fs.accessSync(path.dirname(t), fs.constants.W_OK); return true; } catch { return false; } });
}

// Keep the working base flags while removing model arguments before compose adds one back.
export function stripModel(flags, modelFlag, model) {
  let base = flags.replace(/\s+/g, ' ').trim();
  if (typeof modelFlag === 'string' && modelFlag.trim() && model) {
    // Match the generated pair as whole tokens, even if a legacy modelFlag lacks a dash.
    const pair = `${modelFlag} ${model}`.replace(/\s+/g, ' ').trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    base = base.replace(new RegExp(`(?:^| )${pair}(?= |$)`, 'g'), ' ');
  }
  return base.replace(/(?:^| )(?:--model|-m) \S+/g, ' ').replace(/ +/g, ' ').trim();
}

function pickModel(flags) {
  if (!flags) return null;
  const m = flags.match(/(?:--model|-m)\s+['"]?([\w.\/:@+-]+)/);
  return m ? m[1] : null;
}

function scanHeader() {
  return {
    generatedAt: new Date().toISOString(),
    host: (() => { try { return hostname(); } catch { return null; } })(),
    home: P.HOME,
    account: accountName(),
    agentHomeWritable: (() => { try { fs.accessSync(P.HOME, fs.constants.W_OK); return true; } catch { return false; } })(),
  };
}

export function scanAll() {
  return { ...scanHeader(), orca: orcaVersion(), agents: scanAgents(),
    coordinators: scanCoordinators(), projects: scanProjects(), excluded: [...EXCLUDED] };
}

export async function scanAllAsync({ run = execText } = {}) {
  const header = scanHeader();
  // One queue for all child processes, including projects and the Orca probe.
  let active = 0;
  const waiting = [];
  const limited = async (...args) => {
    if (active >= 4) await new Promise((resolve) => waiting.push(resolve));
    else active++;
    try { return await run(...args); }
    finally {
      if (waiting.length) waiting.shift()();
      else active--;
    }
  };
  const projects = await scanProjectInventory();
  const models = new Map();
  const [orca, agyModels] = await Promise.all([
    limited('orca', ['--version'], { timeout: 4000, encoding: 'utf8' }).then((out) => out.trim(), () => null),
    agyModelsAsync(limited),
    Promise.all(AGENTS.map(async (def) => {
      if (def.runtime === 'a2a') return;
      const binPath = which(def.bin);
      models.set(def.id, await cliModelsAsync(binPath ? { ...def, bin: binPath } : def, { run: limited }));
    })),
    Promise.all(projects.map(async (project) => {
      try { project.branch = (await limited('git', ['-C', project.dir, 'branch', '--show-current'], { timeout: 4000, encoding: 'utf8' })).trim(); } catch {}
    }))
  ]);
  // Never route agy back through providerModels here, even when the async
  // listing failed: that call would block the event loop in spawnSync.
  const providerModelsFor = (id) => (id === 'agy' ? (agyModels || AGY_FALLBACK_MODELS) : providerModels(id));
  const agents = [];
  for (const agent of agentEntries((def) => models.get(def.id) || [], providerModelsFor)) {
    agents.push(agent);
    await yieldToLoop();
  }
  return { ...header, orca, agents, coordinators: scanCoordinators(), projects, excluded: [...EXCLUDED] };
}

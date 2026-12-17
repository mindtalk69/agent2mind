import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';
import { AGENTS, byId, envVar, runEnvVar, runTemplate } from './agents.mjs';
import { isOpenRouterId } from './openrouter.mjs';
import { docsOwner, upsertOrchestrator } from './orchestrator.mjs';
import { renderGemini } from './context.mjs';
import { DELEGATION_DEFAULTS, delegationPolicy, RECOVERY_DEFAULTS, recoveryPolicy } from './delegation.mjs';
import { defaultTarget, providerById, providerEnvExports, providerEnvExportInfo, normalizeTarget, homeSafeTarget, sameRealDir } from './provider-registry.mjs';
import { azureOpenAIResourceRoot, sameEndpoint } from './provider-adapters.mjs';
import { plan as planProviders, apply as applyProviders, planEnvChange } from './provider-apply.mjs';
import { readCodexConfig, codexModelInConfig, readGooseConfig, parseGooseConfig, gooseModelInConfig, dispatcherBranches, readPiSettings, qualifyPiModel, stripModel } from './scan.mjs';
import { foundryGooseEndpoint } from './provider-kinds.mjs';
import { backupFile } from './backup.mjs';
import { orchestratorProfiles, resolveOwner } from './orchestrator-owner.mjs';
import { loadRoles } from './role-config.mjs';
import { applyProjectOwner, clearProjectOwner, projectOwnerClearDrift, projectOwnerDrift } from './role-apply.mjs';

const TS = () => new Date().toISOString();
const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const mkdirp = (d) => fs.mkdirSync(d, { recursive: true });
// The value side of a preserved `export NAME="value"` line, with one pair of
// surrounding double or single quotes removed for comparison with an old
// generated value.
function stripSurroundingQuotes(v) {
  const t = String(v).trim();
  if (t.length >= 2 && t.startsWith('"') && t.endsWith('"')) return t.slice(1, -1);
  if (t.length >= 2 && t.startsWith("'") && t.endsWith("'")) return t.slice(1, -1);
  return t;
}

// `strategy.policy.maxConcurrent` is an optional fleet-wide throttle. The
// default is no ceiling: the fleet/roster and the project assignment already
// bound how many workers can run. A project records the effective limit it may
// run, so a project with three ready lanes does not advertise eleven. An empty
// project assignment is a real state, not a licence to run the whole roster.
export const DEFAULT_MAX_CONCURRENT = null;
function ceilingOf(policy) {
  const raw = policy && policy.maxConcurrent;
  if (raw == null || raw === '' || raw === 'auto') return null;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : null;
}
const runnableLanes = (lanes) => (Array.isArray(lanes) ? lanes : [])
  .filter((l) => l && l.enabled !== false && l.ready === true && l.dispatchable !== false).length;
export function effectiveMaxConcurrent(ceiling, lanes) {
  const runnable = runnableLanes(lanes);
  if (ceiling == null) return runnable;
  const cap = Math.max(0, Math.floor(Number(ceiling) || 0));
  return Math.min(cap, runnable);
}

const validModelFlag = (flag) => flag == null || flag === '' || (typeof flag === 'string' && flag.startsWith('-'));

function defaultAgentStrategy(a) {
  return {
    id: a.id, enabled: true, lane: a.lane,
    model: a.model.value || '', effort: '', modelFlag: validModelFlag(a.flag) ? a.flag : '',
    baseFlags: a.baseFlags || '', extraFlags: '', note: '',
    provider: '', providerFallback: [], providerModels: {}
  };
}

export function defaultStrategy(scan) {
  const agents = scan.agents.map(defaultAgentStrategy);
  const projects = {};
  for (const p of scan.projects) {
    const used = p.agentsUsed.filter((x) => byId(x));
    projects[p.name] = { apply: p.dispatches > 0, agents: used.length ? used : [] };
  }
  return {
    version: 1, updated: TS(), source: 'agent2mind',
    policy: {
      maxConcurrent: DEFAULT_MAX_CONCURRENT,
      onlyCoordinatorDispatches: true,
      exclude: ['claude'],
      laneRule: 'a lane exists only after ~3 logged dispatches',
      note: 'Model + flags are set here and applied with Apply. env.sh supplies defaults; a project lane pin passed by agent-project wins.',
      // Delegation-first gate: the Orchestrator coordinates and integrates. Direct
      // implementation is an exception with a bounded, recorded evidence record.
      delegation: { ...DELEGATION_DEFAULTS },
      // Pre-authorized failure recovery every project inherits (fleet.json policy.recovery).
      recovery: { ...RECOVERY_DEFAULTS }
    },
    agents, projects, prices: {}, notes: [],
    // money is only shown when a rate is set here, e.g. { "gpt-6.1-sol": { in: 3.0, out: 15.0 } } in USD per 1M tokens

  };
}

export function loadStrategy(scan) {
  const raw = read(P.DATA_FILE);
  if (!raw) { const s = defaultStrategy(scan); saveStrategy(s); return s; }
  try {
    const s = JSON.parse(raw);
    // migrate: fill agents that appeared later
    // baseFlags is derived from the machine (the working flags minus the model), so refresh it
    // unless a human marked it edited.
    for (const a of s.agents) {
      const seen = scan.agents.find((x) => x.id === a.id);
      if (seen && !a.model && seen.model.value) a.model = seen.model.value;
      const storedFlag = a.modelFlag;
      if (!validModelFlag(storedFlag)) {
        const rosterFlag = byId(a.id)?.flag ?? seen?.flag ?? '';
        a.modelFlag = validModelFlag(rosterFlag) ? rosterFlag : '';
        const note = `Repaired modelFlag from ${JSON.stringify(storedFlag)} to ${JSON.stringify(a.modelFlag)}.`;
        a.note = [a.note, note].filter(Boolean).join(' ');
      }
      if (seen && !a.baseFlagsEdited) {
        const model = modelForFlag(a);
        a.baseFlags = stripModel(seen.baseFlags || '', storedFlag, model);
        if (storedFlag !== a.modelFlag) a.baseFlags = stripModel(a.baseFlags, a.modelFlag, model);
      }
    }
    for (const a of scan.agents) if (!s.agents.find((x) => x.id === a.id)) s.agents.push(defaultAgentStrategy(a));
    s.projects = s.projects || {};
    for (const p of scan.projects) if (!s.projects[p.name]) s.projects[p.name] = { apply: p.dispatches > 0, agents: p.agentsUsed.filter((x) => byId(x)) };
    // A removal is pending only while fleet.json still has the lane; once Apply dropped it, forget it
    // so a lane added back to fleet.json by hand is not dropped again (PRD T12).
    // The pruned lists are written back (only the `removed` fields), so a stale marker on disk
    // cannot become pending again when the lane is later restored in fleet.json.
    const pruned = {};
    for (const p of scan.projects) {
      const cfg = s.projects[p.name];
      // Only a fleet.json that parsed and has a lanes array proves a lane is gone; a missing or broken
      // file must not clear a pending removal (codex review r2 B3).
      if (!cfg || !Array.isArray(cfg.removed) || !p.fleet || !Array.isArray(p.fleet.lanes)) continue;
      const keep = cfg.removed.filter((id) => p.fleetAgents.includes(id));
      if (keep.length === cfg.removed.length) continue;
      pruned[p.name] = keep;
      if (keep.length) cfg.removed = keep; else delete cfg.removed;
    }
    if (Object.keys(pruned).length) {
      try {
        const disk = JSON.parse(read(P.DATA_FILE));
        for (const [name, keep] of Object.entries(pruned)) {
          if (!disk.projects || !disk.projects[name]) continue;
          if (keep.length) disk.projects[name].removed = keep; else delete disk.projects[name].removed;
        }
        writeStrategyAtomic(P.DATA_FILE, disk);
      } catch { /* the in-memory prune still applies to this load */ }
    }
    // Existing strategies predate the gate. Resolve defaults in memory rather
    // than rewriting the operator's file behind their back.
    s.policy = s.policy || {};
    s.policy.delegation = delegationPolicy(s.policy);
    s.policy.recovery = recoveryPolicy(s.policy.recovery);
    // A target saved before validation existed must not apply itself outside the agent home.
    if (s.targets != null) s.targets = safeTargets(s.targets);
    return s;
  } catch { const s = defaultStrategy(scan); saveStrategy(s); return s; }
}

// A flag value is expanded unquoted by the dispatcher. A space in a model id therefore
// becomes two argv tokens ("Muse Wonder" → --model Muse + Wonder), and a newline injects
// a new line into env.sh / the dotfiles. Reject both before they reach disk.
// A provider target decides where Apply writes agent configs. Only this agent home may apply
// itself; any other target is pending (it must apply its own plan). A posted strategy must not
// be able to point a self-applying target at another directory (security review S-B1).
export function targetErrors(targets) {
  if (targets == null) return [];
  if (!Array.isArray(targets)) return ['strategy.targets must be an array'];
  const errors = [];
  for (const raw of targets) {
    let t;
    try { t = normalizeTarget(raw); } catch (e) { errors.push(`target ${raw && raw.id ? raw.id : '?'}: ${e.message}`); continue; }
    if (t.appliesItself && !sameRealDir(t.home, P.HOME)) errors.push(`target ${t.id}: only the agent home (${P.HOME}) may apply itself; got ${t.home}`);
  }
  return errors;
}
// Defense for a strategy already on disk: a self-applying target outside the agent home is
// downgraded to pending (never written) instead of applied.
export function safeTargets(targets) {
  return (Array.isArray(targets) ? targets : []).flatMap((raw) => {
    let t;
    try { t = normalizeTarget(raw); } catch { return []; }
    return [homeSafeTarget(t)];
  });
}

// env.sh is sourced by agent-dispatch, and agent values are written inside double quotes
// (`export X="${X-value}"`): `$`, a backtick, `"` or `\` would run or break shell code there, and
// `}` would end the `${X-...}` default early and corrupt the value.
const SHELL_UNSAFE = /[$`"\\}\r\n]/;
export const shellUnsafe = (value) => SHELL_UNSAFE.test(String(value ?? ''));

export function validateStrategy(s) {
  const errors = [];
  if (!s || typeof s !== 'object' || !Array.isArray(s.agents)) return ['strategy.agents must be an array'];
  errors.push(...targetErrors(s.targets));
  for (const a of s.agents) {
    if (!a || typeof a.id !== 'string') { errors.push('agent without an id'); continue; }
    if (a.model != null && /\s/.test(String(a.model))) {
      errors.push(`${a.id}: model "${a.model}" must be one token (no whitespace)`);
    }
    if (!validModelFlag(a.modelFlag)) errors.push(`${a.id}: modelFlag must start with - or be empty`);
    for (const key of ['baseFlags', 'extraFlags']) {
      if (a[key] != null && /[\r\n]/.test(String(a[key]))) errors.push(`${a.id}: ${key} must be a single line`);
    }
    // Every field compose() folds into the flags line.
    for (const key of ['model', 'modelFlag', 'effort', 'baseFlags', 'extraFlags']) {
      if (shellUnsafe(a[key])) errors.push(`${a.id}: ${key} must not contain $, \`, ", \\ or } (env.sh is shell code)`);
    }
    if (a.provider != null && typeof a.provider !== 'string') errors.push(`${a.id}: provider must be a string`);
    if (a.providerFallback != null && !Array.isArray(a.providerFallback)) errors.push(`${a.id}: providerFallback must be an array`);
    if (a.providerModels != null && (typeof a.providerModels !== 'object' || Array.isArray(a.providerModels))) {
      errors.push(`${a.id}: providerModels must be an object`);
    }
    for (const [provider, model] of Object.entries(a.providerModels || {})) {
      if (/\s/.test(String(model || '')) || shellUnsafe(model)) errors.push(`${a.id}: ${provider} model must be one token without $, \`, " or \\`);
    }
  }
  const maxConcurrent = s.policy && s.policy.maxConcurrent;
  if (maxConcurrent != null && maxConcurrent !== 'auto'
    && !(Number.isFinite(Number(maxConcurrent)) && Number(maxConcurrent) >= 0)) {
    errors.push('policy.maxConcurrent must be null (no ceiling), "auto", or a non-negative number');
  }
  return errors;
}

export function saveStrategy(s) {
  const errors = validateStrategy(s);
  if (errors.length) {
    const err = new Error('invalid strategy: ' + errors.join('; '));
    err.status = 400;
    throw err;
  }
  mkdirp(path.dirname(P.DATA_FILE));
  s.updated = TS();
  fs.writeFileSync(P.DATA_FILE, JSON.stringify(s, null, 2) + '\n');
  return s;
}

// True when the agent's own config owns the model name, so a --model flag would fight it:
// codex with a custom provider (Azure/gateway) and goose on anything but a first-party provider.
export function modelOwnedByConfig(agentId, opts = {}) {
  if (agentId === 'codex') return codexModelInConfig(opts.codexConfig || readCodexConfig());
  if (agentId === 'goose') return gooseModelInConfig(opts.gooseConfig || readGooseConfig());
  return false;
}

function modelForFlag(agent, opts = {}) {
  if (agent.id !== 'pi') return agent.model;
  const { piSettings = readPiSettings() } = opts;
  return qualifyPiModel(agent.model, piSettings?.provider);
}

export function compose(agent, opts = {}) {
  const parts = [];
  const base = stripModel(agent.baseFlags || '');
  if (base) parts.push(base);
  // A custom provider (Azure, a gateway) takes the model name from the agent's own config
  // (~/.codex/config.toml, ~/.config/goose/config.yaml); passing --model would point the
  // endpoint at a deployment it does not serve. Keep the flag out so the config keeps working.
  if (agent.modelFlag && agent.model && !modelOwnedByConfig(agent.id, opts)) {
    parts.push(`${agent.modelFlag} ${modelForFlag(agent, opts)}`);
  }
  const def = byId(agent.id);
  if (def && def.effort && agent.effort) parts.push(`${def.effort} ${agent.effort}`);
  if (agent.extraFlags) parts.push(agent.extraFlags);
  return parts.join(' ').replace(/\s+/g, ' ').trim();
}

// Point goose at `model` on its active provider and keep the keys that provider reads in
// step with it. Everything else is left byte-identical. Only the active provider's own keys
// are touched: renaming another provider's deployment because it happened to share the old
// model name is how an Azure deployment that does not exist ended up in the file.
//   azure_openai  AZURE_OPENAI_DEPLOYMENT_NAME is what goose calls, so it follows the model;
//                 AZURE_OPENAI_ENDPOINT is the resource root (goose appends
//                 /openai/deployments/<name>/chat/completions itself, so a trailing
//                 /openai or /openai/v1 doubles the path and 404s); goose sends tools on
//                 chat completions, which Azure rejects together with a reasoning effort,
//                 so GOOSE_THINKING_EFFORT is held at none.
//   azure_foundry AZURE_FOUNDRY_MODEL follows the model; the endpoint drops /openai/v1.
// Returns null when the file is already consistent.
export function alignGooseConfig(raw, model) {
  if (!raw || !model) return null;
  const cfg = parseGooseConfig(raw);
  const provider = cfg.provider;
  if (!provider) return null;
  const scalars = {};
  if (Object.prototype.hasOwnProperty.call(cfg.scalars, 'GOOSE_MODEL')) scalars.GOOSE_MODEL = model;
  if (provider === 'azure_openai') {
    scalars.AZURE_OPENAI_DEPLOYMENT_NAME = model;
    const ep = cfg.scalars.AZURE_OPENAI_ENDPOINT;
    if (ep) scalars.AZURE_OPENAI_ENDPOINT = azureOpenAIResourceRoot(ep);
    const effort = cfg.scalars.GOOSE_THINKING_EFFORT;
    if (effort && effort !== 'none') scalars.GOOSE_THINKING_EFFORT = 'none';
  }
  if (provider === 'azure_foundry') {
    scalars.AZURE_FOUNDRY_MODEL = model;
    const ep = cfg.scalars.AZURE_FOUNDRY_ENDPOINT;
    if (ep) scalars.AZURE_FOUNDRY_ENDPOINT = foundryGooseEndpoint(ep);
  }
  const lines = raw.split('\n');
  const done = new Set();
  let inProviders = false;
  let inTarget = false;
  let modelDone = false;
  let entryAt = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const indent = line.match(/^[ ]*/)[0].length;
    if (indent === 0) {
      inProviders = t.startsWith('providers:');
      inTarget = false;
      const kv = t.match(/^([A-Za-z0-9_]+):/);
      if (kv && Object.prototype.hasOwnProperty.call(scalars, kv[1])) {
        lines[i] = `${kv[1]}: ${scalars[kv[1]]}`;
        done.add(kv[1]);
      }
      continue;
    }
    if (!inProviders) continue;
    if (indent === 2) { inTarget = t === `${provider}:`; if (inTarget) entryAt = i; continue; }
    if (inTarget && !modelDone && /^model:/.test(t)) { lines[i] = `${' '.repeat(indent)}model: ${model}`; modelDone = true; }
  }
  if (!modelDone && entryAt >= 0) lines.splice(entryAt + 1, 0, `    model: ${model}`);
  const missing = Object.keys(scalars).filter((k) => !done.has(k));
  if (missing.length) {
    const at = lines.findIndex((l) => /^active_provider\s*:/.test(l));
    lines.splice(at >= 0 ? at : 0, 0, ...missing.map((k) => `${k}: ${scalars[k]}`));
  }
  const next = lines.join('\n');
  return next !== raw ? next : null;
}

export function envFileContent(s, { providerInfo, previous = read(P.ENV_FILE) || '', retiredLines } = {}) {
  const lines = ['# generated by agent2mind — edit in the dashboard, not by hand', `# ${TS()}`];
  const { ids: branches } = dispatcherBranches();
  // Which variables this generator owns. Anything else an operator added to env.sh (an
  // Azure key for codex's `env_key`, a proxy token) must survive a rewrite; deleting it
  // silently would break an agent whose config only names the variable.
  const managed = new Set(['OPENROUTER_API_KEY', 'AA_API_KEY']);
  // Every roster agent's flag variable is ours even when the agent is disabled or absent
  // from this strategy; only variables agent2mind never writes are preserved.
  for (const def of AGENTS) managed.add(envVar(def.id));
  for (const a of s.agents) managed.add(envVar(a.id));
  // One pass renders the provider exports and derives, from those same
  // bindings, which preserved lines this render may drop. A name the render
  // writes itself (`owned`) is replaced in the same render, so its stale
  // line must not survive: Apply once wrote DEEPSEEK_BASE_URL="https://api.deepseek.com"
  // for dsh, the endpoint was cleared back to the kind default, and the
  // leftover export kept overriding dsh's built-in endpoint, breaking every
  // request with HTTP_404 (DSH1b). An override-only endpoint variable
  // (`defaultOnly`, e.g. DEEPSEEK_BASE_URL when the endpoint is the kind
  // default) is written only when the operator sets a non-default endpoint:
  // its preserved line is dropped below only when the line's value is that
  // kind default, so an operator's other value survives. Anything else an
  // operator added to env.sh (an Azure key for codex's `env_key` when the
  // binding uses azure-cli, a proxy token for a kind whose adapter writes
  // OPENAI_* names) still survives. A provider whose adapter throws is
  // skipped inside providerEnvExportInfo: it contributes nothing — no lines,
  // no owned names — its operator lines are preserved, the remaining
  // bindings still render and still own theirs, and the skip is reported
  // through `skipped` (buildPlan turns those entries into plan warnings). A
  // caller that already rendered the bindings passes that same result in as
  // `providerInfo`, so a caller never renders twice with different inputs.
  let providerExports = [];
  let defaultOnly, retired;
  try {
    const info = providerInfo || providerEnvExportInfo(s);
    providerExports = info.lines;
    for (const name of info.owned) managed.add(name);
    defaultOnly = info.defaultOnly;
    retired = info.retired;
  } catch {}
  const preserved = [];
  for (const line of previous.split('\n')) {
    const m = line.match(/^\s*export\s+([A-Z][A-Z0-9_]*)=(.*)$/);
    if (!m || managed.has(m[1]) || m[1].startsWith('A2M_RUN_')) continue;
    // A stale kind-default endpoint line is dropped only when its value is
    // that default (quotes stripped, compared with `sameEndpoint`) and the
    // default is non-empty: a kind with no default endpoint (Tencent) has no
    // stale default to match, so an empty preserved line — nothing is written
    // to replace it — must survive. Any other value is an operator override
    // and is preserved unchanged.
    const def = defaultOnly?.get(m[1]);
    if (def) {
      const value = stripSurroundingQuotes(m[2]);
      if (sameEndpoint(value, def)) continue;
    }
    const values = retired?.get(m[1]);
    if (values) {
      const value = stripSurroundingQuotes(m[2]);
      const matches = m[1] === 'AZURE_OPENAI_BASE_URL'
        ? [...values].some((endpoint) => sameEndpoint(value, endpoint))
        : values.has(value);
      if (matches) {
        retiredLines?.set(line, m[1]);
        continue;
      }
    }
    const trimmed = line.trim();
    if (trimmed && !preserved.includes(trimmed)) preserved.push(trimmed);
  }
  for (const a of s.agents) {
    if (!a.enabled) continue;
    const exports = [[envVar(a.id), compose(a)]];
    const def = byId(a.id);
    const run = def && !branches.has(a.id) ? runTemplate(def) : null;
    if (Array.isArray(run)) exports.push([runEnvVar(a.id), run.join(' ')]);
    // A default, not an override: agent-dispatch sources this file on every run, after agent-project
    // has put the project's own lane flags (docs/agents/fleet.json) into the environment. Plain
    // `export X="value"` silently replaced those per-project pins with the global strategy value
    // (found 2026-11-28: copilot ran Auto instead of mai-code-2, codex 6.1 instead of 6.2). With
    // `${X-value}` an explicitly passed value wins (even an empty one: a lane with no flags means "the
    // dispatcher's own default", as agent-project warns) and this file only fills in an unset variable.
    // validateStrategy rejects these on save; a hand-edited strategy.json must still never put shell
    // code into a file the dispatcher sources, so the line is left out and the plan diff shows why.
    for (const [v, value] of exports) {
      if (value && shellUnsafe(value)) lines.push(`# ${v} left out: its value contains $, \`, " or \\`);
      else if (value) lines.push(`export ${v}="\${${v}-${value}}"`);
    }
  }
  const hasProviderOpenRouter = providerExports.some((line) => /^export OPENROUTER_API_KEY=/.test(line));
  if (!hasProviderOpenRouter && s.agents.some((a) => a.enabled && isOpenRouterId(a.model)) && !process.env.OPENROUTER_API_KEY) {
    lines.push('# OpenRouter: read from the key file agent2mind owns, falling back to pi\'s auth file.');
    lines.push('# The secret is referenced, never duplicated into this file.');
    lines.push('export OPENROUTER_API_KEY="$(cat \"$HOME/.config/agent2mind/openrouter.key\" 2>/dev/null || jq -r \'.openrouter.key // empty\' \"$HOME/.pi/agent/auth.json\" 2>/dev/null)"');
  }
  if (providerExports.length) {
    lines.push('# Provider credentials: referenced from the 600 vault; no secret is written here.');
    lines.push(...providerExports);
  }
  // Artificial Analysis is a provider credential, not an agent flag. The vault
  // owns the value; env.sh only references it so dispatchers/agents inherit it.
  if (fs.existsSync(path.join(P.STATE_DIR, 'aa.key'))) {
    lines.push('# Artificial Analysis: referenced from the vault, never duplicated into this file.');
    lines.push('export AA_API_KEY="$(cat \"$HOME/.config/agent2mind/aa.key\" 2>/dev/null)"');
  }
  if (preserved.length) {
    lines.push('', '# Preserved: variables this file carried that agent2mind does not generate or change.');
    lines.push(...preserved);
  }
  return lines.join('\n') + '\n';
}

function replaceOrAppend(raw, varName, value) {
  const exportLine = `export ${varName}="${value}"`;
  const re = new RegExp(`^\\s*export\\s+${varName}=.*$`, 'm');
  if (re.test(raw)) return raw.replace(re, exportLine);
  const block = `\n# >>> agent2mind ${varName} >>>\n${exportLine}\n# <<< agent2mind ${varName} <<<\n`;
  return raw + (raw.endsWith('\n') ? '' : '\n') + block;
}

function removeDefaultEndpointBlock(raw, name, defaultValue) {
  // Match complete lines and at most the one blank line replaceOrAppend adds.
  const block = new RegExp(`(?<=^|\\n)(?:\\r?\\n)?# >>> agent2mind ${name} >>>\\r?\\n`
    + `export ${name}="([^"\\r\\n]*)"\\r?\\n# <<< agent2mind ${name} <<<(?:\\r?\\n|$)`, 'g');
  return raw.replace(block, (match, value) => sameEndpoint(value, defaultValue) ? '' : match);
}

export function fleetJson(s, projectName, scan) {
  const cfg = s.projects[projectName] || {};
  // Three layers stay separate: the fleet/roster supplies registered agents and
  // their mechanism facts (ready, dispatcher support); this project supplies the
  // agents it needs; tooling is a third-party registration and never a lane.
  // An empty assignment is a real state: no worker has a lane here. Do not fall
  // back to the enabled roster — that made "unassigned" look like "every agent".
  const wanted = Array.isArray(cfg.agents) ? cfg.agents : [];
  const defaultAgent = wanted[0];
  const defaultLane = cfg.defaultLane || (s.agents.find((a) => a.id === defaultAgent) || {}).lane || null;
  const runtime = {
    ...(defaultLane ? { defaultLane } : {}),
    ...(cfg.dispatcher ? { dispatcher: cfg.dispatcher } : {})
  };
  const ceiling = ceilingOf(s.policy);
  const { orchestrator, decision, reviewer, allowOwnerLane } = cfg.policy || {};
  const policy = {
    ...(s.policy || {}),
    ...(Object.hasOwn(cfg.policy || {}, 'coordinators') ? { coordinators: cfg.policy.coordinators } : {}),
    recovery: recoveryPolicy((cfg.policy || {}).recovery, recoveryPolicy((s.policy || {}).recovery))
  };
  if (Array.isArray(policy.coordinators)) policy.exclude = [...policy.coordinators];
  const lanes = wanted.map((id) => {
    const a = s.agents.find((x) => x.id === id) || {};
    const seen = scan.agents.find((x) => x.id === id) || {};
    const ov = (cfg.lanes && cfg.lanes[id]) || {};
    const merged = { ...a, model: ov.model || a.model, effort: ov.effort || a.effort };
    const laneProvider = ov.provider || a.provider || 'native';
    const laneFallback = Array.isArray(ov.providerFallback) ? ov.providerFallback : (a.providerFallback || []);
    return {
      agent: id, enabled: a.enabled !== false, lane: a.lane || seen.lane, model: merged.model, effort: merged.effort || null,
      ...(laneProvider !== 'native' || laneFallback.length ? {
        provider: laneProvider,
        providerFallback: laneFallback,
        providerModels: { ...(a.providerModels || {}), ...(ov.providerModels || {}) }
      } : {}),
      fallbackModels: Array.isArray(ov.fallback) ? ov.fallback : [],
      flags: compose(merged),
      ready: !!seen.ready, verified: seen.ready ? TS().slice(0, 10) : null,
      dispatchable: seen.id ? seen.dispatchable !== false : null,
      usedHere: (scan.projects.find((p) => p.name === projectName)?.agentsUsed || []).includes(id)
    };
  });
  // The effective limit counts the project's assigned, registered lanes that can actually run.
  policy.maxConcurrent = effectiveMaxConcurrent(ceiling, lanes);
  policy.maxConcurrentCeiling = ceiling;
  // An own undefined value tells mergeFleet to clear the old field and is omitted from JSON.
  for (const [key, profile] of Object.entries({ orchestrator, decision, reviewer })) {
    if (typeof profile === 'string' && profile.trim()) policy[key] = profile;
    if (profile === null) policy[key] = undefined;
  }
  if (typeof allowOwnerLane === 'boolean') policy.allowOwnerLane = allowOwnerLane || undefined;
  return {
    schema: 1, source: 'agent2mind', updated: s.updated, reviewed: TS().slice(0, 10),
    ...(cfg.controller ? { controller: cfg.controller } : {}),
    policy,
    ...(Object.keys(runtime).length ? { runtime } : {}),
    lanes
  };
}

// fleet.json is the assignment source (PRD T12): a lane it already has is kept, unchanged,
// even when the strategy does not list the agent - only an explicit Projects-tab removal
// (`strategy.projects[name].removed`) drops it. Before this, Apply rebuilt agent2mind's
// 10-lane fleet.json from a strategy that listed one agent.
export function mergeFleet(existingRaw, generated, options) {
  return mergeParsedFleet(parseFleet(existingRaw), generated, options);
}

function parseFleet(raw) {
  try { return raw ? JSON.parse(raw) : null; }
  catch { return null; }
}

function mergeParsedFleet(old, generated, { removed = [], scan = null } = {}) {
  const hasOld = Array.isArray(old?.lanes);
  const oldPolicy = (hasOld && old.policy) || {};
  const generatedPolicy = generated.policy || {};
  const { orchestrator, allowOwnerLane, decision, reviewer, ...policy } = generatedPolicy;
  if (!Object.hasOwn(policy, 'coordinators') && Object.hasOwn(oldPolicy, 'coordinators')) {
    policy.coordinators = oldPolicy.coordinators;
  }
  for (const [key, value] of Object.entries({ orchestrator, allowOwnerLane, decision, reviewer })) {
    if (value !== undefined) policy[key] = value;
    else if (!Object.hasOwn(generatedPolicy, key) && Object.hasOwn(oldPolicy, key)) policy[key] = oldPolicy[key];
  }
  if (!hasOld) return { ...generated, policy };
  const byId = Object.fromEntries(old.lanes.map((l) => [l.agent, l]));
  // `dispatches` used to mean "this project has used the agent"; it read like
  // dispatcher support. Drop it on merge so a regenerated fleet cannot keep both.
  const clean = (l) => { const { dispatches: _legacy, ...rest } = l || {}; return rest; };
  const lanes = generated.lanes.map((l) => {
    const prev = byId[l.agent] || {};
    const merged = { ...clean(prev), ...l, caveats: prev.caveats ?? [] };
    if (prev.model && (prev.model ?? null) !== (l.model ?? null)) {
      delete merged.verifiedAt;
      merged.verified = null;
      merged.staleReason = `model changed from ${prev.model} to ${l.model}; reverify required`;
    } else if (byId[l.agent] && (prev.model ?? null) === (l.model ?? null)) {
      // Generated dates are not evidence of live verification, including on a
      // second Apply after a pin change.
      if (prev.verifiedAt === undefined) delete merged.verifiedAt;
      else merged.verifiedAt = prev.verifiedAt;
      merged.verified = prev.verified;
      if (merged.verifiedAt) delete merged.staleReason;
    }
    // A catalog mapping describes one model. When the lane's model changes it no longer applies:
    // keeping it would hand Hermes and JEV another model's evidence. Mapping notes go with it.
    if (Object.prototype.hasOwnProperty.call(l, 'model') && (prev.model ?? null) !== (l.model ?? null) && !Object.prototype.hasOwnProperty.call(l, 'catalogModel')) {
      delete merged.catalogModel;
      delete merged.catalogFacts;
      merged.caveats = (merged.caveats || []).filter((c) => !/catalogModel/.test(String(c)));
    }
    // A lane that moved back to its native provider must not keep stale
    // provider fields from the previous generated fleet.
    if (!Object.prototype.hasOwnProperty.call(l, 'provider')) {
      delete merged.provider;
      delete merged.providerFallback;
      delete merged.providerModels;
    }
    return merged;
  });
  const listed = new Set(generated.lanes.map((l) => l.agent));
  const drop = new Set(Array.isArray(removed) ? removed : []);
  for (const prev of old.lanes) {
    if (!prev || !prev.agent || listed.has(prev.agent) || drop.has(prev.agent)) continue;
    const kept = clean(prev);
    // The legacy `dispatches: true` meant "used here"; carry it before clean() drops it.
    if (prev.dispatches === true && kept.usedHere == null) kept.usedHere = true;
    // Same mechanism facts fleetJson writes for listed lanes, so maxConcurrent counts what runs now.
    const seen = scan && (scan.agents || []).find((a) => a.id === prev.agent);
    if (scan) { kept.ready = !!(seen && seen.ready); kept.dispatchable = seen ? seen.dispatchable !== false : null; }
    lanes.push(kept);
  }
  const runtime = { ...(old.runtime || {}), ...(generated.runtime || {}) };
  // The effective limit follows the lanes this file really has, kept ones included.
  if (Object.hasOwn(policy, 'maxConcurrent')) policy.maxConcurrent = effectiveMaxConcurrent(policy.maxConcurrentCeiling ?? null, lanes);
  if (Array.isArray(policy.coordinators)) policy.exclude = [...policy.coordinators];
  return { ...old, ...generated, policy, ...(Object.keys(runtime).length ? { runtime } : {}), lanes };
}

export function laneBlock(s, ids, { maxConcurrent, ceiling, overrides, lanes } = {}) {
  // `ids` undefined means the global roster block. An explicit array is this
  // project's assignment, and an empty array really means "no lanes assigned" —
  // it must not expand to the whole enabled roster.
  const keep = Array.isArray(ids) ? new Set(ids) : null;
  // `overrides` is the project's per-lane pins (strategy.projects[name].lanes), merged
  // exactly as fleetJson does, so the doc table and fleet.json name the same model.
  // `lanes` (a project's final fleet.json lanes) wins: the table then names exactly what the
  // file assigns, including lanes the strategy does not list (PRD T12).
  const rows = Array.isArray(lanes)
    ? lanes.filter((l) => l && l.agent && l.enabled !== false)
      .map((l) => `| \`${l.agent}\` | ${l.model || '—'} | ${l.lane || '—'} | \`${l.flags || '—'}\` |`)
    : s.agents.filter((a) => a.enabled && (!keep || keep.has(a.id))).map((a) => {
      const ov = (overrides && overrides[a.id]) || {};
      const m = { ...a, model: ov.model || a.model, effort: ov.effort || a.effort };
      return `| \`${m.id}\` | ${m.model || '—'} | ${m.lane} | \`${compose(m) || '—'}\` |`;
    });
  const none = (keep || Array.isArray(lanes)) && rows.length === 0;
  const hasRows = rows.length > 0;
  if (none) rows.push('| _none_ | — | no lanes assigned in this project | — |');
  const global = !Array.isArray(ids) && !Array.isArray(lanes);
  const configured = ceiling !== undefined ? ceiling : ceilingOf(s.policy);
  const declared = rows.length;
  const limit = maxConcurrent != null
    ? maxConcurrent
    : (global ? null : (configured == null ? declared : Math.min(configured, declared)));
  let scope;
  if (!hasRows) scope = 'No lanes assigned (0 concurrent)';
  else if (global) {
    scope = configured == null
      ? 'No fleet ceiling; each project runs its assigned, ready + dispatchable lanes'
      : `Max ${configured} concurrent`;
  } else if (configured == null) {
    scope = `Max ${limit} concurrent (no ceiling)`;
  } else if (limit === configured) {
    scope = `Max ${limit} concurrent`;
  } else {
    scope = `Max ${limit} concurrent (ceiling ${configured})`;
  }
  return [
    '<!-- agent2mind:lanes:start -->',
    '| Worker | Model | Lane | Flags |', '|---|---|---|---|', ...rows,
    '',
    `_Generated by agent2mind on ${TS().slice(0, 10)}. ${scope}; one coordinator dispatches._`,
    '<!-- agent2mind:lanes:end -->'
  ].join('\n');
}

// The lane table for one project: built from its fleet.json lanes when the file exists (the
// assignment source, PRD T12), otherwise from the strategy list (a project not set up yet).
export function projectLaneBlock(s, name, projectDir) {
  const cfg = (s.projects && s.projects[name]) || {};
  let fleet = null;
  try { fleet = JSON.parse(read(path.join(projectDir, 'docs', 'agents', 'fleet.json'))); } catch { fleet = null; }
  if (fleet && Array.isArray(fleet.lanes)) {
    const policy = fleet.policy || {};
    return laneBlock(s, cfg.agents || [], {
      lanes: fleet.lanes,
      maxConcurrent: policy.maxConcurrent ?? null,
      ceiling: policy.maxConcurrentCeiling === undefined ? null : policy.maxConcurrentCeiling
    });
  }
  return laneBlock(s, cfg.agents || [], { overrides: cfg.lanes });
}

// A generated timestamp is not a change. Without this, every plan preview reports drift
// (and every Apply rewrites env.sh / fleet.json / lane tables) even when no setting moved.
const withoutEnvStamp = (t) => (t || '').replace(/^# \d{4}-\d{2}-\d{2}T[^\n]*$/m, '# <generated>');
const withoutFleetStamp = (t) => (t || '').replace(/("updated"\s*:\s*)"[^"]*"/, '$1"<generated>"');
const LANE_RE = /<!-- agent2mind:lanes:start -->[\s\S]*?<!-- agent2mind:lanes:end -->/;
const withoutLaneStamp = (t) => (t || '').replace(/(_Generated by agent2mind on )\d{4}-\d{2}-\d{2}(\.)/, '$1<generated>$2');

// Never echo a live secret through /api/state, /api/plan or /api/apply.
// These patterns guard the copy sent to the browser.
export function redactSecrets(text) {
  if (typeof text !== 'string' || !text) return text;
  return text
    .replace(/-----BEGIN ([A-Z ]*PRIVATE KEY)-----[\s\S]*?-----END \1-----/g,
      (_, kind) => `-----BEGIN ${kind}-----\n…redacted…\n-----END ${kind}-----`)
    .replace(/\b(sk-[A-Za-z0-9_-]{8,})/g, (m) => 'sk-…' + m.slice(-4))
    .replace(/((?:[A-Za-z0-9_]*(?:API_KEY|TOKEN|SECRET|PASSWORD|PASSWD)[A-Za-z0-9_]*)\s*["']?\s*[=:]\s*["']?)([^\s"',]{12,})/gi,
      (_, p, v) => p + '…' + v.slice(-4));
}

export function redactPlan(plan) {
  if (!plan) return plan;
  return {
    ...plan,
    changes: (plan.changes || []).map((c) => ({
      ...c,
      before: redactSecrets(c.before),
      after: redactSecrets(c.after)
    })),
    // Defense in depth: a warning already carries only ids and a fixed
    // category, but anything secret-shaped that reaches it is masked here too.
    ...(Array.isArray(plan.warnings) ? { warnings: plan.warnings.map((w) => redactSecrets(w)) } : {})
  };
}

export function buildPlan(s, scan, opts = {}) {
  const changes = [], privileged = [];
  // Compose login-file edits into one change per file so they share a backup.
  const loginFiles = [P.PROFILE, P.BASHRC];
  const dotWrites = new Map();
  const editDot = (file, edit, target) => {
    let entry = dotWrites.get(file);
    if (!entry) {
      const before = read(file);
      if (before == null) return;
      entry = { before, after: before, targets: new Set() };
      dotWrites.set(file, entry);
    }
    entry.after = edit(entry.after);
    if (target) entry.targets.add(target);
  };
  const queueDot = (file, name, value, target) => editDot(file, (raw) => replaceOrAppend(raw, name, value), target);

  const envBefore = read(P.ENV_FILE) || '';
  // One render feeds both env.sh and the skip warnings: the warnings must
  // describe exactly the render env.sh was written from, so the bindings are
  // never rendered twice with different inputs (each call would generate its
  // own per-call key marker). A total failure keeps the old swallow-everything
  // behavior; per-binding skips are reported below.
  let providerInfo = null;
  try { providerInfo = providerEnvExportInfo(s); } catch { providerInfo = null; }
  const retiredLines = new Map();
  const envAfter = envFileContent(s, { providerInfo, previous: envBefore, retiredLines });
  let envChange;
  if (!envBefore || withoutEnvStamp(envBefore) !== withoutEnvStamp(envAfter)) {
    envChange = planEnvChange(P.ENV_FILE, envBefore, envAfter, retiredLines);
    changes.push(envChange);
  }
  // DSH1c: a binding whose render or probe threw contributed no exports and
  // Apply wrote env.sh without its key/endpoint lines — say so in the plan
  // instead of dropping the skip silently. `skipped[].error` is a fixed
  // category ('unknown-kind', 'probe-failed', 'render-failed'), never error
  // text, so the warning carries no secret; the ids pass through
  // redactSecrets anyway.
  const warnings = ((providerInfo && providerInfo.skipped) || []).map((k) =>
    `provider binding ${redactSecrets(k.agent)} -> ${redactSecrets(k.provider)} skipped (${k.error}); its env.sh exports were not written`);
  if (envChange?.dropped) warnings.push(`env.sh will remove retired exports ${envChange.dropped.join(', ')}`);

  for (const a of s.agents) {
    const def = byId(a.id);
    if (!def || !a.enabled) continue;
    if (a.id === 'pi' && (!a.provider || a.provider === 'native') && (a.model || (a.provider && a.providerModels && a.providerModels[a.provider]))) {
      const f = path.join(P.HOME, '.pi', 'agent', 'settings.json');
      const raw = read(f);
      if (raw) {
        let j; try { j = JSON.parse(raw); } catch { j = null; }
        const bound = a.provider && a.provider !== 'native' ? providerById(a.provider) : null;
        const model = (bound && a.providerModels && a.providerModels[a.provider]) || a.model;
        const wantProvider = (bound && bound.kind === 'openrouter') || isOpenRouterId(model) ? 'openrouter' : j?.defaultProvider;
        if (j && (j.defaultModel !== model || (wantProvider && j.defaultProvider !== wantProvider))) {
          const next = JSON.stringify({ ...j, defaultModel: model, ...(wantProvider ? { defaultProvider: wantProvider } : {}) }, null, 2) + '\n';
          changes.push({ target: `agent:${a.id}`, kind: 'pi settings', file: f, before: raw, after: next });
        }
      }
    }
    if (a.id === 'muse') {
      // Login files are sourced too: an unsafe value never reaches them (validateStrategy rejects it on save).
      const flags = compose(a);
      if (!shellUnsafe(flags)) for (const f of loginFiles) queueDot(f, 'MUSE_FLAGS', flags, `agent:${a.id}`);
    }
    // codex with a custom provider keeps its model in config.toml. Edit only that
    // assignment; provider blocks, hooks and trust state stay byte-identical.
    if (a.id === 'codex') {
      const codex = readCodexConfig();
      const raw = codex.present ? read(codex.file) : null;
      if (raw && codexModelInConfig(codex) && a.model && codex.model !== a.model) {
        const next = raw.replace(/^(\s*model\s*=\s*")[^"]*(")/m, (_, pre, post) => `${pre}${a.model}${post}`);
        if (next !== raw) changes.push({ target: `agent:${a.id}`, kind: 'codex config', file: codex.file, before: raw, after: next });
      }
    }
    // goose keeps the model under the active provider in config.yaml; a second
    // provider (`azure`, `azure_foundry`, …) is a fallback the operator switches to.
    if (a.id === 'goose') {
      const goose = readGooseConfig();
      const raw = goose.present ? read(goose.file) : null;
      if (raw && gooseModelInConfig(goose) && a.model) {
        const next = alignGooseConfig(raw, a.model);
        if (next && next !== raw) changes.push({ target: `agent:${a.id}`, kind: 'goose config', file: goose.file, before: raw, after: next });
      }
    }
  }

  const providerPlan = planProviders({ ...(s.targets?.length ? { targets: safeTargets(s.targets) } : {}), agents: s.agents, bindings: s.bindings || [] });
  for (const entry of providerPlan.targets) {
    if (providerPlan.pending.some((p) => p.target.id === entry.target.id)) continue;
    for (const change of entry.changes) {
      const previous = changes.findIndex((c) => c.file === change.file);
      if (previous >= 0) changes.splice(previous, 1);
      changes.push({ ...change, target: `agent:${change.agent}` });
    }
  }

  // Provider env is referenced from the 600 vault. Write the same references
  // into the service account's login files so Orca-launched agents (which do not
  // go through bin/agent-project) inherit them too.
  const loginExports = new Set();
  for (const a of s.agents) {
    if (!a.enabled || (!a.provider && !(a.providerFallback || []).length)) continue;
    let lines = [];
    try { lines = providerEnvExports({ agents: [a] }); } catch { lines = []; }
    for (const line of lines) {
      const m = line.match(/^export ([A-Z][A-Z0-9_]*)="(.*)"$/);
      if (!m) continue;
      loginExports.add(m[1]);
      for (const f of loginFiles) queueDot(f, m[1], m[2], `agent:${a.id}`);
    }
  }
  for (const [name, defaultValue] of providerInfo?.defaultOnly || []) {
    if (loginExports.has(name)) continue;
    for (const file of loginFiles) editDot(file, (raw) => removeDefaultEndpointBlock(raw, name, defaultValue));
  }
  for (const [file, entry] of dotWrites) {
    if (entry.after === entry.before) continue;
    changes.push({ target: [...entry.targets].join(',') || 'dotfile', kind: 'dotfile', file, before: entry.before, after: entry.after });
  }

  let roles;
  for (const [name, cfg] of Object.entries(s.projects)) {
    if (!cfg.apply) continue;
    const proj = scan.projects.find((p) => p.name === name);
    if (!proj) continue;
    const file = path.join(proj.dir, 'docs', 'agents', 'fleet.json');
    const before = read(file) || '';
    const oldFleet = parseFleet(before);
    const fleet = mergeParsedFleet(oldFleet, fleetJson(s, name, scan), { removed: cfg.removed, scan });
    const after = JSON.stringify(fleet, null, 2) + '\n';
    const ownerProfile = fleet.policy.orchestrator;
    const target = `project:${name}`;
    if (before !== after && (!before || withoutFleetStamp(before) !== withoutFleetStamp(after))) {
      changes.push({ target, kind: 'fleet.json', file, before, after, ...(ownerProfile ? { ownerProfile, projectDir: proj.dir } : {}) });
      const oldProfile = oldFleet?.policy?.orchestrator;
      if (!ownerProfile && oldProfile) {
        roles ??= loadRoles();
        const owner = resolveOwner({ orchestrator: oldProfile }, roles);
        if (owner.ok && projectOwnerClearDrift(proj.dir, orchestratorProfiles(roles)[owner.profile])) {
          changes.push({ target, kind: 'project owner clear', file, before, after, oldProfile, projectDir: proj.dir });
        }
      }
    } else if (ownerProfile) {
      roles ??= loadRoles();
      const owner = resolveOwner({ orchestrator: ownerProfile }, roles);
      if (owner.ok && projectOwnerDrift(proj.dir, orchestratorProfiles(roles)[owner.profile])) {
        changes.push({ target, kind: 'project owner', file, before, after: before, ownerProfile, projectDir: proj.dir });
      }
    }

    // Keep the generated schema docs' lane tables in sync with the strategy. A doc with
    // no table yet gets one appended (as `bootstrap` does), so a new project's lead reads
    // the strategy too. Only marker-delimited blocks are touched; hand-written text is never rewritten.
    const owner = docsOwner(fleet.policy);
    const block = laneBlock(s, Array.isArray(cfg.agents) ? cfg.agents : [], {
      maxConcurrent: fleet.policy.maxConcurrent,
      ceiling: fleet.policy.maxConcurrentCeiling,
      lanes: fleet.lanes
    });
    for (const docName of ['CLAUDE.md', 'AGENTS.md']) {
      const doc = path.join(proj.dir, docName);
      const raw = read(doc);
      if (!raw) continue;
      const hadLanes = LANE_RE.test(raw);
      let next = upsertOrchestrator(raw, owner);
      next = hadLanes ? next.replace(LANE_RE, block) : `${next.replace(/\s+$/, '')}\n\n${block}\n`;
      if (next !== raw && withoutLaneStamp(next) !== withoutLaneStamp(raw)) {
        const kind = `${docName} lanes + orchestrator`;
        changes.push({ target: `project:${name}`, kind, file: doc, before: raw, after: next });
      }
    }

    const gemini = path.join(proj.dir, 'GEMINI.md');
    const raw = read(gemini);
    const next = raw !== null ? upsertOrchestrator(raw, owner)
      : owner?.agent === 'agy' ? renderGemini({ name }, { owner }) : null;
    if (next !== raw) {
      changes.push({ target: `project:${name}`, kind: 'GEMINI.md orchestrator', file: gemini, before: raw ?? '', after: next });
    }
  }

  if (opts.updateClaudeMd) {
    const raw = read(P.CLAUDE_MD);
    if (raw) {
      const re = /<!-- agent2mind:lanes:start -->[\s\S]*?<!-- agent2mind:lanes:end -->/;
      const block = laneBlock(s);
      const after = re.test(raw) ? raw.replace(re, block) : `${raw}\n\n${block}\n`;
      if (after !== raw) changes.push({ target: 'global', kind: 'CLAUDE.md lanes', file: P.CLAUDE_MD, before: raw, after });
    }
  }

  // agent-dispatch's baked-in defaults are owned by another user — propose, never write.
  const cmds = ['sudo cp /usr/local/bin/agent-dispatch /usr/local/bin/agent-dispatch.bak-$(date +%F)'];
  for (const a of s.agents.filter((x) => x.enabled)) {
    const v = envVar(a.id);
    cmds.push('# ' + a.id + ': want  $' + '{' + v + ':-' + compose(a) + '}');
  }
  privileged.push({
    target: 'dispatcher',
    reason: 'agent-dispatch is owned by another user. env.sh already overrides its defaults at runtime, so this is hardening only.',
    commands: cmds
  });

  return { changes, privileged, generatedAt: TS(),
    ...(providerPlan.pending.length ? { pending: providerPlan.pending } : {}),
    ...(warnings.length ? { warnings } : {}) };
}

// After Apply wrote a project's fleet.json, a removal it carried out is done: drop it from the saved
// strategy at once, so restoring the lane by hand later is not undone by a stale marker (PRD T12,
// codex review r2 B1). Only the `removed` fields of data/strategy.json are touched.
// tmp + rename, so a crash mid-write cannot leave a truncated data/strategy.json (dsh review r3 N1).
// Keeps the file's mode (a private 0600 strategy stays 0600, codex review r4 B2). An existing file is
// backed up first (review gate); a directory that refuses new files therefore fails closed at the backup,
// before anything is written (T12 follow-ups, dsh review B1). The in-place fallback below remains only
// for a permission error on the tmp write or rename after the backup succeeded; any failure throws, so
// the caller can report it.
function writeStrategyAtomic(file, data) {
  const text = JSON.stringify(data, null, 2) + '\n';
  let mode = 0o600;
  try { mode = fs.statSync(file).mode & 0o777; } catch { /* new file: owner-only */ }
  backupFile(file);
  const tmp = `${file}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, text, { mode });
    fs.chmodSync(tmp, mode);
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.rmSync(tmp, { force: true }); } catch { /* nothing to clean */ }
    // Only a directory that refuses a new file may fall back to an in-place write; any other error
    // (disk full, file-size limit, I/O) must not risk truncating the strategy (codex review r5 B3).
    if (!['EACCES', 'EPERM', 'EROFS'].includes(e && e.code)) throw e;
    fs.writeFileSync(file, text);
  }
}

export function pruneRemovedAfterApply(changes, written, file = P.DATA_FILE) {
  const done = new Set((written || []).map((w) => w.file));
  const lanesByProject = {};
  for (const c of changes || []) {
    if (c.kind !== 'fleet.json' || !done.has(c.file) || !String(c.target).startsWith('project:')) continue;
    try { lanesByProject[c.target.slice('project:'.length)] = (JSON.parse(c.after).lanes || []).map((l) => l && l.agent); } catch { /* not a fleet we can read */ }
  }
  if (!Object.keys(lanesByProject).length) return false;
  // An unreadable strategy here means the removal Apply just carried out stays pending: throw so applyPlan
  // reports it instead of success (codex review r5 B1).
  let raw;
  try { raw = fs.readFileSync(file, 'utf8'); }
  catch (e) { throw new Error(`cannot read ${file}: ${(e && (e.code || e.message)) || String(e)}`); }
  const disk = JSON.parse(raw);
  let changed = false;
  for (const [name, agents] of Object.entries(lanesByProject)) {
    const cfg = disk && disk.projects && disk.projects[name];
    if (!cfg || !Array.isArray(cfg.removed)) continue;
    const keep = cfg.removed.filter((id) => agents.includes(id));
    if (keep.length === cfg.removed.length) continue;
    if (keep.length) cfg.removed = keep; else delete cfg.removed;
    changed = true;
  }
  if (changed) writeStrategyAtomic(file, disk);
  return changed;
}

function restoreFleetAfterOwnerClear(change, backup) {
  const stat = fs.lstatSync(change.file);
  if (!stat.isFile() || read(change.file) !== change.after) throw new Error('fleet changed during owner cleanup');
  if (!backup) throw new Error('fleet backup is unavailable');
  // Apply already backed up the live fleet. Rename that backup to restore it even if
  // the cleanup failed because the filesystem cannot allocate space for another write.
  fs.renameSync(backup, change.file);
  if ((stat.mode & 0o777) !== 0o600) fs.chmodSync(change.file, stat.mode & 0o777);
}

export function applyPlan(plan, { confirm = false, force = false } = {}) {
  if (!confirm) return { applied: false, reason: 'preview only' };
  const changes = plan.changes.filter((c) => c.kind !== 'project owner' && c.kind !== 'project owner clear');
  const result = applyProviders({ targets: [{ target: defaultTarget(), changes }], pending: plan.pending }, { yes: true, force });
  const written = new Set(result.written.map((w) => w.file));
  const projectOwners = [];
  let roles;
  for (const c of plan.changes) {
    const clearing = c.kind === 'project owner clear';
    const profileName = clearing ? c.oldProfile : c.ownerProfile;
    const requiresFleetWrite = clearing || c.kind === 'fleet.json';
    if (!profileName || (requiresFleetWrite && !written.has(c.file))) continue;
    if (read(c.file) !== c.after) {
      result.refused.push({ file: c.file, reason: 'fleet changed before applying project owner' });
      continue;
    }
    roles ??= loadRoles();
    const owner = resolveOwner({ orchestrator: profileName }, roles);
    // The resolver returns identity and model. The stored profile also has Claude's effort and fallbacks.
    const applyOwner = clearing ? clearProjectOwner : applyProjectOwner;
    const applied = owner.ok ? applyOwner(c.projectDir, orchestratorProfiles(roles)[owner.profile]) : owner;
    projectOwners.push({ project: c.target.slice('project:'.length), profile: owner.profile, agent: owner.agent,
      ...(clearing ? { cleared: true } : {}), ...applied });
    if (!applied.ok) {
      result.errors.push({ file: applied.path || c.file, error: applied.error });
      if (clearing) {
        const index = result.written.findIndex((w) => w.file === c.file);
        try {
          restoreFleetAfterOwnerClear(c, result.written[index].backup);
          result.written.splice(index, 1);
          written.delete(c.file);
        } catch (e) {
          result.errors.push({ file: c.file, error: `could not restore fleet after owner cleanup failed: ${e.message}` });
        }
      }
    }
  }
  // A removal Apply carried out must not stay pending: report a failure to clear it instead of success.
  try { pruneRemovedAfterApply(changes, result.written); } catch (e) {
    result.errors.push({ file: P.DATA_FILE, error: 'could not clear the removal markers Apply carried out: ' + String((e && e.message) || e) });
  }
  return { applied: result.errors.length === 0 && result.refused.length === 0, written: result.written, at: TS(),
    ...(projectOwners.length ? { projectOwners } : {}),
    ...(result.pending.length ? { pending: result.pending } : {}),
    ...(result.errors.length ? { errors: result.errors } : {}),
    ...(result.refused.length ? { refused: result.refused } : {}) };
}

export function exportMarkdown(s, scan, health, spend, gate) {
  const L = [];
  L.push('# Agent fleet strategy', '', `_Generated by agent2mind on ${TS().slice(0, 10)} · machine \`${scan.home}\` · orca ${scan.orca || 'n/a'}_`, '');
  const ceiling = ceilingOf(s.policy);
  L.push('## Policy', '', `- Max concurrent ceiling: ${ceiling == null ? '**none** (each project runs its assigned, ready + dispatchable lanes; set a number to throttle)' : `**${ceiling}** (project limit = min(ceiling, ready + dispatchable lanes))`}`, `- Only the coordinator dispatches: **${s.policy.onlyCoordinatorDispatches}**`, `- Excluded from model management: ${(s.policy.exclude || []).map((x) => `\`${x}\``).join(', ') || 'none'}`, `- ${s.policy.laneRule}`, '');
  L.push('## Roster', '', '| Worker | Lane | Model | Flags | Ready | Health | Dispatches |', '|---|---|---|---|---|---|---|');
  for (const a of s.agents) {
    const seen = scan.agents.find((x) => x.id === a.id) || {};
    const h = health?.agents?.[a.id];
    L.push(`| \`${a.id}\`${a.enabled ? '' : ' _(off)_'} | ${a.lane} | ${a.model || '—'} | \`${compose(a) || '—'}\` | ${seen.ready ? 'yes' : '**no**'} | ${h?.score ?? '—'} | ${h?.dispatches ?? 0} |`);
  }
  L.push('', '## Where the fleet is bleeding', '');
  const tot = health?.totals || {};
  for (const c of Object.entries(tot)) if (c[0] !== 'dispatches' && c[1]) L.push(`- **${c[0]}**: ${c[1]} dispatches`);
  if (gate) L.push(`- **gate**: ${gate.runs} runs, ${gate.accept} accept / ${gate.escalate} escalate`);
  L.push('', '## Spend observed', '');
  L.push(`- Session tokens (pi/grok/codex/opencode logs): ${(spend?.total?.total || 0).toLocaleString()} total, ${(spend?.total?.input || 0).toLocaleString()} in / ${(spend?.total?.output || 0).toLocaleString()} out`);
  L.push(`- Gate tokens: ${(gate?.tokens || 0).toLocaleString()}`, '', '> Token counts are real (local logs). Money is shown only where you set a rate per model — this app never invents a price.', '');
  L.push('## Per project', '', '| Project | Dispatches | Last | Agents | Missing |', '|---|---|---|---|---|');
  for (const p of scan.projects.filter((p) => p.dispatches || s.projects[p.name]?.apply)) {
    const gaps = [];
    if (!p.hasSetupHook && p.stack !== 'node') gaps.push(`setup hook (${p.stack})`);
    if (!p.hasFleet && s.projects[p.name]?.apply) gaps.push('fleet.json');
    if (!p.hasRoutingLog) gaps.push('routing log');
    L.push(`| ${p.name}${s.projects[p.name]?.apply ? '' : ' _(not applied)_'} | ${p.dispatches} | ${p.lastDispatch || '—'} | ${p.agentsUsed.join(', ') || '—'} | ${gaps.join(', ') || '—'} |`);
  }
  L.push('', '## To change a model', '', '1. Pick the model in the dashboard (sources: orca catalog, current config, history).', '2. Preview the plan — every file change is shown before it is written.', '3. Apply. `agent-dispatch` sources `~/.config/agent2mind/env.sh` on every run; it supplies defaults, and a project lane pin passed by `bin/agent-project` wins.', '4. If a lane keeps failing after a model change, the brief is the problem, not the model — check "Left the brief".', '');
  return L.join('\n');
}

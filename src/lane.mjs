import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import * as P from './paths.mjs';
import { envVar, runTemplate } from './agents.mjs';
import { dispatcherBranches, scanAgents } from './scan.mjs';
import { liveCheck } from './verify.mjs';
import { HEADLESS } from './headless.mjs';

const read = (file) => { try { return fs.readFileSync(file, 'utf8'); } catch { return null; } };
const slug = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'lane';

export const KNOWN_CAPABILITIES = Object.freeze(['core', 'ui', 'api', 'tests', 'perf', 'tail', 'docs', 'migration', 'research', 'review']);

export function laneCoverage(fleetOrLanes, capabilities = KNOWN_CAPABILITIES) {
  const rows = Array.isArray(fleetOrLanes) ? fleetOrLanes : fleetOrLanes?.lanes;
  const lanes = (Array.isArray(rows) ? rows : [])
    .filter((lane) => lane && lane.enabled !== false && lane.ready !== false && lane.dispatchable !== false);
  const byCapability = Object.fromEntries(capabilities.map((cap) => [cap, lanes
    .filter((lane) => lane.generalist === true || (Array.isArray(lane.capabilities) && lane.capabilities.includes(cap)))
    .map((lane) => lane.agent)]));
  return {
    coverage: Object.fromEntries(capabilities.map((cap) => [cap, byCapability[cap].length > 0])),
    byCapability,
    undeclared: lanes.filter((lane) => lane.generalist !== true && !(Array.isArray(lane.capabilities) && lane.capabilities.length)).map((lane) => lane.agent),
    generalists: lanes.filter((lane) => lane.generalist === true).map((lane) => lane.agent)
  };
}

// The shared dispatcher is root-owned. A project may point at a private copy
// (Goose, for example) through runtime.dispatcher or --dispatcher.
export function dispatcherHasAgent(file, agent) {
  const raw = read(file);
  if (!raw) return false;
  return new RegExp('^\\s*' + String(agent).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\)', 'm').test(raw);
}

// A project's fleet.json may name a private dispatcher (runtime.dispatcher), but that file is
// project-controlled and the dispatcher runs with the operator's environment and provider keys.
// Run it only when the operator allowed that exact file (security review S-B2): the shared
// dispatcher, AGENT2MIND_DISPATCH, or a path listed in AGENT2MIND_DISPATCH_ALLOW (":"-separated).
// The file must also be owned by root or this user and not writable by group or others.
const realOrNull = (f) => { try { return fs.realpathSync(f); } catch { return null; } };
export function allowedDispatchers(env = process.env) {
  return ['/usr/local/bin/agent-dispatch', env.AGENT2MIND_DISPATCH || '', ...String(env.AGENT2MIND_DISPATCH_ALLOW || '').split(':')]
    .map((f) => f.trim()).filter(Boolean);
}
export function checkProjectDispatcher(file, { env = process.env, uid = typeof process.getuid === 'function' ? process.getuid() : null } = {}) {
  // A relative value resolves against whatever cwd checks it and against the project when spawned
  // (T17a F2), so only absolute paths are accepted from a project file.
  if (!path.isAbsolute(String(file || ''))) return { ok: false, error: `dispatcher ${file} from fleet.json runtime.dispatcher must be an absolute path` };
  const real = realOrNull(String(file || ''));
  if (!real) return { ok: false, error: `dispatcher ${file} does not exist` };
  const allowed = allowedDispatchers(env).map(realOrNull).filter(Boolean);
  if (!allowed.includes(real)) return { ok: false, error: `dispatcher ${file} from fleet.json runtime.dispatcher is not allowed; add it to AGENT2MIND_DISPATCH_ALLOW or pass --dispatcher` };
  let st;
  try { st = fs.statSync(real); } catch (e) { return { ok: false, error: `cannot stat dispatcher ${real}: ${e.message}` }; }
  if (st.mode & 0o022) return { ok: false, error: `dispatcher ${real} is writable by group or others` };
  if (!st.isFile()) return { ok: false, error: `dispatcher ${real} is not a regular file` };
  if (uid != null && st.uid !== 0 && st.uid !== uid) return { ok: false, error: `dispatcher ${real} is owned by uid ${st.uid}, not root or this user` };
  return { ok: true, file: real };
}

// Copy a checked dispatcher to a private, content-addressed 0700 file and return that path, so replacing
// the checked file after the check cannot change what runs (T17a round-2 S3, T17d). The copy is kept:
// agent-dispatch --bg re-executes itself via "$(realpath "$0")" in the background, so deleting it after
// spawn would break that (T17d round-1 review B1). It lives in the state dir, not /tmp (noexec mounts).
export function privateDispatcherCopy(file, { dir = path.join(P.STATE_DIR, 'dispatchers') } = {}) {
  try {
    const content = fs.readFileSync(file);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.chmodSync(dir, 0o700);
    const copy = path.join(dir, createHash('sha256').update(content).digest('hex'));
    let current = null;
    try { current = fs.readFileSync(copy); } catch { /* not there yet */ }
    if (!current || !current.equals(content)) {
      const tmp = `${copy}.tmp-${process.pid}-${Date.now()}`;
      fs.writeFileSync(tmp, content, { mode: 0o700 });
      fs.renameSync(tmp, copy);
    }
    fs.chmodSync(copy, 0o700);
    if (!fs.readFileSync(copy).equals(content)) return { ok: false, error: 'dispatcher copy does not match the checked file' };
    return { ok: true, path: copy };
  } catch (e) { return { ok: false, error: `cannot copy dispatcher: ${e.message}` }; }
}

export function fleetPath(projectRoot) {
  return path.join(projectRoot, 'docs', 'agents', 'fleet.json');
}

export function readFleet(projectRoot) {
  const file = fleetPath(projectRoot);
  const raw = read(file);
  if (!raw) return { file, fleet: null, error: `no fleet.json at ${file}` };
  let fleet;
  try { fleet = JSON.parse(raw); } catch (e) { return { file, fleet: null, error: `cannot parse ${file}: ${e.message}` }; }
  if (!Array.isArray(fleet.lanes)) return { file, fleet, error: `${file} has no lanes array` };
  return { file, fleet, error: null };
}

// The model a lane actually runs. A per-project pin the agent advertises is passed with the
// agent's model flag, so it wins over the agent's global default (QWEN_FLAGS etc.); otherwise
// the lane runs whatever the agent is globally configured with.
export function laneRunModel(lane, agent) {
  const pin = lane && lane.model;
  if (pin && agent && agent.flag && Array.isArray(agent.advertised) && agent.advertised.includes(pin)) return pin;
  return (agent && agent.model && (agent.model.value || null)) || null;
}

export function splitFlags(flags) {
  const tokens = (flags || '').match(/(?:[^\s'"]+|"[^"]*"|'[^']*')+/g) || [];
  return tokens.map((token) => token.replace(/"([^"]*)"|'([^']*)'/g, (_, double, single) => double ?? single));
}

export function flagModel(flags) {
  const tokens = splitFlags(flags);
  let model = null;
  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token === '--model' || token === '-m') model = tokens[i + 1] ?? null;
    else if (token.startsWith('--model=')) model = token.slice('--model='.length);
    else if (token.startsWith('-m=')) model = token.slice(3);
  }
  return model;
}

export function probeLane(lane, agent, { runLive, now = () => new Date() } = {}) {
  const run = HEADLESS[agent.id]?.probe || agent.headless?.probe || runTemplate(agent);
  if (!run) return { ok: false, reason: 'no run template is configured' };
  const { status, detail, output } = liveCheck(run, splitFlags(lane.flags), runLive);
  return status === 'pass'
    ? { ok: true, at: now().toISOString(), used: flagModel(lane.flags) ?? lane.model, output }
    : { ok: false, reason: detail, output };
}

export function pinRunEvidence(lane, runs, { flagsChangedAt = null, routerModels = [] } = {}) {
  if (!lane?.model) return null;
  const router = Array.isArray(routerModels) && routerModels.includes(lane.model);
  let newest = flagsChangedAt == null ? -Infinity
    : typeof flagsChangedAt === 'number' ? flagsChangedAt : Date.parse(flagsChangedAt);
  let evidence = null;
  for (const run of runs) {
    if (run.agent !== lane.agent) continue;
    const at = Date.parse(run.at);
    if (!Number.isFinite(at) || !(at >= newest) || (evidence && at === newest)) continue;
    // Raw session data records request counts. Use the dominant model, as the audit does.
    const used = run.used === undefined
      ? Object.entries(run.modelsUsed || {}).filter(([, count]) => Number.isFinite(count) && count > 0)
        .sort(([a, aCount], [b, bCount]) => bCount - aCount || a.localeCompare(b))[0]?.[0]
      : run.used;
    if (!router && used !== lane.model) continue;
    newest = at;
    evidence = { branch: run.branch, at: run.at, used: used ?? null };
    if (router) evidence.via = lane.model;
  }
  return evidence;
}

export function selectLane(fleet, { lane = '', agent = '' } = {}) {
  const lanes = (fleet && Array.isArray(fleet.lanes) ? fleet.lanes : []).filter((l) => l && l.agent);
  if (!lanes.length) return { lane: null, error: 'fleet.json has no usable lanes (each lane needs an agent)' };
  if (agent) {
    const found = lanes.filter((l) => l.agent === agent);
    if (!found.length) return { lane: null, error: `no lane for agent "${agent}" (available: ${lanes.map((l) => l.agent).join(', ')})` };
    if (found.length > 1 && !lane) return { lane: null, error: `agent "${agent}" has ${found.length} lanes; pass --lane (${found.map((l) => l.lane || l.agent).join(', ')})` };
    if (lane) {
      const exact = found.find((l) => l.lane === lane) || found.find((l) => slug(l.lane) === slug(lane));
      return exact ? { lane: exact, error: null } : { lane: null, error: `agent "${agent}" has no lane "${lane}"` };
    }
    return { lane: found[0], error: null };
  }
  if (lane) {
    // Several agents can share a lane name (codex and qwen both on "core implementation"):
    // picking the first would silently act on the wrong worker, so ask for --agent.
    const byName = lanes.filter((l) => l.lane === lane);
    const named = byName.length ? byName : lanes.filter((l) => slug(l.lane) === slug(lane));
    if (named.length > 1 && !lanes.some((l) => l.agent === lane)) {
      return { lane: null, error: `${named.length} lanes are named "${lane}"; pass --agent (${named.map((l) => l.agent).join(', ')})` };
    }
    const exact = byName[0] || lanes.find((l) => l.agent === lane) || named[0];
    return exact ? { lane: exact, error: null } : { lane: null, error: `no lane "${lane}" (available: ${lanes.map((l) => l.lane || l.agent).join(', ')})` };
  }
  const preferred = fleet && fleet.runtime && fleet.runtime.defaultLane
    ? lanes.find((l) => l.lane === fleet.runtime.defaultLane || l.agent === fleet.runtime.defaultLane)
    : null;
  if (preferred) return { lane: preferred, error: null };
  if (lanes.length === 1) return { lane: lanes[0], error: null };
  return { lane: null, error: `fleet.json has ${lanes.length} lanes; pass --lane (${lanes.map((l) => l.lane || l.agent).join(', ')})` };
}

function modelFlag(agent, model) {
  if (!agent.flag || !model) return '';
  return `${agent.flag} ${model}`;
}

function hasFlag(flags, flag) {
  return new RegExp('(?:^|\\s)' + String(flag).replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?:\\s|=|$)').test(String(flags || ''));
}

export function validateLane({ projectRoot = process.cwd(), lane = '', agent = '', scan, fleet: suppliedFleet, dispatcher = '', runEvidence } = {}) {
  const found = suppliedFleet ? { file: fleetPath(projectRoot), fleet: suppliedFleet, error: null } : readFleet(projectRoot);
  const errors = [];
  const warnings = [];
  const checks = { fleet: !!found.fleet, lane: false, registered: false, ready: false, dispatchable: false, dispatcher: false, model: false, modelAdvertised: false, flagVerified: false };
  const base = { ok: false, projectRoot: path.resolve(projectRoot), fleetPath: found.file, fleet: found.fleet, coverage: laneCoverage(found.fleet), lane: null, agent: null, model: null, flags: '', envVar: null, errors, warnings, checks };
  if (found.error) { errors.push(found.error); return base; }
  const picked = selectLane(found.fleet, { lane, agent });
  if (picked.error) { errors.push(picked.error); return { ...base, checks: { ...checks, fleet: true } }; }
  const row = picked.lane;
  const scanned = scan || scanAgents();
  const match = (scanned || []).find((a) => a.id === row.agent);
  const model = row.model || (match && match.model && match.model.value) || null;
  const evidencedModel = runEvidence?.via ?? runEvidence?.used;
  const flags = String(row.flags || (match && match.baseFlags) || '').trim();
  const effectiveFlags = flags || modelFlag(match || {}, model);
  const finalFlags = match && match.flag && model && !hasFlag(effectiveFlags, match.flag)
    ? `${effectiveFlags} ${modelFlag(match, model)}`.trim()
    : effectiveFlags;
  const out = {
    ...base,
    lane: { agent: row.agent, lane: row.lane || '', capabilities: Array.isArray(row.capabilities) ? row.capabilities : [], generalist: row.generalist === true, model: model || '', flags: finalFlags, fallbackModels: row.fallbackModels || [], provider: row.provider || 'native', providerFallback: row.providerFallback || [], providerModels: row.providerModels || {}, usedHere: !!row.usedHere },
    agent: match ? {
      id: match.id, lane: match.lane, bin: match.bin, binPath: match.binPath,
      ready: !!match.ready, dispatchable: match.dispatchable !== false,
      flag: match.flag || '', flagVerified: !!match.flagVerified,
      models: match.models || [], advertised: match.advertised || [], headless: match.headless || null
    } : { id: row.agent },
    model,
    flags: finalFlags,
    envVar: match ? (match.flagsVar || envVar(match.id)) : envVar(row.agent),
    checks: {
      ...checks,
      lane: true,
      registered: !!match,
      ready: !!(match && match.ready),
      dispatchable: !!(match && match.dispatchable !== false),
      model: !!model,
      modelAdvertised: !!(match && model && ((match.advertised || match.models || []).includes(model))),
      flagVerified: !!(match && match.flagVerified)
    }
  };
  // A2A dispatch never touches the shared dispatcher file, so it is checked
  // independently of a --dispatcher argument.
  if (match?.dispatchVia === 'a2a') out.checks.dispatcher = 'a2a';
  if (dispatcher && match?.dispatchVia !== 'a2a') {
    if (dispatcherHasAgent(dispatcher, row.agent)) out.checks.dispatcher = 'branch';
    else if (match?.dispatchVia === 'template' && dispatcherBranches(read(dispatcher)).generic) out.checks.dispatcher = 'template';
  }
  if (!match) errors.push(`agent "${row.agent}" is not registered in data/agents.json (project-only reference)`);
  else {
    const isA2a = match.runtime === 'a2a';
    if (!match.ready) errors.push(isA2a
      ? `${match.id} is not ready: ${match.note || 'A2A endpoint not configured'}`
      : `${match.id} is not ready: ${match.bin} is not on PATH`);
    if (dispatcher && !out.checks.dispatcher) errors.push(`dispatcher ${dispatcher} has no branch for ${match.id} and no A2M_RUN_ template`);
    else if (!dispatcher && match.dispatchable === false) errors.push(`${match.id} has no agent-dispatch branch`);
    if (!model) {
      if (match.headless && out.checks.dispatcher === 'branch') warnings.push(`${match.id} has no lane model; its headless config owns provider/model`);
      else errors.push(`lane "${row.lane || row.agent}" has no model`);
    } else if ((match.advertised || []).length && !(match.advertised || []).includes(model) && evidencedModel !== model) {
      const available = (match.advertised || []).slice(0, 8);
      errors.push(`${match.id} does not advertise model "${model}"${available.length ? ` (available: ${available.join(', ')})` : ''}`);
    }
    if (!isA2a && match.flag && !match.flagVerified) warnings.push(`${match.id} model flag "${match.flag}" is unverified`);
    if (match.flag && model && !hasFlag(finalFlags, match.flag)) warnings.push(`model "${model}" is not present in the lane flags`);
    if (!match.flag && model) warnings.push(`${match.id} has no model flag; model "${model}" is informational`);
  }
  if (!finalFlags) warnings.push('lane has no flags; the dispatcher will use its default flags');
  if (!out.lane.capabilities.length && !out.lane.generalist) warnings.push('lane has no declared capabilities or generalist opt-in; ineligible for typed tasks');
  out.checks.dispatchable = dispatcher ? !!out.checks.dispatcher : !!(match && match.dispatchable !== false);
  out.ok = errors.length === 0;
  return out;
}

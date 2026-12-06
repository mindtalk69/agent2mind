import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';
import { loadRoutingPolicy } from './routing.mjs';
import { buildCapacity, laneModelAvailability } from './capacity.mjs';
import { readProviderCredits } from './provider-credit.mjs';
import { delegationPolicy } from './delegation.mjs';
import { canonicalTypes } from './ladder.mjs';
import { defaultCoordinators } from './orchestrator-owner.mjs';

const ORID = (id) => String(id || '').replace(/^openrouter\//, '');
const cleanPrice = (v) => (Number.isFinite(v) && v >= 0 ? v : null);
const notAdvertised = { available: false, reason: 'not advertised by this agent' };
const notReady = { available: false, reason: 'agent is not ready or not dispatchable' };

export function modelRowFromScan(agent, model, advertisedList = agent.advertised || agent.models || []) {
  const verified = advertisedList.includes(model);
  if (!agent.ready || agent.dispatchable === false) return { verified, ...notReady };
  if (verified) return { verified, available: true, reason: 'advertised by the agent' };
  if (advertisedList.length) return { verified, ...notAdvertised };
  return { verified, available: null, reason: 'agent publishes no model list' };
}

export function findModelAvailabilityRow(agent, model) {
  const rows = Array.isArray(agent?.models) ? agent.models : [];
  const row = rows.find((m) => m?.id === model);
  if (row) return row;
  if (agent?.ready === false || agent?.dispatchable === false) return notReady;
  if (agent?.ready && agent.dispatchable && agent.runnable?.includes(model)) {
    return { id: model, available: true, verified: false, hidden: true, reason: 'hidden in the agent picker; supported by its API' };
  }
  // A pin can be absent from the snapshot when it differs from the current model.
  if (rows.some((m) => m?.verified === true || m?.available === true)) return notAdvertised;
  return null;
}

function catalogIndex(openrouter) {
  const rows = (openrouter && openrouter.models && openrouter.models.models) || [];
  return new Map(rows.map((m) => [m.id, m]));
}

function modelMeta(index, id) {
  const m = index.get(ORID(id)) || index.get(id);
  return m ? {
    context: m.context ?? null,
    promptPerM: cleanPrice(m.promptPerM),
    completionPerM: cleanPrice(m.completionPerM),
    free: !!m.free
  } : { context: null, promptPerM: null, completionPerM: null, free: false };
}

function taskList(rules, id) {
  return Object.entries(rules || {})
    .filter(([, ids]) => Array.isArray(ids) && ids.includes(id))
    .map(([task]) => task);
}

// Project lanes are a different fact from machine dispatchability: an agent can be
// ready and dispatchable everywhere while this project has assigned it no lane.
// Keep the lane summary in the snapshot so the MCP can answer both in one call.
function fleetProjects(scan) {
  return (scan?.projects || []).map((p) => ({
    name: p.name,
    hasFleet: !!p.hasFleet,
    updated: p.fleetUpdated || null,
    // The project's assigned limit and the optional throttle are separate facts:
    // the limit is its ready + dispatchable lanes (or the lower of that and a
    // numeric ceiling). Neither counts tooling, which is not an agent lane.
    maxConcurrent: p.fleet?.policy?.maxConcurrent ?? null,
    // An explicit null means "no ceiling"; only a missing field falls back to the
    // old convention where maxConcurrent itself was the ceiling.
    maxConcurrentCeiling: p.fleet?.policy?.maxConcurrentCeiling === undefined
      ? (p.fleet?.policy?.maxConcurrent ?? null)
      : p.fleet.policy.maxConcurrentCeiling,
    freshnessDays: p.fleet?.policy?.freshnessDays ?? null,
    lanes: (Array.isArray(p.fleet?.lanes) ? p.fleet.lanes : [])
      .filter((l) => l && l.agent)
      .map((l) => ({
        agent: String(l.agent),
        lane: l.lane || '',
        model: l.model ?? null,
        flags: l.flags || '',
        ready: l.ready == null ? null : !!l.ready,
        dispatchable: l.dispatchable == null ? null : !!l.dispatchable,
        // `usedHere` is history in this project, not permission. Old fleet files
        // wrote the same boolean as `dispatches`; read both.
        usedHere: !!(l.usedHere ?? l.dispatches),
        verified: l.verified || null,
        verifiedAt: l.verifiedAt ?? null,
        // Read by the capability registry. Unknown stays null.
        shell: typeof l.shell === 'boolean' ? l.shell : null,
        effort: l.effort || null,
        enabled: l.enabled !== false,
        caveats: Array.isArray(l.caveats) ? l.caveats : [],
        note: typeof l.note === 'string' ? l.note : null,
        catalogModel: typeof l.catalogModel === 'string' && l.catalogModel ? l.catalogModel : null,
        catalogFacts: l.catalogFacts === 'all' ? 'all' : null
      }))
  }));
}

function scoreRow(agent, row, { taskType = '', ruleRank = -1, fleetLane = '', fleetModel = null, usedHere = null, activeCount = 0 } = {}) {
  const h = agent.health || {};
  let score = Number.isFinite(h.score) ? h.score : 50;
  const reasons = [];
  if (Number.isFinite(h.score)) reasons.push(`health ${h.score}`);
  if (!Number.isFinite(h.score) && (h.dispatches || 0) === 0) {
    score += 18;
    reasons.push('untested lane opportunity');
  } else if ((h.dispatches || 0) > 0 && (h.dispatches || 0) < 5 && (h.score ?? 50) >= 65) {
    score += 10;
    reasons.push('under-utilized lane');
  } else if ((h.dispatches || 0) >= 25) {
    const loadPenalty = Math.min(15, Math.floor((h.dispatches - 20) / 8));
    score -= loadPenalty;
    reasons.push(`high dispatch share (${h.dispatches})`);
  }
  if (fleetModel ? row.id === fleetModel : row.current) {
    score += 20;
    reasons.push(fleetModel ? 'project lane model' : 'configured model');
  }
  if (taskType) {
    const laneTypes = canonicalTypes(fleetLane || agent.lane || '');
    if (laneTypes.includes(taskType)) {
      if (taskType === 'core') { score += 10; reasons.push('lane matches core'); }
      else { score += 25; reasons.push(`specialist lane for ${taskType}`); }
    }
    if (ruleRank >= 0) {
      const rankBonus = Math.max(0, 12 - ruleRank * 3);
      if (rankBonus > 0) { score += rankBonus; reasons.push(`policy #${ruleRank + 1} for ${taskType}`); }
    }
  }
  if (usedHere === false) {
    score += 6;
    reasons.push('unused in project');
  }
  if (activeCount > 0) {
    score -= Math.min(24, activeCount * 12);
    reasons.push(`${activeCount} active in project`);
  }
  if (row.free) { score += 5; reasons.push('free tier'); }
  if (row.context) { score += Math.min(15, row.context / 100000); reasons.push(`${Math.round(row.context / 1000)}k context`); }
  if (agent.flagVerified) score += 5;
  else if (!agent.flag && agent.currentModel) { score += 2; reasons.push('profile-managed model'); }
  else { score -= 10; reasons.push('flag unverified'); }
  if (!agent.dispatchable) { score -= 100; reasons.push('no dispatcher branch'); }
  if (Number.isFinite(row.promptPerM) && row.promptPerM >= 0) { score -= Math.min(10, row.promptPerM * 2); reasons.push(`$${row.promptPerM}/1M in`); }
  const c = agent.capacity;
  if (c) {
    if (c.status === 'busy') { score -= 12 + Math.min(12, c.activeRuns * 3); reasons.push(`${c.activeRuns} active`); }
    else if (c.status === 'idle') { score += 6; reasons.push('idle'); }
    if (c.tokenHeadroom === 'exhausted') { score -= 30; reasons.push('token capacity exhausted'); }
    else if (c.tokenHeadroom === 'low') { score -= 22; reasons.push('token capacity low'); }
    if (c.credits && Number.isFinite(c.credits.remaining)) reasons.push(`credits ${c.credits.remaining}`);
  }
  return { score: Math.round(score * 10) / 10, reasons };
}

export function recommendFromCapabilities(caps, { taskType = '', limit = 5, lanes = null, onlyAssigned = false, excludeAgents = null, activeAgents = null, freshnessDays, now = Date.now() } = {}) {
  const rules = caps.policy?.rules || {};
  const ruleList = taskType && Array.isArray(rules[taskType]) ? rules[taskType] : null;
  const allowed = ruleList ? new Set(ruleList) : null;
  const excluded = Array.isArray(excludeAgents) ? new Set(excludeAgents) : null;
  const laneMap = Array.isArray(lanes) ? new Map(lanes.filter((l) => l && l.agent).map((l) => [l.agent, l])) : null;
  const activeMap = activeAgents instanceof Map ? activeAgents : null;
  const rows = [];
  for (const a of caps.agents || []) {
    if (!a.enabled || !a.ready || !a.dispatchable) continue;
    if (excluded && excluded.has(a.id)) continue;
    const lane = laneMap ? laneMap.get(a.id) : null;
    if (onlyAssigned && laneMap && !lane) continue;
    const laneMatchesTask = taskType ? canonicalTypes((lane && lane.lane) || a.lane || '').includes(taskType) : false;
    if (allowed && !allowed.has(a.id) && !(lane && laneMatchesTask)) continue;
    const ruleRank = ruleList ? ruleList.indexOf(a.id) : -1;
    const activeCount = activeMap ? (activeMap.get(a.id) || 0) : 0;
    for (const m of a.models || []) {
      if (!m.id) continue;
      if (m.available !== true && (m.available !== null ||
        laneModelAvailability({ lane, model: m.id, modelRow: m, freshnessDays, now }).available !== true)) continue;
      const ranked = scoreRow(a, m, {
        taskType, ruleRank,
        fleetLane: lane ? lane.lane : '',
        fleetModel: lane ? lane.model : null,
        usedHere: lane && lane.usedHere != null ? !!lane.usedHere : null,
        activeCount
      });
      rows.push({
        agent: a.id, model: m.id, lane: (lane && lane.lane) || a.lane, taskType: taskType || null,
        laneMatch: laneMatchesTask,
        ...(lane ? { assigned: true, fleetLane: lane.lane || null, fleetModel: lane.model || null, usedHere: !!lane.usedHere } : {}),
        score: ranked.score, reasons: ranked.reasons,
        context: m.context, free: m.free,
        promptPerM: m.promptPerM, completionPerM: m.completionPerM,
        observedModel: a.observedModel || null,
        modelMatches: a.modelMatches ?? null,
        flagVerified: a.flagVerified, dispatchable: a.dispatchable,
        capacity: a.capacity || null
      });
    }
  }
  rows.sort((x, y) => y.score - x.score);
  const max = Math.max(1, Math.min(20, Number(limit) || 5));
  const picked = [];
  const seen = new Set();
  // Keep one best row per agent before filling with more models, so a strong
  // agent cannot crowd every other eligible agent out of the recommendation.
  for (const row of rows) {
    if (seen.has(row.agent)) continue;
    picked.push(row);
    seen.add(row.agent);
    if (picked.length >= max) return picked;
  }
  for (const row of rows) {
    if (picked.includes(row)) continue;
    picked.push(row);
    if (picked.length >= max) break;
  }
  return picked;
}

export function buildCapabilities({
  scan, strategy, health, openrouter, observed = null, policy = loadRoutingPolicy(),
  providerCredits = readProviderCredits(), generatedAt = new Date().toISOString()
}) {
  const index = catalogIndex(openrouter);
  const strat = new Map((strategy?.agents || []).map((a) => [a.id, a]));
  const rules = policy?.rules || {};
  const delegation = delegationPolicy(strategy?.policy || {});
  const capacities = buildCapacity({
    agents: scan?.agents || [], strategy: strategy?.agents || [], health, openrouter,
    projects: scan?.projects || [], providerCredits
  });
  const agents = (scan?.agents || []).map((a) => {
    const s = strat.get(a.id) || {};
    const current = s.model || a.model?.value || null;
    const obs = (observed && observed.byAgent && observed.byAgent[a.id]) || null;
    const boundModels = s.providerModels && typeof s.providerModels === 'object'
      ? Object.values(s.providerModels).filter(Boolean)
      : [];
    const advertisedList = [...new Set([...(a.advertised || a.models || []), ...boundModels])];
    const ids = [...new Set([...(a.models || []), ...boundModels, current].filter(Boolean))];
    const models = ids.map((id) => ({
      id,
      current: id === current,
      ...modelRowFromScan(a, id, advertisedList),
      ...modelMeta(index, id)
    }));
    const managed = !(a.models || []).length && !a.flagVerified;
    if (!models.length) models.push({ id: null, current: true, available: false, verified: false, managed: true, context: null, promptPerM: null, completionPerM: null, free: false });
    return {
      id: a.id,
      lane: a.lane || s.lane || '',
      enabled: s.enabled !== false,
      ready: !!a.ready,
      dispatchable: a.dispatchable !== false,
      flag: a.flag,
      flagVerified: !!a.flagVerified,
      currentModel: current,
      observedModel: (obs && obs.lastModel) || null,
      observedAt: (obs && obs.lastAt) || null,
      observedModels: (obs && obs.models) || {},
      modelMatches: current && obs && obs.lastModel ? current === obs.lastModel : null,
      managed,
      health: {
        score: health?.agents?.[a.id]?.score ?? null,
        dispatches: health?.agents?.[a.id]?.dispatches ?? 0,
        reasons: health?.agents?.[a.id]?.reasons || {}
      },
      tasks: taskList(rules, a.id),
      capacity: capacities[a.id] || null,
      runnable: a.runnable || [],
      models
    };
  });
  const base = {
    schema: 1,
    source: 'agent2mind',
    generatedAt,
    policy: {
      maxAgents: policy?.maxAgents ?? null,
      coordinators: policy?.coordinators || defaultCoordinators(policy),
      rules,
      delegation
    },
    projects: fleetProjects(scan),
    agents
  };
  base.recommendations = Object.fromEntries(
    Object.keys(rules).map((taskType) => [taskType, recommendFromCapabilities(base, { taskType })])
  );
  return base;
}

export function writeCapabilitiesSnapshot(caps, file = P.dataFile('capabilities.json')) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(caps, null, 2) + '\n');
  fs.chmodSync(tmp, 0o644);
  fs.renameSync(tmp, file);
  return file;
}

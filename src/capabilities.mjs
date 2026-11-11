import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';
import { loadRoutingPolicy } from './routing.mjs';
import { buildCapacity } from './capacity.mjs';
import { delegationPolicy } from './delegation.mjs';

const ORID = (id) => String(id || '').replace(/^openrouter\//, '');

function catalogIndex(openrouter) {
  const rows = (openrouter && openrouter.models && openrouter.models.models) || [];
  return new Map(rows.map((m) => [m.id, m]));
}

function modelMeta(index, id) {
  const m = index.get(ORID(id)) || index.get(id);
  return m ? {
    context: m.context ?? null,
    promptPerM: m.promptPerM ?? null,
    completionPerM: m.completionPerM ?? null,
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
        verified: l.verified || null
      }))
  }));
}

function scoreRow(agent, row) {
  const h = agent.health || {};
  let score = Number.isFinite(h.score) ? h.score : 50;
  const reasons = [];
  if (Number.isFinite(h.score)) reasons.push(`health ${h.score}`);
  if (row.free) { score += 5; reasons.push('free tier'); }
  if (row.context) { score += Math.min(15, row.context / 100000); reasons.push(`${Math.round(row.context / 1000)}k context`); }
  if (agent.flagVerified) score += 5; else { score -= 10; reasons.push('flag unverified'); }
  if (!agent.dispatchable) { score -= 100; reasons.push('no dispatcher branch'); }
  if (Number.isFinite(row.promptPerM)) { score -= Math.min(10, row.promptPerM * 2); reasons.push(`$${row.promptPerM}/1M in`); }
  const c = agent.capacity;
  if (c) {
    if (c.status === 'busy') { score -= 12 + Math.min(12, c.activeRuns * 3); reasons.push(`${c.activeRuns} active`); }
    else if (c.status === 'idle') { score += 6; reasons.push('idle'); }
    if (c.tokenHeadroom === 'exhausted') { score -= 30; reasons.push('token capacity exhausted'); }
    else if (c.tokenHeadroom === 'low') { score -= 12; reasons.push('token capacity low'); }
    if (c.credits && Number.isFinite(c.credits.remaining)) reasons.push(`credits ${c.credits.remaining}`);
  }
  return { score: Math.round(score * 10) / 10, reasons };
}

export function recommendFromCapabilities(caps, { taskType = '', limit = 5 } = {}) {
  const rules = caps.policy?.rules || {};
  const allowed = taskType && rules[taskType] ? new Set(rules[taskType]) : null;
  const rows = [];
  for (const a of caps.agents || []) {
    if (!a.enabled || !a.ready || !a.dispatchable) continue;
    if (allowed && !allowed.has(a.id)) continue;
    for (const m of a.models || []) {
      if (!m.id || !m.available) continue;
      const ranked = scoreRow(a, m);
      rows.push({
        agent: a.id, model: m.id, lane: a.lane, taskType: taskType || null,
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

export function buildCapabilities({ scan, strategy, health, openrouter, observed = null, policy = loadRoutingPolicy(), generatedAt = new Date().toISOString() }) {
  const index = catalogIndex(openrouter);
  const strat = new Map((strategy?.agents || []).map((a) => [a.id, a]));
  const rules = policy?.rules || {};
  const delegation = delegationPolicy(strategy?.policy || {});
  const capacities = buildCapacity({
    agents: scan?.agents || [], strategy: strategy?.agents || [], health, openrouter,
    projects: scan?.projects || []
  });
  const agents = (scan?.agents || []).map((a) => {
    const s = strat.get(a.id) || {};
    const current = s.model || a.model?.value || null;
    const obs = (observed && observed.byAgent && observed.byAgent[a.id]) || null;
    const ids = [...new Set([...(a.models || []), current].filter(Boolean))];
    const models = ids.map((id) => {
      const meta = modelMeta(index, id);
      const verified = (a.advertised || a.models || []).includes(id);
      return {
        id,
        current: id === current,
        available: !!a.ready && a.dispatchable !== false && !!a.flag && verified,
        verified,
        reason: verified ? 'advertised by the agent' : 'not advertised by this agent',
        context: meta.context,
        promptPerM: meta.promptPerM,
        completionPerM: meta.completionPerM,
        free: meta.free
      };
    });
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
      models
    };
  });
  const base = {
    schema: 1,
    source: 'agent2mind',
    generatedAt,
    policy: {
      maxAgents: policy?.maxAgents ?? null,
      coordinators: policy?.coordinators || ['claude', 'hermes', 'jev'],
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

export function writeCapabilitiesSnapshot(caps, file = path.join(P.ROOT, 'data', 'capabilities.json')) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(caps, null, 2) + '\n');
  fs.chmodSync(tmp, 0o644);
  fs.renameSync(tmp, file);
  return file;
}

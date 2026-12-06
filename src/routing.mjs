import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';
import { byId } from './agents.mjs';
import { defaultCoordinators } from './orchestrator-owner.mjs';

export function loadRoutingPolicy(file = path.join(P.ROOT, 'data', 'routing-policy.json')) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

// Validate a proposed worker plan against the deterministic routing policy.
// Hermes may recommend within this envelope; it never gets an open-ended roster.
export function validatePlan(plan, scan, strategy, projectName, { taskType = '', policy = loadRoutingPolicy() } = {}) {
  const errors = [];
  const warnings = [];
  if (!policy) return { ok: false, errors: ['routing policy missing'], warnings, autoDispatch: { allowed: false, reason: 'no policy' } };
  const project = scan.projects.find((p) => p.name === projectName);
  if (!project) return { ok: false, errors: ['unknown project'], warnings, autoDispatch: { allowed: false, reason: 'unknown project' } };
  const cfg = (strategy.projects && strategy.projects[projectName]) || {};
  const coordinators = new Set(policy.coordinators || defaultCoordinators(policy));
  const rows = Array.isArray(plan && plan.agents) ? plan.agents : [];
  if (!rows.length) errors.push('plan has no agents');
  if (rows.length > (policy.maxAgents || 3)) errors.push(`plan has ${rows.length} agents; max ${policy.maxAgents || 3}`);
  const allowedForTask = taskType && policy.rules ? policy.rules[taskType] : null;
  if (taskType && !allowedForTask) warnings.push(`no policy rule for task type "${taskType}"`);
  const seen = new Set();
  for (const a of rows) {
    if (!a || typeof a.id !== 'string') { errors.push('agent row without id'); continue; }
    if (seen.has(a.id)) errors.push(`${a.id}: duplicate agent`);
    seen.add(a.id);
    if (coordinators.has(a.id)) errors.push(`${a.id}: coordinator cannot be a worker`);
    const live = scan.agents.find((x) => x.id === a.id);
    if (!live) { errors.push(`${a.id}: not in roster`); continue; }
    if (!live.ready) errors.push(`${a.id}: binary not ready`);
    if (live.dispatchable === false) errors.push(`${a.id}: no dispatcher branch`);
    if (allowedForTask && !allowedForTask.includes(a.id)) errors.push(`${a.id}: not allowed for task type ${taskType}`);
    if (!a.model || !live.models.includes(a.model)) errors.push(`${a.id}: model not available (${a.model || 'none'})`);
    for (const m of a.fallback || []) if (!live.models.includes(m)) errors.push(`${a.id}: fallback not available (${m})`);
    const def = byId(a.id) || {};
    if (a.effort && !def.effort) warnings.push(`${a.id}: effort set but CLI has no effort flag`);
  }
  const auto = policy.autoDispatch || {};
  const allowedRisk = auto.allowedRisk || [];
  const risk = plan && plan.risk ? plan.risk : 'unknown';
  let autoOk = !!(auto.enabled && errors.length === 0 && rows.length <= (auto.maxAgents || 2)
    && (!auto.requireProjectChecked || cfg.apply) && allowedRisk.includes(risk));
  let reason = autoOk ? 'policy allows auto-dispatch' : 'Claude review required';
  if (auto.enabled && !allowedRisk.includes(risk)) reason = `risk "${risk}" is not in auto-dispatch allowlist`;
  if (auto.enabled && auto.requireProjectChecked && !cfg.apply) reason = 'project is not checked';
  return { ok: errors.length === 0, errors, warnings, taskType, risk, autoDispatch: { allowed: autoOk, reason } };
}

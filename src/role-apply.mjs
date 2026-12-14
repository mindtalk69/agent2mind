// The server-side T20 role-apply gate. Keeps transient test evidence in memory
// and maps JEV's response into the pure validation gate.

import { checkDecision } from './jev.mjs';
import { validateRoleApply } from './role-validate.mjs';

export function createRoleTestStore({ now = Date.now, maxAgeMs = 10 * 60 * 1000 } = {}) {
  const entries = new Map();
  return {
    remember(roleId, result) {
      entries.set(roleId, { result, rememberedAt: now() });
      return result;
    },
    recall(roleId) {
      const entry = entries.get(roleId);
      if (!entry || now() - entry.rememberedAt > maxAgeMs) return null;
      return entry.result;
    }
  };
}

function overrideFor(body) {
  const reason = body?.override?.reason;
  return typeof reason === 'string' && reason.trim() ? { by: 'operator', reason } : null;
}

function resultJev(result) {
  const ref = result?.coordination?.event?.id;
  if (result?.ok && result.verdict === 'accept') return { decision: 'accept', p: result.probability, ref };
  if (result?.ok && result.verdict === 'escalate') return { decision: 'escalate', ref };
  return { decision: 'unavailable', ref };
}

export async function gateRoleApply(body = {}, {
  providers = [], stored = {}, agents = [], tests, check = checkDecision, now = Date.now(), validateApply = validateRoleApply
} = {}) {
  const roleId = body?.roleId;
  const saved = (typeof roleId === 'string' && stored[roleId]) || {};
  const cfg = {
    provider: body?.provider,
    model: body?.model,
    reasoningEffort: body?.reasoningEffort !== undefined ? body.reasoningEffort : saved.reasoningEffort,
    fallback: body?.fallback !== undefined ? body.fallback : saved.fallback
  };
  const override = overrideFor(body);
  const test = tests?.recall(roleId) || null;
  let v = validateApply(roleId, cfg, providers, { agents, test, jev: null, override, now });
  let jev = { decision: 'unavailable' };
  if (v.checks.assignment && v.checks.minClass && v.checks.liveTest) {
    try {
      jev = resultJev(await check({
        task: `Apply role ${roleId} -> ${v.provider}/${v.model}`,
        decision: `Apply role ${roleId} to ${v.provider}/${v.model}`,
        candidates: [`${v.provider}/${v.model}`],
        coordination: { project: null, actor: 'dashboard' }
      }));
    } catch {
      jev = { decision: 'error' };
    }
    v = validateApply(roleId, cfg, providers, { agents, test, jev, override, now });
  }
  if (!v.ok) {
    return { ok: false, status: 400, body: { ok: false, blocked: true, error: v.errors.join('; '), errors: v.errors, checks: v.checks }, v, override: null, jev };
  }
  return { ok: true, status: 200, body: null, v, override: v.override, jev };
}

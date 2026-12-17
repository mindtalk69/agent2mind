// Keep live-test evidence in the server process and map JEV's response into the
// pure T20 Apply validation gate.
import fs from 'node:fs';
import path from 'node:path';
import { checkDecision } from './jev.mjs';
import { profileJevOptions } from './assessor.mjs';
import { loadRoles } from './role-config.mjs';
import { validateRoleApply, validateRoleAssignment } from './role-validate.mjs';

export function createRoleTestStore({ now = Date.now, maxAgeMs = 10 * 60 * 1000 } = {}) {
  const entries = new Map();
  return {
    remember(roleId, result) {
      entries.set(roleId, { result, rememberedAt: now() });
    },
    recall(roleId) {
      const entry = entries.get(roleId);
      if (!entry || now() - entry.rememberedAt > maxAgeMs) return null;
      return entry.result;
    }
  };
}

export function createRoleApplyQueue() {
  const tails = new Map();
  return {
    async run(roleId, fn) {
      const previous = tails.get(roleId);
      let release;
      const tail = new Promise((resolve) => { release = resolve; });
      tails.set(roleId, tail);
      try {
        await previous;
        return await fn();
      } finally {
        if (tails.get(roleId) === tail) tails.delete(roleId);
        release();
      }
    }
  };
}

function resultJev(result) {
  const ref = result?.coordination?.event?.id ?? result?.coordination?.resultEventId;
  if (result?.ok && ['accept', 'escalate'].includes(result.verdict)) {
    return { decision: result.verdict, p: result.probability, ref };
  }
  return { decision: 'unavailable', ref };
}

export async function gateRoleApply(body, {
  providers, stored = {}, agents, tests, check = (input) => checkDecision(input, profileJevOptions(loadRoles())),
  now = Date.now(), validateApply = validateRoleApply
}) {
  const { roleId, provider, model } = body ?? {};
  const saved = typeof roleId === 'string' ? stored[roleId] : null;
  const cfg = {
    provider, model,
    reasoningEffort: body?.reasoningEffort !== undefined ? body.reasoningEffort : saved?.reasoningEffort,
    fallback: body?.fallback !== undefined ? body.fallback : saved?.fallback
  };
  const reason = body?.override?.reason;
  const override = typeof reason === 'string' && reason.trim() ? { by: 'operator', reason } : null;
  const evidence = { agents, saved, test: tests.recall(roleId), override, now };
  let v = validateApply(roleId, cfg, providers, evidence);
  let jev = null;
  if (v.checks.assignment && v.checks.minClass && v.checks.liveTest) {
    // The pure gate returns checks. The assignment validator owns normalized write values.
    const assignment = validateRoleAssignment(roleId, cfg, providers, { agents, saved });
    const candidate = `${assignment.provider}/${assignment.model}`;
    try {
      jev = resultJev(await check({
        task: `Apply role ${roleId} -> ${candidate}`,
        decision: `Apply role ${roleId} to ${candidate}`,
        candidates: [candidate],
        coordination: { project: null, actor: 'dashboard' }
      }));
    } catch {
      jev = { decision: 'error' };
    }
    v = { ...assignment, ...validateApply(roleId, cfg, providers, { ...evidence, jev }) };
  }
  if (!v.ok) {
    const { errors, checks } = v;
    return { ok: false, status: 400, body: { ok: false, blocked: true, error: errors.join('; '), errors, checks },
      v, override: null, jev };
  }
  return { ok: true, status: 200, body: null, v, override: v.override, jev, warnings: v.warnings, stale: v.stale };
}

export function roleApplyResponse({ v, override, jev, warnings, stale }, before, stateDir) {
  const { roleId, provider, model, checks } = v;
  const response = { ok: true, roleId, provider, model, before, checks };
  if (warnings?.length) response.warnings = warnings;
  if (stale?.length) response.stale = stale;
  if (!override) return response;

  response.override = override;
  const { at, by, reason } = override;
  const record = { at, roleId, provider, model, before, by, reason,
    jev: { decision: jev.decision, ref: jev.ref ?? null, p: jev.p ?? null } };
  try {
    fs.mkdirSync(stateDir, { recursive: true });
    const file = path.join(stateDir, 'role-apply-overrides.jsonl');
    const fd = fs.openSync(file, 'a', 0o600);
    try {
      fs.fchmodSync(fd, 0o600);
      fs.writeFileSync(fd, JSON.stringify(record) + '\n');
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    response.warnings = [...(warnings ?? []), 'override not recorded'];
  }
  return response;
}

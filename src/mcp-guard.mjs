// Boundary checks for task packages that arrive over MCP (security review S-B3,
// tasks/reviews/security-review-2026-11-27.md). Any local MCP client can call assessment_submit,
// so a package is not trusted because it says `authorization.by: "orchestrator"`.
//
// What this enforces:
//   - projectRoot is a real project under AGENT2MIND_PROJECT_ROOTS that has docs/agents/fleet.json;
//   - a brief path resolves inside that project (no reading or dispatching a file elsewhere);
//   - `authorization.dispatch: true` needs a planId, so the plan dispatch gate (an authorized plan
//     revision that contains the task) decides whether it may run.
//
// What it cannot enforce: every agent on this machine runs as the same Linux user, so a process
// that can call this tool can also run the dispatcher directly. Real isolation needs workers under
// a separate account or sandbox (see the PRD).
import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';

const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const inside = (dir, file) => {
  const rel = path.relative(dir, file);
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};

export function checkMcpSubmission(task = {}, { roots = P.PROJECT_ROOTS } = {}) {
  const errors = [];
  const t = task && typeof task === 'object' ? task : {};
  const rootReal = typeof t.projectRoot === 'string' && path.isAbsolute(t.projectRoot) ? real(t.projectRoot) : null;
  if (!rootReal) {
    errors.push('projectRoot must be an existing absolute path');
  } else {
    const parents = (roots || []).map(real).filter(Boolean);
    if (!parents.some((r) => path.dirname(rootReal) === r)) errors.push(`projectRoot ${t.projectRoot} is not a project under AGENT2MIND_PROJECT_ROOTS`);
    else if (!fs.existsSync(path.join(rootReal, 'docs', 'agents', 'fleet.json'))) errors.push(`projectRoot ${t.projectRoot} has no docs/agents/fleet.json`);
  }
  if (t.brief != null && t.brief !== '') {
    const briefReal = rootReal ? real(path.resolve(rootReal, String(t.brief))) : null;
    if (!briefReal || !rootReal || !inside(rootReal, briefReal)) errors.push('brief must be an existing file inside projectRoot');
  }
  const auth = t.authorization && typeof t.authorization === 'object' ? t.authorization : {};
  if (auth.dispatch === true && !(typeof t.planId === 'string' && t.planId.trim())) {
    errors.push('authorization.dispatch over MCP requires a planId (an authorized plan revision); submit without dispatch, or through the plan');
  }
  return { ok: errors.length === 0, errors };
}

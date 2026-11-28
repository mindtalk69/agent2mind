// Path checks for task packages that arrive over an untrusted channel (security review S-B3,
// tasks/reviews/security-review-2026-11-27.md; round 2 after tasks/reviews/T17b-review-2026-11-28.md).
// Untrusted channels are MCP `assessment_submit` and coordination `objective.submitted` events:
// any local process can produce both. `api.submit` (src/assessment.mjs) calls this for them, so every
// route into the assessor is covered, and the canonical paths it returns are what gets dispatched.
//
//   - projectRoot is a real project directly under AGENT2MIND_PROJECT_ROOTS with a regular
//     docs/agents/fleet.json;
//   - a brief is a regular file inside that project.
//
// Not enforced, and not enforceable here: who the caller is. Every agent on this machine runs as the
// same Linux user, so `authorization.by` cannot be authenticated, and a process that can submit can
// also run the dispatcher itself. Real isolation needs workers under a separate account or sandbox
// (PRD). This check narrows what a poisoned package can point the dispatcher at; it does not isolate.
import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';

export const UNTRUSTED_CHANNELS = Object.freeze(['mcp', 'coordination', 'legacy']);
// Allowlist, fail closed (T17b round-2 B1, round-3 S1): only an explicit 'local' channel (operator
// CLI, in-process callers) skips the path check; a missing, legacy or unknown channel is checked.
export const TRUSTED_CHANNELS = Object.freeze(['local']);
export function isUntrusted(channel) { return !TRUSTED_CHANNELS.includes(channel); }

// `base` and `timeout` become agent-project argv (T17b round-2 review N2: '--attack-ref' reached
// argv as a base). A base is a plain git ref or sha; a timeout is a duration like 45m.
const REF_RE = /^[A-Za-z0-9][A-Za-z0-9._/@-]{0,199}$/;
const DURATION_RE = /^[1-9][0-9]{0,4}[smh]$/;
export function dispatchArgErrors({ base = null, timeout = null } = {}) {
  const errors = [];
  if (base != null && base !== '' && (!REF_RE.test(String(base)) || String(base).includes('..'))) errors.push(`base "${base}" is not a plain git ref`);
  if (timeout != null && timeout !== '' && !DURATION_RE.test(String(timeout))) errors.push(`timeout "${timeout}" is not a duration like 45m`);
  return errors;
}
const real = (p) => { try { return fs.realpathSync(p); } catch { return null; } };
const isFile = (p) => { try { return fs.statSync(p).isFile(); } catch { return false; } };
// Inside by path segments, so a legitimate name like "..notes.md" is not mistaken for "..".
const inside = (dir, file) => {
  const rel = path.relative(dir, file);
  if (!rel || path.isAbsolute(rel)) return false;
  return rel.split(path.sep)[0] !== '..';
};

export function checkTaskPaths(task = {}, { roots = P.PROJECT_ROOTS } = {}) {
  const errors = [];
  const t = task && typeof task === 'object' ? task : {};
  const projectRoot = typeof t.projectRoot === 'string' && path.isAbsolute(t.projectRoot) ? real(t.projectRoot) : null;
  if (!projectRoot) {
    errors.push('projectRoot must be an existing absolute path');
  } else {
    const parents = (roots || []).map(real).filter(Boolean);
    if (!parents.some((r) => path.dirname(projectRoot) === r)) errors.push(`projectRoot ${t.projectRoot} is not a project directly under AGENT2MIND_PROJECT_ROOTS`);
    else if (!isFile(path.join(projectRoot, 'docs', 'agents', 'fleet.json'))) errors.push(`projectRoot ${t.projectRoot} has no regular docs/agents/fleet.json`);
  }
  let brief = null;
  if (t.brief != null && t.brief !== '') {
    brief = projectRoot ? real(path.resolve(projectRoot, String(t.brief))) : null;
    if (!brief || !projectRoot || !inside(projectRoot, brief) || !isFile(brief)) { errors.push('brief must be a regular file inside projectRoot'); brief = null; }
  }
  return { ok: errors.length === 0, errors, projectRoot, brief };
}

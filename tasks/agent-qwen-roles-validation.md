# Task R2: /api/roles — real validation, models in the payload, apply readback

Type: api
Plan: roles-provider-selection / revision 1; task R2.
Base: current main HEAD (record your exact base before editing).

## Goal
The Settings roles tab must let each role pick a registered provider and one of that provider's REGISTERED models, with the server as the source of truth.

1. GET /api/roles (src/server.mjs ~line 594): the providers rows you return must include each registered provider's `models` array exactly as the provider registry holds it (src/provider-registry.mjs providerState rows already carry models — pass them through; never synthesize or filter silently).
2. POST /api/roles/apply (~line 610): today it forwards roleId/provider/model straight to RA.applyRole. Validate first, using/extending src/role-validate.mjs:
   - roleId must be one of RC.ROLES ('orchestrator','hermes','jev-decision','ms-decision','reviewer');
   - provider must be a registered provider id (loaded from the same provider state the GET returns);
   - model must be a non-empty string; when the provider's registry row has a non-empty models array, model must be in it (400 with a specific error otherwise);
   - on success return readback {ok:true, roleId, provider, model, before} where before is the previously applied/recorded value (RA.applyRole already reports `before` for file-backed roles — keep that and shape the JSON consistently for runtime roles).
3. POST /api/roles/save must keep going through RC.saveRoles (normalization and 600 backups stay); restore/backups routes unchanged.

Files:
- src/server.mjs
- src/role-validate.mjs
- test/roles-routes.test.mjs (new; follow the route-test pattern in test/architecture-view.test.mjs — spawn the server on an ephemeral port with a temp AGENT2MIND_* env, never write the real home)
- README.md, GUIDE.md, docs/HANDOFF.md (concise, honest)

## Rules
- Read src/server.mjs role routes, src/role-config.mjs, src/role-apply.mjs, src/role-validate.mjs and the existing role tests before editing. Zero runtime dependencies, ESM, node:test.
- No new auth model: keep the existing 401 behavior exactly.
- Do not touch public/roles.js (parallel UI task R1 owns it) or src/role-{apply,runtime,config}.mjs except reading them; if you need a helper in role-validate.mjs, add it there.
- Never fabricate model ids or validation results; fail closed with specific errors.
- Preserve unrelated coordinator changes; you work in an isolated worktree.

## Acceptance
- Unknown role, unregistered provider, empty model and (listed-provider case) unlisted model each get 400 with distinct, specific error messages; listed model passes; free-model providers (no models array) accept a well-formed model string.
- GET /api/roles exposes models arrays matching the registry.
- Readback shape documented and returned.
- Tests cover 401 (existing), the four 400s, one success with readback, and payload models presence — no real network, no real home writes.

## How to verify
```bash
PATH=/usr/bin:/bin node --test test/roles-routes.test.mjs test/role-config.test.mjs test/role-apply.test.mjs test/role-validate.test.mjs test/role-runtime.test.mjs
git diff --check
PATH=/usr/bin:/bin npm test
```
Record actual counts. Known pre-existing: test/architecture-view.test.mjs:432 can hit a 60s timeout under load — reproduces at the base commit; do not delete, skip or weaken it; report if it reproduces.

## Delivery
Work only in your assigned worktree. No push, no merge, no service restart, no live role changes or real config writes outside your temp fixtures. Report changed files, test outputs, diff reference and questions. No autonomous retry (budget 0); return blockers to the lead.
Placement: this machine (local), this project's current execution host.

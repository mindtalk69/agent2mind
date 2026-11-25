# Task R3: Independent review — roles-provider-selection R1 + R2

Type: review
Plan: roles-provider-selection / revision 3; task R3. Revision 3 reassigns this task to agy: the earlier muse dispatch was stopped before it produced anything, because muse implemented R1 and cannot review it independently.
Base: b1a1b26.

## Goal
Independently review two completed branches. You are NOT one of the implementers (they were muse and qwen). Do not edit any implementation file. Produce `tasks/roles-provider-selection.review.md` with exact locations.

Branches to review (worktrees exist under /home/orca/projects/.worktrees/agent2mind/):
1. `agent/muse/roles-provider-selection-r1` (commit fc46de6) — public/roles.js + test/roles-ui.test.mjs: fixed dead Save/Restore buttons (variable shadowing), Model field now a select scoped to the selected provider's registry models with free-text fallback and re-scoping on provider change. Objective: tasks/agent-agy-roles-model-select.md.
2. `agent/qwen/roles-provider-selection-r2` (commit 86cc021) — src/server.mjs + src/role-validate.mjs + test/roles-routes.test.mjs + docs: GET /api/roles passes registry models through; POST /api/roles/apply validates (unknown role / unregistered provider / empty model / unlisted model on listing providers → 400 with distinct errors) and returns readback {roleId, provider, model, before}; runtime roles (jev-decision/ms-decision/reviewer) now persist {provider, model} into roles.json via saveRoles on apply. Objective: tasks/agent-qwen-roles-validation.md.

Recorded worker verification (spot-check it, do not just trust it):
- R2: scoped role suites 22/22; full suite 953/954 with the known test/architecture-view.test.mjs:432 timeout cancelled (reproduces at base).
- R1: scoped suites 18/18; full suite 949/950 (same known timeout). R1 hit the 20m timeout AFTER committing; the lead verified the diff and tests.

## Review checklist
- Correctness of the validation matrix (role ids, registered providers, model membership when the provider lists models, free string when it does not) — fail-closed, specific errors, no invented ids.
- No secrets in payloads or logs; apply readback leaks nothing.
- UI contract: cfg() unchanged, data-f attributes preserved, no XSS via unescaped model/provider ids in roles.js (check the new esc() usage covers all interpolations).
- Server contract: 401s unchanged, save/restore/backups untouched, runtime-role apply writes only through saveRoles (600 backups) — flag anything writing outside the roles store.
- Scope: no unrelated edits; docs honest.
- Run the scoped suites yourself in each worktree and record actual output.

## Verdict
End the review file with one of: `ACCEPT` (0 blocking), `ACCEPT WITH NONBLOCKING` (list), or `REJECT` (blocking findings with exact locations and suggested fixes).

## Delivery
Write ONLY tasks/roles-provider-selection.review.md (in the coordinator repo root via your report; do not commit to either branch). No push, no merge, no dispatch, no implementation edits. No autonomous retry (budget 0); return blockers to the lead.
Placement: this machine (local), this project's current execution host.

# Fix: T20b overwrote the existing `src/role-apply.mjs`; restore it and move the gate to `src/role-gate.mjs`

Type: core · Impact: high · Base: `agent/goose/t20b-role-apply-wiring-r2` · Spec: `tasks/t20b-role-apply-wiring.md` (corrected; read it fully)

Files: src/role-gate.mjs, src/role-apply.mjs, src/server.mjs, test/role-gate.test.mjs, test/roles-routes.test.mjs, tasks/reports/t20b.md

## What is wrong (the original brief was at fault, the result is still broken)
The original brief told you to create `src/role-apply.mjs`. That file **already exists** on main (297 lines: `readClaudeModel`, `writeClaudeModel`,
`writeClaudeRole`, `applyProjectOwner`, `readRole`, `applyRole`, `writeHermesModel`, ...) and `src/server.mjs` imports it as `RA`. Your commit replaced it with a
66-line module, so `RA.applyRole`/`RA.readRole` no longer exist: `node --test test/roles-routes.test.mjs` is **0 pass / 22 fail** on your branch.
The commit also has no tests and no `tasks/reports/t20b.md`.

## Change
1. `git checkout main -- src/role-apply.mjs` so it is **byte-identical to main** again (`git diff main -- src/role-apply.mjs` must be empty).
2. Put your gate code in a **new** file `src/role-gate.mjs` (`createRoleTestStore`, `gateRoleApply`, as in the spec). Import it in `src/server.mjs` next to the existing `RA` import; keep every other `RA.*` call as on main.
3. Everything else in the spec stands: `at` stamped by `/api/roles/test`, server-side test store only, JEV only after checks 1-3 pass, override `by` set server-side, 0600 append-only override record, no bypass flags, route tests keep their blocked-path assertions.
4. Write the tests the spec lists in `test/role-gate.test.mjs` (in-process, injected `check`/`tests`) and the added route assertions in `test/roles-routes.test.mjs`; success-path route assertions that cannot pass offline move there and are listed in the report.
5. Write `tasks/reports/t20b.md`.

## Acceptance
- `git diff main -- src/role-apply.mjs` is empty; `git diff main --stat` lists only the Files above.
- `node --test test/roles-routes.test.mjs test/role-gate.test.mjs test/role-apply-gate.test.mjs` passes; `bash -lc 'npm test'` has 0 failures; no skips; no existing assertion weakened or deleted except the moved ones the report lists.

## How to verify
```
node --check src/role-gate.mjs && node --check src/server.mjs
git diff main --quiet -- src/role-apply.mjs && echo role-apply-unchanged
node --test test/role-gate.test.mjs test/role-apply-gate.test.mjs test/roles-routes.test.mjs
bash -lc 'npm test'
```

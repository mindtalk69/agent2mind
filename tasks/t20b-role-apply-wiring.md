# Task: wire the role-apply gate into /api/roles/test and /api/roles/apply (PRD T20, server part)

Type: core · Impact: high (it guards writes to agent configs such as `~/.claude/settings.json`) · PRD: docs/prd/2026-11-27-autonomous-loop.md T20
Depends on: `validateRoleApply` in `src/role-validate.mjs` (T20a, merged, pure, unwired; read its header and `test/role-apply-gate.test.mjs`).
Independent review is **required** before merge (T20a had none because nothing called it).

## Context
Incident 2026-11-27: the Settings tab wrote `gpt-6.1-sol` into the orchestrator's `~/.claude/settings.json`. Today `/api/roles/apply`
(`src/server.mjs` ~1075) runs only `RV.validateRoleAssignment` before `RA.applyRole`. T20a built the full gate (assignment, minimum class,
live test, JEV, recorded override) as a pure function; this task calls it. The Settings caveat card and override UI are T20c: do not touch `public/`.

## Change
1. **New module `src/role-gate.mjs`** (NOT `src/role-apply.mjs`: that file already exists and holds `applyRole`, `readRole`, `writeClaudeModel` and more, which the server imports as `RA`; never edit or replace it) (keeps the route thin and lets tests inject dependencies):
   ```js
   export function createRoleTestStore({ now = Date.now, maxAgeMs = 10 * 60 * 1000 } = {})  // remember(roleId, result) / recall(roleId)
   export async function gateRoleApply(body, { providers, stored, agents, tests, check, now = Date.now(), validateApply = validateRoleApply })
     // -> { ok, status, body, v, override }
   ```
   - `remember` stores the last `/api/roles/test` result per `roleId` in memory only (never persisted, never read from a request body: the apply
     request must not be able to supply its own test result). `recall` returns it or `null`.
   - `gateRoleApply` builds the same config object the route builds today (provider, model, reasoningEffort/fallback from the request, else the saved role),
     calls `validateRoleApply(roleId, cfg, providers, { agents, test: tests.recall(roleId), jev, override, now })`.
   - **JEV** is called only when checks 1-3 already pass (otherwise the change is blocked anyway): `check` is the `checkDecision` from `src/jev.mjs` (default), called with
     `{ task: 'Apply role <roleId> -> <provider>/<model>', decision: '...', candidates: ['<provider>/<model>'], coordination: { project: null, actor: 'dashboard' } }`.
     Map its result to T20a's input: `{ decision: 'accept', p: result.probability, ref }` when `result.ok && result.verdict === 'accept'`; `'escalate'` when `result.ok && result.verdict === 'escalate'`;
     `'error'` when it throws; otherwise `'unavailable'` (for example `no_api_key`). `ref` = `result.coordination?.event?.id` when present. Never put a key or the raw result in the response.
   - **Override**: the request may carry `override: { reason }` (non-empty string). The server supplies `by: 'operator'`; a `by` in the body is ignored. An override covers only the JEV check (T20a already enforces that).
   - Responses: blocked -> `status: 400`, `body: { ok: false, blocked: true, error: errors.join('; '), errors, checks }` (the existing keys stay, `checks` is new).
     allowed -> `ok: true` and the caller continues to the existing write code; the final 200 body keeps its current fields and adds `checks` and, when used, `override`.
2. **`src/server.mjs`**:
   - `/api/roles/test`: after `testRoleConnection`, stamp `at: new Date().toISOString()` on the result (T20a requires `test.at`; `testRoleConnection` does not set it), `tests.remember(b.roleId, stamped)`, and return the stamped result.
   - `/api/roles/apply`: replace the `validateRoleAssignment` call with `gateRoleApply`; on `!ok` return its status/body; everything after that (read before, `RA.applyRole`, runtime-role recording, 500 on write failure) is unchanged.
   - One `createRoleTestStore()` per server process.
3. **Override record**: when an override is used, append one JSON line to `role-apply-overrides.jsonl` in the state directory the server already uses for provider
   metadata (find how `/api/providers` resolves it; mode 0600, create on first write, append-only): `{ at, roleId, provider, model, before, by, reason, jev: { decision, ref, p } }`.
   Never log keys. A write failure must not turn an allowed apply into a failure, but must add a `warnings: ['override not recorded']` field to the response.

Files: src/role-gate.mjs, src/server.mjs, test/role-gate.test.mjs, test/roles-routes.test.mjs, tasks/reports/t20b.md

## Tests
`test/role-gate.test.mjs` (new, in-process, fixtures and injected `check`/`tests`, no network, no real config):
- no stored live test -> 400, `blocked`, error names the live test; JEV is **not** called (assert the injected `check` was never invoked).
- stale test (older than 10 min), test for another model, test with `ok:false` -> blocked.
- all four checks pass (injected `check` accept) -> ok, `checks` all true.
- JEV `escalate`, `unavailable` (no key), throw -> blocked; the same with `override: { reason: 'x' }` -> ok and `override.by === 'operator'`; `override.by` in the body is ignored; an empty reason does not count.
- an override never lets a failing live test or a non-top-tier orchestrator model through (JEV not called, blocked).
- `remember`/`recall` keep one entry per role; a body field named `test` or `liveTest` is ignored.
- the override record file is written 0600 with the fields above and contains no key material; a write failure adds the `warnings` field and still allows the apply.

`test/roles-routes.test.mjs` (existing): every blocked-path assertion stays. Success-path assertions that can no longer reach a successful live test offline
(the orchestrator/`anthropic` ones) move to `test/role-gate.test.mjs` with injected deps and **say in the report which moved**; the native reviewer role can still pass offline.
Add route assertions: `/api/roles/test` response carries `at`; apply without a prior test returns 400 `blocked`.

**No env var, flag or test-only hook may bypass any check in production code.** No new runtime dependency. No edits to `src/role-validate.mjs` (T20a), `public/`, or `docs/`.

## How to verify
```
node --check src/role-gate.mjs && node --check src/server.mjs
node --test test/role-gate.test.mjs test/role-apply-gate.test.mjs test/roles-routes.test.mjs
bash -lc 'npm test'
```
Report: `tasks/reports/t20b.md` with the files, what moved out of the route tests, and anything you could not exercise.

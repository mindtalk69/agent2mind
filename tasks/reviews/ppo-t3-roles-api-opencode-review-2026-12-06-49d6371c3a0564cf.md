# Independent review — ppo-t3-roles-api (PPO T3: validated roles save, orchestrator profile endpoints, project owner selection)

- Reviewer: opencode/opencode-go/glm-5.3-flash
- Base: f06e19a617aa21f12e22c83c2032c7cd99c97263
- Head: e646adcbb21643de966b07c5ed2f36e6e2d48853
- Scope: `git diff f06e19a617aa21f12e22c83c2032c7cd99c97263 e646adcbb21643de966b07c5ed2f36e6e2d48853` — exactly two files (`src/server.mjs`, `test/roles-routes.test.mjs`), confirmed via `git diff --name-only`.

## What the diff does

1. **`POST /api/roles/save` (data-loss fix):** reads stored roles, and when either the body or the stored file carries `orchestratorProfiles` / `defaultOrchestratorProfile`, takes a cached scan and re-reads roles *after* the scan so a concurrent profile edit survives a legacy save; merges `{ ...current, roles: b.roles }` plus explicit profile keys; validates profiles (`validateOrchestratorProfiles` against the provider registry and scan agents, with Claude injected from `scan.coordinators` since it is not a roster agent); rejects invalid payloads with 400 before any write.
2. **`GET/POST /api/roles/orchestrator-profiles`:** list profiles (with the implicit `default` synthesized by `orchestratorProfiles()`), create/update with server-side validation (name regex, runtime/provider fit, orchestrator minimum class, registry model listing, ready agent, effort, fallback), delete with 409 protection when the profile is the configured default or selected by any project.
3. **`POST /api/projects/<name>/orchestrator`:** sets or clears `strategy.projects[name].policy.orchestrator`; validates via `RV.validateProjectOrchestrator` (profile exists, owner-lane conflict honored with `policy.allowOwnerLane` from the project's fleet.json), fails 404 on unknown project, 400 on bad profile shape or a fleet.json without a lanes array, invalidates the state cache, returns `applyRequired: true`.
4. **Tests:** 7 new tests covering the legacy-save regression (profiles and default survive), invalid explicit profiles rejected without write, create/list/delete with backups, deletion protection for implicit and configured defaults, project owner selection writing only strategy.json (fleet.json untouched), 404/400 paths, and the `allowOwnerLane` policy.

## Findings

### N1 — Missing `roles` in a save body still wipes all role configurations (note)

`src/server.mjs:819` — `merged = { ...current, roles: b.roles }`: when the body has no `roles` key, `normalizeRole(id, undefined)` empties every role's provider/model while profiles are preserved. This is pre-existing behavior carried over verbatim from the old `RC.saveRoles({ roles: b.roles })` (the diff's data-loss fix targeted profiles only), so it is not a regression of this change, but it is the same class of loss the fix addresses.

### N2 — Legacy saves now fail closed when a scan is unavailable or stored profiles became stale (note)

`src/server.mjs:814-826` — once profiles exist on disk, a legacy save performs a scan and validates the *stored* profiles too. If the scan fails (500 via the handler catch) or a stored profile is now invalid (agent uninstalled, provider removed since creation), previously always-succeeding legacy saves are rejected. This is a deliberate fail-closed gate ("fails closed" is the repo's stated style) and protects data integrity, but it is a behavior change for legacy callers worth knowing.

### N3 — An explicit profile named `default` can shadow the implicit default (note)

`src/server.mjs:859` — `POST /api/roles/orchestrator-profiles` accepts `name: 'default'` with a profile object; the spread order in `orchestratorProfiles()` (`src/orchestrator-owner.mjs:9`) makes it override the implicit entry, and deletion stays blocked by the `DEFAULT_PROFILE` check. Recovery is overwrite-only. Harmless but slightly surprising.

### N4 — Read-modify-write without locking (note)

`src/server.mjs:886-892` — project owner selection validates against `RC.loadRoles()` read once and rewrites the whole strategy file; concurrent strategy saves can lose updates (last write wins), and a profile could be deleted between validation and save. Consistent with every other strategy-writing route in this single-user dashboard; no new exposure introduced.

### N5 — `roles/save` response omits the implicit `default` profile the profiles GET includes (note)

`src/server.mjs:829` vs `src/server.mjs:835` — the save response returns raw stored `orchestratorProfiles`, while `GET /api/roles/orchestrator-profiles` synthesizes the implicit `default` entry. A small shape inconsistency for consumers; the GET is the canonical listing.

## Checks performed

- `node --test test/roles-routes.test.mjs test/server-origin-guard.test.mjs` → 30 pass, 0 fail.
- `npm test` → 2277 pass, 0 fail (includes the new regression and route tests).
- Full diff read; `git diff --name-only` confirms only `src/server.mjs` and `test/roles-routes.test.mjs` changed (matches the allowed files).
- Traced the data-loss fix: `RC.loadRoles()` → `normalizeRoles` round-trips `orchestratorProfiles`/`defaultOrchestratorProfile`; the post-scan re-read preserves concurrent edits; `Object.hasOwn` guards prevent `undefined` profile keys from erasing stored values; `orchestratorProfiles: null` is caught by the plain-object validation before any write (test covers).
- Traced `RC.saveRoles` write path (atomic tmp+rename, 600-mode backup via `backupFile`) — 409/400 paths write nothing (asserted by tests comparing file bytes).
- Verified route placement/ordering: the new `/api/projects/…/orchestrator` POST pattern matches the existing `/context`, `/architect`, `/deploy` conventions and does not collide with `/api/projects/agents`, `/api/projects/audit`, `/api/projects/icon` (different suffixes/methods).
- Verified the handler-wide token gate (`authorized()` 401) and `crossSite()` same-origin 403 apply to all new POST routes; `server-origin-guard` tests pass.
- Verified `scan.projects[].fleet`/`hasFleet` are real scan facts (`src/scan.mjs:474-475`), that a fleet.json with a lanes array but no lanes is a 400, and that `{ ...fleet?.policy }` preserves `allowOwnerLane` for the owner-lane check.
- Verified `meetsOrchestratorClass` / `ORCHESTRATOR_RUNTIMES` gating matches the test profiles (claude+opus, codex+gpt-*-sol) and that the Claude coordinator row injected by `validateProfiles` (`ready: claude.found`) makes profile validation fail closed when the CLI is missing.
- Verified `S.saveStrategy` throws carry `status: 400` and the handler's catch converts them (no unhandled crash); cache invalidation `cache = { at: 0, value: null }` matches sibling routes.
- Reviewed the diff against `.agents/skills/karpathy-guidelines/SKILL.md`: surgical, no speculative surface, tests define verifiable acceptance (legacy-save regression present).

## Unverified areas

- Dashboard (`public/`) integration: whether the UI consumes the new endpoints and response shapes correctly (the UI is outside the diff's file scope).
- Behavior under genuine concurrent writes (analyzed as read-modify-write; no runtime race test).
- Live scans of a real agent home: tests stub `claude`/`codex` binaries, so real CLI model listing (`native` provider model checks against scanned `models` arrays) is exercised only via the stub path.

## Verdict

Accept — no blocking findings; five notes, all either pre-existing behavior carried over deliberately or minor consistency observations.

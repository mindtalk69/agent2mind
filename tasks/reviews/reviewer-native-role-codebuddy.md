# Independent review — N1 reviewer-native-role (N2)

- Reviewer: codebuddy/hy3
- Base: `19b9008` → Head: `776227d` (N1 commit `4cf5b6e`, merged as `776227d`)
- Brief: `tasks/agent-qwen-reviewer-native-role.md`; plan: `tasks/reviewer-native-role.plan.json` r1
- Impact: moderate (the Apply gate) — read-only review; only the two report files were written

## Verdict

**accept.** No blocking finding. The Apply gate fails closed for every file-writing role on both primary and fallback, the native test path does no discovery and reads no key, and the native reviewer resolves through the cached scan and remains consistent with `review-gate.mjs` lane selection. One non-blocking note below.

## Findings

### N1 — Test path validates only the primary native route, not the reviewer fallback (note)

- File: `src/role-validate.mjs:159` (native branch at `:161-166`); contrast `src/role-validate.mjs:113-125`.
- Concrete scenario: reviewer config `{provider:'native', model:'hy3', fallback:[{provider:'native', model:'ghost'}]}` with `agents=[{id:'codebuddy', ready:true, model:{value:'hy3'}}]`. `testRoleConnection('reviewer', cfg, [], {agents})` returns `{ok:true, native:true, agent:'codebuddy', ...}` (verified by inline probe) so `/api/roles/test` renders a green `native · codebuddy ready`, while `POST /api/roles/apply` with the same config returns 400 `fallback native:ghost: no ready agent runs "ghost" on its own login` (verified by inline probe).
- Root cause: `testRoleConnection` validates only through `validateRoleConfig` (`role-validate.mjs:159`), which never inspects `cfg.fallback`; the native branch then returns before any fallback check. Apply uses `validateRoleAssignment` → `validateEffortAndFallback`, which does check it.
- Severity rationale: non-blocking — the Apply gate is the enforcement point and this mirrors pre-existing test-vs-apply behaviour for registry providers (Test tests the primary connection only). Surfacing a native-fallback warning on Test would be a sensible follow-up, but N1's brief did not ask for it.

## Checks performed

1. `git diff 19b9008 776227d` — reviewed all changed hunks in `src/role-validate.mjs`, `src/server.mjs`, `public/roles.js`, `test/role-validate.test.mjs`, `test/roles-routes.test.mjs`, `test/roles-ui.test.mjs`. The only other touched file is `tasks/ROUTING-LOG.md`, added by the dispatch commit `6a40cbc`, not by qwen's implementation.
2. `npm test` — **1553 pass / 0 fail** (0 cancelled, 0 skipped). HEAD is `6570203`; the only delta from `776227d` is the N2 brief and a routing-log line, no source changes.
3. **Native cannot reach a file-writing role (primary or fallback).** `server.mjs:797-802` applies through `validateRoleAssignment`; its native branch (`role-validate.mjs:63-65`) rejects any non-reviewer primary, and `validateEffortAndFallback` rejects any non-reviewer fallback (`:115-118`). Inline probes: orchestrator primary native → `provider "native" is only for the reviewer role…`; hermes fallback `{provider:'native'}` → `fallback native:hy3: provider "native" is only for the reviewer role…`; orchestrator with primary native plus a legacy string fallback → both errors. `applyRole` (`role-apply.mjs:159-163`) writes files only for orchestrator/hermes, and those roles are gated before it is called. The reviewer has no file target and is recorded in `roles.json`, unchanged from before.
4. **Native test path never probes discovery or a key.** `testRoleConnection` returns at `role-validate.mjs:161-166` before `keyImpl`/`discoverImpl` are reached (`keyImpl` first used at `:168`). Unit test asserts `net=0`, `keys=0`, and no WorkBuddy key access; result shape matches the spec exactly (`native:true, agent:'codebuddy', modelFound:true, latencyMs:null, count:null, models:[], error:null`).
5. **Unready / wrong-model agents refused.** `nativeAgentFor` (`role-validate.mjs:21-31`) skips `ready !== true`, matches `a.model.value` exactly or the advertised `models` array, and accepts a plain-string `model`. Confirmed by unit tests and inline probe (`ready:false` hy3 → null; `glm-5` when asking for `hy3` → null; no agents → null).
6. **Legacy string fallback on a native reviewer resolves to provider `native` and is scanned.** `fallbackList` (`role-config.mjs:45-61`) assigns the primary provider to string entries. Inline probe: `['glm-5']` with a ready glm-5 agent → `{fallback:[{provider:'native',model:'glm-5'}]}`, ok; `['ghost-9']` → `fallback native:ghost-9: no ready agent runs "ghost-9" on its own login`.
7. **Label escaped.** `public/roles.js:404` builds the `native · <agent> ready` label; it is emitted through `esc()` at `:417` (status span), `:646-647` (table title attributes), and `:825` (refresh path). No raw HTML insertion of `t.agent`.
8. **Cached scan, not a fresh scan per request.** `server.mjs:785` and `:801` use `(await state()).scan.agents || []`; `state()` (`:169-176`) serves a 15-second cache and only warms via `refreshState` when empty/stale. Neither route calls `scanAllAsync()`. Route test stubs a codebuddy on PATH under the test home running hy3 and confirms `/api/roles/test` reports `agent:'codebuddy'`.
9. **Reviewer fallback lookup stays consistent.** `reviewersFor` (`review-gate.mjs:27-39`) uses the reviewer role's primary then fallback candidates; `lane.mjs:190` defaults `lane.provider` to `'native'`. Inline probes with the correct `{reviewer: {...}}` roles shape: native primary `hy3` selects codebuddy/hy3 with `why:"reviewer role from roles.json"`; primary `ghost` with fallback `qwen3` selects qwen/qwen3; legacy string fallback `['qwen3']` selects qwen/qwen3; an unchanged kimi reviewer still selects kimi. No regression.
10. **New tests fail on base.** At `19b9008`, `validateRoleAssignment` has no native branch (`provider "native" is not registered`) and the server passes no `agents`; the spec's native assertions cannot hold. Verified against base source via `git show` (read-only review, so no `git stash` was performed).

## Areas not verified

- Live WorkBuddy/dispatcher environment: by constraint I did not probe any provider key, WorkBuddy login, or a running server on 7317/7417. Scan row shape (`ready = !!binPath`, `model.value` from `~/.codebuddy/settings.json`) was read from `src/scan.mjs:527,558`, not observed against a real installation.
- `gate-push` accept signal (lead reported 0.92) was not re-run; the review is read-only.
- The new tests were not executed against a clean base worktree (read-only constraint); base behaviour was established by reading base source from git instead.
- Cross-provider UI behaviour beyond the new native label branch (e.g. a native result with a malformed `agent` string) was reasoned about via `esc()`, not separately fuzz-tested.

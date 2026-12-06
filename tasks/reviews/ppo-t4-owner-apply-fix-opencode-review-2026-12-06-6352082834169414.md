# Review: ppo-t4-owner-apply-fix

- task: `ppo-t4-owner-apply-fix` — PPO T4 fix: emit project owner plan entry only when the project Claude settings would change
- reviewer: opencode/opencode-go/glm-5.3-flash
- base: `a35700a91427e63a89b4bb31269ce1c4e60033bd`
- head: `af81de941095bf7310d07803373dac7416395d34`
- reviewed diff: `git diff a35700a91427e63a89b4bb31269ce1c4e60033bd af81de941095bf7310d07803373dac7416395d34`
- files touched: `src/strategy.mjs`, `src/role-apply.mjs`, `test/strategy.test.mjs`, `test/role-apply.test.mjs` (matches the deliverable scope)

## Summary of the change

1. `src/role-apply.mjs`: extracts the Claude-settings transform into a private `claudeRoleUpdate()` that
   computes `{ raw, next }` without writing; `writeClaudeRole()` now shells down to it. Adds
   `projectOwnerDrift(projectDir, profile)`: non-claude profiles are never drift; claude profiles are
   drift when the transform fails or its serialized output would differ from the file on disk. The
   safety checks (symlinked settings dir, non-regular settings file) move into a shared
   `checkProjectClaudeSettings()` used by both drift and `applyProjectOwner`. Tightens the parse
   condition so an existing-but-empty explicit settings file is reported as invalid JSON instead of
   being silently replaced.
2. `src/strategy.mjs` `buildPlan`: in the stable-fleet branch (`before === after` modulo stamp), the
   unconditional `project owner` entry is now emitted only when the owner profile resolves and
   `projectOwnerDrift()` says the settings would change. `roles` is loaded lazily (`roles ??=`).
3. Tests: drift/apply behavior for missing and invalid settings; end-to-end plan/apply cycle for a
   claude owner (no entry after apply, one entry on model change, entry written by Apply); launch-flag
   owners (codex, agy) produce no plan entry.

## Assessment

- The drift check and the write path share one transform (`claudeRoleUpdate`), so "would change" is
  by construction exactly what Apply would write, including the skip-when-`next === raw` rule. This
  is idempotent: after Apply rewrites the settings, drift is false and no further entry appears
  (asserted in tests).
- The refactor is surgical: behavior of `writeClaudeRole`/`applyProjectOwner` is preserved except for
  the deliberate empty-file strictness (see N1). `checkProjectClaudeSettings` dedupes the symlink /
  regular-file guards that previously lived only in `applyProjectOwner`; drift reuses them so a
  guard failure yields a plan entry whose Apply reports the precise error.
- Error handling is coherent: any read/stat failure in `projectOwnerDrift` returns drift `true`
  (documented in a comment) so the entry survives and Apply surfaces the real error; non-claude
  agents correctly need no reconciliation (their model rides launch flags).
- Acceptance criteria verified against tests:
  - codex owner → no plan entry: `an unchanged fleet with a launch-flag owner needs no reconciliation` (codex + agy).
  - matching claude settings → no entry: `changes: []` assertions after each successful Apply.
  - drift → exactly one `project owner` entry and Apply writes the new model.
  - `node --test test/strategy.test.mjs test/role-apply.test.mjs` and full `npm test` are green (see Checks).

## Findings

### S1 — Unresolvable owner profile in the stable-fleet branch is now silent (should-fix)

`src/strategy.mjs:789`. When fleet.json is unchanged, the plan emits a `project owner` entry only if
`resolveOwner` succeeds. If the roles file loses the profile that fleet.json still references
(`policy.orchestrator: "lead"` with no `lead` in `orchestratorProfiles`), `buildPlan` now returns no
changes at all and `applyPlan` reports `applied: true` with no error — verified with a scenario
script against the head commit. On base, the unconditional entry made Apply report
`unknown orchestrator profile "lead"` every time, so the misconfiguration surfaced. Nothing else in
the plan (docs owner, lane tables) resolves the profile, so the failure is invisible until an
unrelated fleet.json change happens to occur. Suggested fix: emit the entry also when `!owner.ok`
(`applyPlan` already reports the resolver error for that shape), or surface the resolver failure in
the plan output.

### N1 — Empty settings.json is now rejected as invalid JSON on explicit-file writes (note)

`src/role-apply.mjs:41`. The new parse condition (`raw || (explicitFile && raw !== null)`) makes an
existing empty `settings.json` produce `ok: false, 'settings.json is not valid JSON'` where base
silently replaced it. This is intentional (covered by the new drift/apply test with the `''` case),
consistent between drift and Apply, and only affects project-owner paths (the home-path branch keeps
the old tolerant behavior since `explicitFile` is false). Recorded here so the behavior change is
explicit rather than accidental.

## Checks performed

- `git diff a35700a..af81de9` reviewed in full; files match the deliverable scope.
- `node --test test/strategy.test.mjs test/role-apply.test.mjs` → 40 strategy + role-apply tests, 0 fail.
- `npm test` → 2319 tests, 0 fail, on the review branch (head `af81de9`).
- Callers audited: explicit-file `writeClaudeRole` is used only by `applyProjectOwner`; home-path
  callers (`applyRole`, `writeClaudeModel`) are unaffected by the parse-condition change.
- `grep` for `'project owner'` consumers: only `buildPlan` (emitter) and `applyPlan` (filter +
  owner application) handle the kind, so dropping stale entries has no downstream consumer.
- Scenario script: valid apply to a stamped fleet.json, then roles file loses the profile →
  `buildPlan` changes `[]`, Apply `applied: true`, no error (evidence for S1).
- Idempotence: re-plan after Apply yields zero changes (asserted in both new end-to-end tests and
  confirmed by the suite).

## Unverified areas

- The acceptance item "npm test 0 fail … merged on main": merging to main is outside the reviewer's
  scope (no merge/push performed); only the branch head was tested.
- Real-machine behavior with a live `~/.claude/settings.json` (all tests use temp fixtures).
- Dashboard rendering of a plan with fewer `project owner` entries (`public/` unchanged; consumers
  checked by grep only).

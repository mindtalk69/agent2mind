# Review — ppo-fu-d-owner-clear-settings (opencode)

- **Task:** ppo-fu-d-owner-clear-settings — PPO follow-up D: clearing a claude owner removes its model keys from project settings
- **Reviewer:** opencode/opencode-go/glm-5.3-flash
- **Base:** `efea3cd993ca2c69d9c4cda6ff2662b3dc89a052`
- **Head:** `7f03f4fae67613053ff34b56878f27b866c6f005`
- **Diff:** `git diff efea3cd 7f03f4f` — 4 files, +290/−25 (`src/strategy.mjs`, `src/role-apply.mjs`, `test/strategy.test.mjs`, `test/role-apply.test.mjs`)

## What the diff does

- **`src/role-apply.mjs`**: adds `clearProjectOwner(projectDir, profile)` and `projectOwnerClearDrift(projectDir, profile)`. Clearing reads `<projectDir>/.claude/settings.json` and removes only the keys whose current values exactly match the old owner profile (`model` by string equality, `effortLevel` by string equality, `fallbackModel` by exact ordered array equality). Everything else — including `env` and any hand-edited values — is preserved. The write goes through a new shared `replaceClaudeSettings` helper (tmp file, mode 0600, backup, expected-content re-check before rename, tmp cleanup on failure), which is also the refactored write path for `writeClaudeRole`.
- **`src/strategy.mjs`**: `buildPlan` proposes a `project owner clear` change when the strategy drops the owner and the merged fleet actually clears `policy.orchestrator` and the old profile's keys are present and matching in the project settings. `applyPlan` runs the clear only after the fleet write succeeded, and on clear failure restores the fleet.json from the backup Apply already made (rename + mode re-chmod), removing it from the written set so removal markers stay pending and `applied: false` is reported.
- **Tests**: clear preserves hand-edited values and ignores a missing settings file; symlinks and non-regular files are refused with the target untouched; a settings edit made during the backup aborts the clear without writing; the full Apply flow backs up the previous settings bytes (content + 0600 mode verified), keeps hand-edited settings through a clear, restores the fleet on a simulated backup failure, and leaves non-Claude (codex) settings untouched.

## Findings

### N1 — non-Claude clear result lacks the `skipped` marker that `applyProjectOwner` emits (note)

`clearProjectOwner` returns `{ ok: true, removed: [] }` for a non-`claude` profile (src/role-apply.mjs:171), while `applyProjectOwner` returns `{ ok: true, skipped: 'launch-flag', agent }` for the same case. In the `applyPlan` `projectOwners` record a codex/agy clear is therefore indistinguishable from "nothing matched". Cosmetic reporting inconsistency only; behavior is correct and tested.

### N2 — `projectOwnerClearDrift` swallows all errors, unlike `projectOwnerDrift` (note)

`projectOwnerClearDrift` returns `false` on any error (unreadable file, invalid JSON, symlinked dir) so no clear change is proposed and no signal reaches the operator (src/role-apply.mjs:159-166). The apply-path counterpart `projectOwnerDrift` deliberately returns `true` on error so Apply reports a settings read error. The clear being best-effort and fail-safe (never rewriting a hand-broken file) is a defensible choice, but the asymmetry means stale matching keys behind an invalid settings file are cleaned silently never, with no diagnostic.

### N3 — clear detection requires the old profile to still resolve in roles.json (note)

`buildPlan` resolves `oldProfile` through `resolveOwner` and skips the clear change when it fails (src/strategy.mjs:797). If the profile is deleted from roles.json in the same change as dropping the project owner, the matching keys stay in project settings with no warning. Edge case: the keys are inert once no owner reconciles them, and a later docs/bootstrap pass could clear them.

### N4 — HANDOFF still lists this gap as an open follow-up (note)

`docs/HANDOFF.md:29-31` records "clearing an owner cleans only fleet.json — the project's .claude/settings.json keeps the last profile's model (T4 review N1)" as open. This diff closes that gap, but the brief's `Files:` allowlist excluded docs, so the line stays until a docs pass. Flagging for the orchestrator to include a HANDOFF update in the merge or a follow-up task.

## Checks performed

- `git diff efea3cd993ca2c69d9c4cda6ff2662b3dc89a052 7f03f4fae67613053ff34b56878f27b866c6f005` — inspected the full diff against the original brief (strategy.mjs + role-apply.mjs + tests; all four files are the allowed set).
- `node --test test/strategy.test.mjs test/role-apply.test.mjs` — 44/44 + 17/17 pass (matches the original verification command).
- `npm test` — 2323/2323 pass, 0 fail.
- Read the surrounding code: `backupFile` (tmp stamp, 0600), `checkProjectClaudeSettings`, `mergeParsedFleet` policy preservation, `fleetJson` own-undefined orchestrator emission (line 471-473), `applyProviders` write path (`written` entries carry `backup`; existing-file mode preserved by `writeFileSync`, so the restore chmod restores the real pre-Apply mode).
- Verified clear semantics against the acceptance criteria: removes only exact-matching `model`/`effortLevel`/`fallbackModel` keys, always backs up before replacing (default `backup: true`, bytes + mode asserted in tests), keeps hand-edited values.
- Verified the fleet-restore failure path consumes the Apply backup, re-chmods, splices the written set, and keeps removal markers pending with `applied: false`.
- Confirmed clear detection can only fire when the merged fleet genuinely drops `policy.orchestrator` (fleetJson emits an own `undefined` for `null`, which `mergeParsedFleet` treats as "clear the old field"), so the clear always rides a real fleet.json change.

## Unverified areas

- Dashboard/server rendering of the new `projectOwners` clear record (`cleared: true`) — server and UI not exercised in this review.
- Behavior of `replaceClaudeSettings` under a second concurrent writer after the expected-content compare and before the rename — the window is microseconds and guarded by design, but not load-tested.
- Long-term interplay when a profile's `fallback` list shrinks between Apply runs (a stale `fallbackModel` written by an earlier profile shape is kept, not partially removed) — conservative by design; not covered by a dedicated test.

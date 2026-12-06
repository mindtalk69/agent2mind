# Independent review: PPO T6 project-aware orchestrator contract block

- Task: `ppo-t6-contract-block`
- Reviewer: `codebuddy/kimi-k3.1-pro`
- Base: `0669b007adaecce2b359258c5966472776256c1d`
- Head: `968475495e65a138a694d4d5f785951727b2b8b4`
- Verdict: **reject**

## Scope

Reviewed exactly the requested base-to-head diff and the surrounding owner-resolution, scaffold, context-generation, merge, and Apply-planning code. No implementation files were changed.

## Findings

### B1 — Eager owner resolution imports break test isolation and the required test suites (blocking)

`src/orchestrator.mjs:1` now eagerly imports `orchestrator-owner.mjs`, which imports `role-config.mjs` and then `paths.mjs`. Those modules freeze `HOME`, `STATE_DIR`, and `ENV_FILE` during module evaluation. `test/strategy.test.mjs:7` statically imports `ORCHESTRATOR_START` before establishing its temporary environment at lines 9-15 and dynamically importing `strategy.mjs` at line 17. The strategy tests consequently use the real host paths instead of their temporary state directory; Apply-oriented tests can also write the host `env.sh`.

This is a regression from the reviewed base, not an unrelated pre-existing failure. The base's `test/strategy.test.mjs` passes 24/24, while the head fails four tests: `compose keeps a bare Pi model when settings are absent`, both timestamp-drift tests, and `dsh never receives a --model flag`. The prescribed combined command and the full suite fail accordingly, so the `npm test` acceptance criterion is not met. Keep this import path free of environment-capturing side effects, or otherwise establish test isolation before any transitive `paths.mjs` evaluation, then rerun the exact verification commands.

### B2 — Configured default owners are discarded by scaffold and Apply wiring (blocking)

`src/scaffold.mjs:207` and `src/strategy.mjs:775` pass `null` whenever `policy.orchestrator` is absent. That discards the effective owner returned by `projectOwnerInfo(policy)`: `resolveOwner({})` deliberately honors `roles.defaultOrchestratorProfile`, and `defaultCoordinators({})` uses that same owner. A project inheriting an agy default therefore gets the legacy Claude coordinator text, no owner line, and no `GEMINI.md`, even though routing derives `agy, hermes, jev`.

A scratch scaffold probe with `defaultOrchestratorProfile: "gemini-lead"` confirmed that `projectOwnerInfo({})` resolved `agy / gemini-pro`, while generated `AGENTS.md` had no owner line and `GEMINI.md` was absent. Preserve legacy bytes for the genuinely implicit no-profile case if required, but do not discard an explicitly configured default profile. Add scaffold and `buildPlan` regression coverage for an inherited agy owner as well as the legacy case.

## Checks performed

- `git diff --check 0669b007adaecce2b359258c5966472776256c1d 968475495e65a138a694d4d5f785951727b2b8b4` — passed.
- `node --check` on all four changed source files — passed.
- `node --test test/orchestrator.test.mjs test/context.test.mjs test/scaffold.test.mjs` — passed, 31/31.
- Prescribed four-file test command — failed, 51/55 passed; the four `test/strategy.test.mjs` failures listed in B1.
- The same `test/strategy.test.mjs` against a temporary archive of the reviewed base — passed, 24/24.
- `npm test -- --test-reporter=dot` — failed with the same four strategy-test regressions.
- Scratch default-agy scaffold probe — reproduced B2 (`ownerLine: false`, `geminiExists: false`).

## Unverified areas

- No live agy session was launched to observe instruction-file ingestion; this review verifies generated content and planning behavior only.
- No real production project Apply was performed. File-generation probes used temporary directories.

# Task: Align the gate's Cargo build settings with the briefs so gates share one build

Type: core

## Goal
Follow-up to `ql-gate-cargo-tmp-debuginfo`. On 2026-12-11 the open-agent2mind per-repo Cargo target
(`~/.cache/agent2mind/cargo-target/open-agent2mind-178f07cc`) grew from 25 to 35 GB in one passing gate
(`oa2m-api-route-tests`, 480 s). There were no stray temp files. The growth was a second full set of build
artifacts: Cargo hashes artifacts by build settings and never removes the old set.

Two settings disagree:
- The gate defaults `CARGO_PROFILE_DEV_DEBUG=line-tables-only` and leaves incremental builds on.
- Most open-agent2mind packages (462 of the ~600 cargo verify records in `assessments.jsonl`) start their verify
  with `export CARGO_PROFILE_DEV_DEBUG=0 CARGO_PROFILE_TEST_DEBUG=0 CARGO_INCREMENTAL=0;`. The rest set nothing and
  get the gate default.

So consecutive gates alternate between two artifact sets. Making the gate's defaults equal the briefs' values
gives every gate the same artifacts. It also drops the incremental cache (3.8 GB now), which a throwaway gate
worktree cannot reuse anyway. Operator approved (2026-12-11, "continue").

<!-- gate-push reads the bullets under "Files:" to prove the diff stayed in scope.
     The label must sit at column 0, and no comment may sit between it and the bullets. -->
Files:
- src/quality-gate.mjs
- test/quality-gate.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: Node ESM, `node --test`; no network, no real cargo.
- Skills to load: none
- Complexity and ambiguity: low; fully specified.
- Incorrect-result impact: moderate (wrong env breaks or slows every Rust gate).
- Review depth: standard; check each default yields to the environment and nothing else changed.
- Independent reviewer: pending, Hermes picks a separate session and task; exclude the implementer
- Base: the commit that adds this brief
- Head or immutable artifact: <fill at review handoff>

## Scope
In `src/quality-gate.mjs`, in `run()` inside `runRungs`, the env becomes exactly:
```js
const env = { ...process.env, CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR ?? cargoDir,
  CARGO_PROFILE_DEV_DEBUG: process.env.CARGO_PROFILE_DEV_DEBUG ?? '0',
  CARGO_PROFILE_TEST_DEBUG: process.env.CARGO_PROFILE_TEST_DEBUG ?? '0',
  CARGO_INCREMENTAL: process.env.CARGO_INCREMENTAL ?? '0' };
```
Nothing else changes (sweep, tag, size, prune, `cargo clean` call untouched).

In `test/quality-gate.test.mjs`:
- In `all rung commands share the per-repo Cargo target, which outlives the gate`, replace the
  `'line-tables-only'` assertion with assertions that `options.env.CARGO_PROFILE_DEV_DEBUG`,
  `options.env.CARGO_PROFILE_TEST_DEBUG` and `options.env.CARGO_INCREMENTAL` each equal `'0'`. Clear all three
  with `setEnv(t, name, undefined)` at the top of that test so the host environment cannot leak in.
- In `the operator and inline commands can override the Cargo target`, also `setEnv` `CARGO_INCREMENTAL` to `'1'`
  and extend the verify command so the rung prints `$CARGO_PROFILE_DEV_DEBUG` and `$CARGO_INCREMENTAL`; assert the
  tail shows `full` and `1`.
- Keep every other test as is.

## Acceptance criteria
- [ ] gate rungs get `CARGO_PROFILE_DEV_DEBUG=0`, `CARGO_PROFILE_TEST_DEBUG=0`, `CARGO_INCREMENTAL=0` unless the environment sets each one
- [ ] no `line-tables-only` left in `src/quality-gate.mjs`
- [ ] nothing else in the gate changes
- [ ] `npm test` green

## How to verify
```bash
node --check src/quality-gate.mjs && ! grep -n "line-tables-only" src/quality-gate.mjs && node --test test/quality-gate.test.mjs test/quality-gate-sweep.test.mjs test/quality-gate-lease.test.mjs test/quality-gate-failures.test.mjs && npm test
```

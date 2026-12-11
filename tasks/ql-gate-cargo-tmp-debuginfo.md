# Task: Stop the gate Cargo cache refilling — sweep stray rustc temp files, lighter debuginfo

Type: core

## Goal
Follow-up to `ql-gate-cargo-cache`, `ql-gate-cargo-size-async`, `ql-gate-cargo-tag-size`. On 2026-12-11 the
open-agent2mind per-repo Cargo target (`~/.cache/agent2mind/cargo-target/open-agent2mind-178f07cc`) grew from 26 to
39 GB within a few gates. Breakdown:

- **20.8 GB is 25 stray rustc temp outputs** under `debug/build/app/<hash>/out/` and `debug/build/app/` named like
  `assessments-303f94a82f6027fe.tmpe3d5016` or `app.tmp64f14b6` (~900 MB each: unrenamed linker outputs of the
  app's integration-test binaries). Each gate leaves about 8 (≈7 GB); nothing ever removes them.
- **~18 GB is the real build**, dominated by the app's 22 integration-test binaries at ~900 MB each with full
  debuginfo.

Operator approved (2026-12-11) both fixes together:
1. Sweep stale rustc temp files from the per-repo Cargo target before verify.
2. Build gate Rust code with `CARGO_PROFILE_DEV_DEBUG=line-tables-only` (backtraces keep file:line, lose variable
   info), unless the operator's environment already sets it.

<!-- gate-push reads the bullets under "Files:" to prove the diff stayed in scope.
     The label must sit at column 0, and no comment may sit between it and the bullets. -->
Files:
- src/quality-gate.mjs
- test/quality-gate.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: Node ESM, `node --test`; no network, no real cargo.
- Skills to load: none
- Complexity and ambiguity: low; fully specified.
- Incorrect-result impact: moderate (a too-broad pattern could delete live build outputs; an age check that is
  wrong could delete a file another gate is still linking).
- Review depth: standard; check the filename pattern is strict, the age check, and that only regular files are removed.
- Independent reviewer: pending, Hermes picks a separate session and task; exclude the implementer
- Base: the commit that adds this brief
- Head or immutable artifact: <fill at review handoff>

## Scope
In `src/quality-gate.mjs`:
1. Add
   ```js
   export const RUSTC_TMP_PATTERN = /^[A-Za-z0-9_]+(?:-[0-9a-f]{16})?\.tmp[0-9a-z]{6,}$/;
   export const RUSTC_TMP_MIN_AGE_MS = 60 * 60 * 1000;
   export async function sweepRustcTmp(dir, { now = Date.now(), minAgeMs = RUSTC_TMP_MIN_AGE_MS } = {})
   ```
   `sweepRustcTmp` walks `dir` asynchronously and sequentially (`fs.lstat` / `fs.readdir`, symlinks not followed,
   ENOENT on `dir` -> `{ files: 0, bytes: 0 }`, a file vanishing mid-walk is skipped). It removes (`fs.rm` on that
   single path, never recursive) every **regular file** whose basename matches `RUSTC_TMP_PATTERN` **and** whose
   `mtimeMs <= now - minAgeMs`, and returns `{ files, bytes }` with `bytes` summed from `stat.blocks * 512`.
   Directories and non-matching or younger files are left alone.
2. In `runQualityGate`, inside the existing `if (!process.env.CARGO_TARGET_DIR && existsSync(... 'Cargo.toml'))`
   block, after the `CACHEDIR.TAG` write and **before** `dirSizeBytes`: call `sweepRustcTmp(cargoDir)`; when
   `files > 0` push the warning
   `` `removed ${files} stale rustc temp files (${(bytes / 1024 ** 3).toFixed(1)} GB) from ${cargoDir}` ``.
   A sweep error pushes a warning with the error message and the gate continues.
3. In `run()`, the env becomes
   `{ ...process.env, CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR ?? cargoDir, CARGO_PROFILE_DEV_DEBUG: process.env.CARGO_PROFILE_DEV_DEBUG ?? 'line-tables-only' }`.
   Do not set it anywhere else (the `cargo clean` call is unaffected).

In `test/quality-gate.test.mjs` (no test touches the real home cache):
- New test `sweepRustcTmp removes only stale rustc temp files`: in a temp dir create, under nested
  `debug/build/app/<16 hex>/out/`, an old `assessments-303f94a82f6027fe.tmpe3d5016` and an old `app.tmp64f14b6`
  (set mtime 2 h back with `fs.utimesSync`), a fresh `theme-a3c786e2b7b24aac.tmpa9d1062` (mtime now), an old
  non-matching `assessments-303f94a82f6027fe` and an old `notes.tmp`; assert only the two stale matches are gone,
  the others remain, and `files === 2`; a missing dir returns `{ files: 0, bytes: 0 }`.
- In `an oversized Cargo target is pruned with cargo clean before verify` (or a new gate test with the Cargo fixture
  and default cap): pre-create one stale matching temp file in `cargoDir`, run the gate, assert it was removed and
  a warning starting with `removed 1 stale rustc temp files` exists.
- In the test that asserts every bash rung sees the per-repo `CARGO_TARGET_DIR`, also assert
  `CARGO_PROFILE_DEV_DEBUG === 'line-tables-only'`; and in the env-override test (or a new one) set
  `CARGO_PROFILE_DEV_DEBUG=full` with `setEnv` and assert the rungs see `full`.
- Keep every other test as is.

## Acceptance criteria
- [ ] only regular files matching `RUSTC_TMP_PATTERN` and older than 1 h are removed from the per-repo Cargo target, before verify, with a warning giving count and GB
- [ ] gate rungs build with `CARGO_PROFILE_DEV_DEBUG=line-tables-only` unless the environment sets it
- [ ] no sync fs calls added; existing prune / size / tag behaviour unchanged
- [ ] `npm test` green

## How to verify
```bash
node --check src/quality-gate.mjs && ! grep -nE "lstatSync|readdirSync" src/quality-gate.mjs && node --test test/quality-gate.test.mjs test/quality-gate-sweep.test.mjs test/quality-gate-lease.test.mjs test/quality-gate-failures.test.mjs && npm test
```

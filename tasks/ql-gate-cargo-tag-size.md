# Task: Cargo cache prune actually works — CACHEDIR.TAG and real disk usage

Type: core

## Goal
Follow-up to `ql-gate-cargo-cache` (`94d2c52`) and `ql-gate-cargo-size-async` (`5a59f00`). Two defects found on the
first real open-agent2mind gates (2026-12-11):

1. **`cargo clean` refuses to prune.** The gate creates the per-repo Cargo target with `fs.mkdir` before Cargo runs,
   so Cargo never writes its `CACHEDIR.TAG`. Cargo 1.100 then refuses:
   `error: cannot clean '<dir>': missing or invalid 'CACHEDIR.TAG' file ... cleaning has been aborted` (exit 101).
2. **The size check overcounts ~1.8×.** Cargo hard-links build outputs (4,616 multi-link files in the open-agent2mind
   target). `dirSizeBytes` adds `stat.size` for every path, so it reports 47.7 GB for a folder `du -sh` shows as 26 GB.
   With the 40 GB cap (`A2M_GATE_CARGO_MAX_GB=40`, set on both services) every gate would prune and rebuild cold.

Fix both: write the tag when preparing the Cargo target, and measure real disk usage counting each inode once.

<!-- gate-push reads the bullets under "Files:" to prove the diff stayed in scope.
     The label must sit at column 0, and no comment may sit between it and the bullets. -->
Files:
- src/quality-gate.mjs
- test/quality-gate.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: Node ESM, `node --test`; no network, no real cargo.
- Skills to load: none
- Complexity and ambiguity: low; fully specified.
- Incorrect-result impact: moderate (wrong size means pruning every gate, or never).
- Review depth: standard; check the tag content, that an existing tag is never overwritten, and the inode dedupe.
- Independent reviewer: pending, Hermes picks a separate session and task; exclude the implementer
- Base: the commit that adds this brief
- Head or immutable artifact: <fill at review handoff>

## Scope
In `src/quality-gate.mjs`:
1. Add `export const CARGO_CACHEDIR_TAG` with exactly Cargo's content:
   ```js
   export const CARGO_CACHEDIR_TAG = 'Signature: 8a477f597d28d172789f06886806bc55\n'
     + '# This file is a cache directory tag created by cargo.\n'
     + '# For information about cache directory tags see https://bford.info/cachedir/\n';
   ```
2. In `runQualityGate`, right after `await fs.mkdir(cargoDir, { recursive: true, mode: 0o700 });`, write
   `path.join(cargoDir, 'CACHEDIR.TAG')` with that content using `fs.writeFile(..., { flag: 'wx', mode: 0o644 })`,
   ignoring only `EEXIST` (never overwrite a tag Cargo or an operator wrote; rethrow other errors).
3. Change `dirSizeBytes(dir, limit = Infinity)` to measure disk usage like `du`: for each regular file add
   `stat.blocks * 512` (not `stat.size`), and count each inode once — keep a `Set` of `` `${stat.dev}:${stat.ino}` ``
   shared across the whole walk (e.g. an internal helper taking the set, or a third parameter with a default of
   `new Set()`), skipping a file whose key is already in the set. Keep everything else: async `fs.lstat`/`fs.readdir`,
   sequential walk, early stop once the total exceeds `limit`, symlinks not followed, ENOENT -> 0, other errors rethrown.

In `test/quality-gate.test.mjs`:
- `dirSizeBytes sums regular files without following symlinks`: expected values must now be computed from
  `fs.statSync(file).blocks * 512` of the two real files (not 15); a missing dir still returns 0.
- New test `dirSizeBytes counts a hard-linked file once`: one file with 8192 bytes of content plus `fs.linkSync` to a
  second name in a subdir; the result equals `fs.statSync(file).blocks * 512` (counted once).
- `dirSizeBytes stops once the total exceeds the limit`: keep the idea; compute the full total with no limit first and
  assert a small limit returns a value `> limit` and `<` that full total (use enough files of a few KB each that the
  block counts differ).
- In `an oversized Cargo target is pruned with cargo clean before verify`, also assert
  `fs.readFileSync(path.join(cargoDir, 'CACHEDIR.TAG'), 'utf8') === CARGO_CACHEDIR_TAG`.
- New test `an existing CACHEDIR.TAG is not overwritten`: pre-write `CACHEDIR.TAG` with custom text in `cargoDir`,
  run the gate (Cargo fixture, default cap), assert the text is unchanged.
- Keep every other test as is; no test touches the real home cache.

## Acceptance criteria
- [ ] the gate writes Cargo's exact `CACHEDIR.TAG` into the per-repo Cargo target and never overwrites an existing one
- [ ] `dirSizeBytes` counts each inode once by allocated blocks, so hard links are not double counted
- [ ] async walk and early stop at the limit are kept
- [ ] `npm test` green

## How to verify
```bash
node --check src/quality-gate.mjs && ! grep -nE "lstatSync|readdirSync" src/quality-gate.mjs && node --test test/quality-gate.test.mjs test/quality-gate-sweep.test.mjs test/quality-gate-lease.test.mjs test/quality-gate-failures.test.mjs && npm test
```

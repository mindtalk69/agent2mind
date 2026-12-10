# Task: Non-blocking, bounded Cargo size check in quality gates (review N2 + N1)

Type: core

## Goal
Follow-up to `ql-gate-cargo-cache` (merged `94d2c52`, review by opencode, notes N1–N3).

- **N2:** `dirSizeBytes` in `src/quality-gate.mjs` walks the whole per-repo Cargo target with synchronous
  `lstatSync`/`readdirSync`. `runQualityGate` runs inside the dashboard service (port 7317), so near the 20 GB cap
  (hundreds of thousands of files) every Rust gate freezes the service event loop for seconds.
- **N1:** when `cargo clean` fails (non-zero exit or throws), the gate still pushes the
  `pruned Cargo target ...` warning, which claims a prune that did not happen.

Make the size walk asynchronous and stop it as soon as the total exceeds the cap; only report a prune when
`cargo clean` succeeded. Behaviour otherwise stays the same.

<!-- gate-push reads the bullets under "Files:" to prove the diff stayed in scope.
     The label must sit at column 0, and no comment may sit between it and the bullets. -->
Files:
- src/quality-gate.mjs
- test/quality-gate.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: Node ESM, `node --test`; no network, no real cargo.
- Skills to load: none
- Complexity and ambiguity: low; two small, fully specified changes.
- Incorrect-result impact: moderate (a wrong size sum could skip or force a prune of the shared Cargo target).
- Review depth: standard; check no sync fs call remains in the size walk, the early stop, and N1 wording.
- Independent reviewer: pending, Hermes picks a separate session and task; exclude the implementer
- Base: the commit that adds this brief
- Head or immutable artifact: <fill at review handoff>

## Scope
In `src/quality-gate.mjs`:
1. Replace `export function dirSizeBytes(dir)` with
   `export async function dirSizeBytes(dir, limit = Infinity)` using `fs.lstat` / `fs.readdir` from
   `node:fs/promises` (already imported as `fs`). Same rules as now: sum `size` of regular files, do not follow
   symlinks, return 0 when `dir` does not exist (ENOENT), rethrow other errors. Walk sequentially (no unbounded
   `Promise.all` over a huge tree). As soon as the running total is greater than `limit`, stop walking and return
   the total so far (any value `> limit` is fine). Drop `lstatSync`/`readdirSync` from the `node:fs` import if
   nothing else uses them.
2. In `runQualityGate`, call it as `const bytes = await dirSizeBytes(cargoDir, cap);`.
3. N1: push `pruned Cargo target <cargoDir> (...)` **only** when `cargo clean` exited 0 without throwing. On
   failure keep the existing `cargo clean --target-dir <cargoDir>: <output>` warning and push nothing else.
   Because the walk now stops early, `bytes` is no longer the real size: change the success warning to
   `pruned Cargo target <cargoDir> (over the <M> GB cap)` (no "N GB over" figure).

In `test/quality-gate.test.mjs`:
- `dirSizeBytes sums regular files without following symlinks` (line ~204): make it `async` and `await` both
  calls; keep the expected values 15 and 0.
- New test `dirSizeBytes stops once the total exceeds the limit`: a dir with several 10-byte files; with
  `limit = 5` the result is `> 5` and less than the full sum; with no limit the full sum.
- `a failing cargo clean warns and the gate continues` (line ~220): replace the assertion that a
  `pruned Cargo target` warning exists with one that **no** warning starts with `pruned Cargo target`; keep the rest.
- `an oversized Cargo target is pruned with cargo clean before verify` (line ~239): keep it; the existing
  `startsWith('pruned Cargo target')` assertion must still pass.
- Keep every other test as is.

## Acceptance criteria
- [ ] the Cargo size walk uses only async fs calls and stops once the total exceeds the cap
- [ ] `pruned Cargo target` is reported only after a successful `cargo clean`; a failed clean reports only its error
- [ ] all existing prune / no-prune / override tests still pass; no test touches the real home cache
- [ ] `npm test` green

## How to verify
```bash
node --check src/quality-gate.mjs && ! grep -nE "lstatSync|readdirSync" src/quality-gate.mjs && node --test test/quality-gate.test.mjs test/quality-gate-sweep.test.mjs test/quality-gate-lease.test.mjs test/quality-gate-failures.test.mjs && npm test
```

# Task: Persistent per-repo Cargo target for quality gates (20 GB cap)

Type: core

## Goal
Every Rust quality gate builds all dependencies from scratch: `runQualityGate` in `src/quality-gate.mjs`
(line ~162) points `CARGO_TARGET_DIR` at `<gate dir>/cargo-target`, which is deleted when the gate ends.
open-agent2mind has 858 crates; one gate on 2026-12-10 grew that dir to 17 GB and queued 6.5 GB of dirty pages
on `/home`, stalling every other git checkout on the machine for minutes. A normal dev `target/` for the
same repo is 5.1 GB.

Keep one Cargo target per repository outside the gate dir so dependencies are compiled once and reused by
later gates, with a size cap. Cargo locks its own build directory, so concurrent gates on the same repo
serialize on that lock; no new locking is needed. Operator approved the design and the 20 GB cap on 2026-12-10.

<!-- gate-push reads the bullets under "Files:" to prove the diff stayed in scope.
     The label must sit at column 0, and no comment may sit between it and the bullets. -->
Files:
- src/quality-gate.mjs
- test/quality-gate.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: Node ESM, `node --test`; no network, no real cargo needed.
- Skills to load: none
- Complexity and ambiguity: moderate; small code, but it changes what the gate keeps on disk.
- Incorrect-result impact: moderate (a wrong path could leave builds in the gate dir again, or prune a live build dir).
- Review depth: standard; the reviewer must check the prune only runs through `cargo clean` and that tests never touch the real `~/.cache`.
- Independent reviewer: pending, Hermes picks a separate session and task; exclude the implementer
- Base: the commit that adds this brief
- Head or immutable artifact: <fill at review handoff>

## Scope
In `src/quality-gate.mjs`:
1. Add, next to `gateTmpDir`:
   ```js
   export function gateCargoDir(repoRoot, home = os.homedir()) {
     const root = process.env.A2M_GATE_CARGO_DIR || path.join(home, '.cache', 'agent2mind', 'cargo-target');
     const id = createHash('sha256').update(path.resolve(repoRoot)).digest('hex').slice(0, 8);
     return path.join(root, `${path.basename(path.resolve(repoRoot))}-${id}`);
   }
   export const GATE_CARGO_MAX_BYTES_DEFAULT = 20 * 1024 ** 3;
   export function gateCargoMaxBytes() {
     const gb = Number(process.env.A2M_GATE_CARGO_MAX_GB);
     return Number.isFinite(gb) && gb > 0 ? gb * 1024 ** 3 : GATE_CARGO_MAX_BYTES_DEFAULT;
   }
   ```
   (`createHash` from `node:crypto`.)
2. Add `export function dirSizeBytes(dir)`: recursive sum of `lstat().size` of regular files, not following
   symlinks; returns 0 when `dir` does not exist. Synchronous `fs` is fine.
3. `runQualityGate` takes a new option `cargoDir` (default `gateCargoDir(repoRoot)`), and in `run()` sets
   `CARGO_TARGET_DIR: process.env.CARGO_TARGET_DIR ?? cargoDir` instead of `path.join(gateDir, 'cargo-target')`.
   Keep the operator override exactly as it is (an env `CARGO_TARGET_DIR` wins, an inline one in the command wins too).
4. Right after `const headTree = await worktree('head', head);` and before the verify rung, when
   `process.env.CARGO_TARGET_DIR` is unset **and** `existsSync(path.join(headTree, 'Cargo.toml'))`:
   - `fs.mkdir(cargoDir, { recursive: true, mode: 0o700 })`;
   - if `dirSizeBytes(cargoDir) > gateCargoMaxBytes()`, run
     `exec('bash', ['-lc', 'cargo clean --target-dir "$A2M_CARGO_DIR"'], { cwd: headTree, encoding: 'utf8', timeout: timeoutMs, maxBuffer, env: { ...process.env, A2M_CARGO_DIR: cargoDir } })`
     and push a warning `pruned Cargo target <cargoDir> (<N> GB over the <M> GB cap)`; a non-zero exit pushes a
     warning with its output and the gate continues. Never delete `cargoDir` with `fs.rm`: `cargo clean` waits
     for Cargo's build lock, so it cannot remove files another gate is building.
5. The `finally` block keeps removing the gate dir and worktrees, and must not remove `cargoDir`.
   `sweepStaleGateDirs` is unchanged.

In `test/quality-gate.test.mjs` (keep every other test as is; always pass a temp `cargoDir` or set
`A2M_GATE_CARGO_DIR` to a temp path so no test writes to the real `~/.cache`):
- Rewrite `all rung commands share a Cargo target that survives git clean and is removed afterward` (line ~128)
  as `all rung commands share the per-repo Cargo target, which outlives the gate`: pass
  `cargoDir: path.join(f.dir, 'cargo')`, assert every bash rung sees that `CARGO_TARGET_DIR`, and that the
  artifact still exists after the gate while `f.cleaned()` passes.
- In `gateTmpDir uses the home cache by default ...` (line ~165), set `A2M_GATE_CARGO_DIR` to a temp dir and
  assert `CARGO_TARGET_DIR` (the verify output) equals `gateCargoDir(f.repoRoot)` under that dir, instead of
  the `cargo-target` inside the gate dir; keep the `tmpDir` assertions.
- New test `gateCargoDir is stable per repo and honours A2M_GATE_CARGO_DIR`: same path for the same repo, a
  different one for another repo, the root moves with the env var.
- New test `an oversized Cargo target is pruned with cargo clean before verify`: commit a `Cargo.toml` in the
  fixture repo on the worker branch (or write one in the fixture before `head` is committed), set
  `A2M_GATE_CARGO_MAX_GB=0.000001`, pre-fill `cargoDir` with a ~2 KB file, use an `exec` that records bash
  commands; assert the first bash command is the `cargo clean --target-dir` one run in the head tree with
  `A2M_CARGO_DIR` set to `cargoDir`, then verify runs, and `result.warnings` contains `pruned Cargo target`.
- New test `a Cargo target under the cap is not pruned`: same setup with the default cap; no `cargo clean` call.

## Acceptance criteria
- [ ] gates on the same repo reuse one `CARGO_TARGET_DIR` under `~/.cache/agent2mind/cargo-target/<repo>-<hash>` (or `A2M_GATE_CARGO_DIR`)
- [ ] an env `CARGO_TARGET_DIR` still overrides it, and then no prune runs
- [ ] over the cap (default 20 GB, `A2M_GATE_CARGO_MAX_GB`) the gate runs `cargo clean --target-dir` once before verify and records a warning
- [ ] the gate dir and worktrees are still removed; the Cargo target is not
- [ ] no test touches the real home cache; `npm test` green

## How to verify
```bash
node --check src/quality-gate.mjs && node --test test/quality-gate.test.mjs test/quality-gate-sweep.test.mjs test/quality-gate-lease.test.mjs test/quality-gate-failures.test.mjs && npm test
```

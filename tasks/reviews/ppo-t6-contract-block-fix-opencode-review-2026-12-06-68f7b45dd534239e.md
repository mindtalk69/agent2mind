# Review — ppo-t6-contract-block-fix (independent)

- task: ppo-t6-contract-block-fix — strategy test home isolation regression (same worker, on the T6 branch)
- reviewer: opencode/opencode-go/glm-5.3-flash
- base: 968475495e65a138a694d4d5f785951727b2b8b4
- head: 8995ecedafc4c912968697385bff394eafe1acf3
- diff scope: `git diff 9684754..8995ece` — exactly one file, `test/strategy.test.mjs`, +1/−1.
- verdict: accept

## Diff summary

The static import of `ORCHESTRATOR_START` from `../src/orchestrator.mjs` is replaced with a
dynamic `await import('../src/orchestrator.mjs')` placed **after** the test sets
`AGENT2MIND_AGENT_HOME` / `AGENT2MIND_STATE`. This matches the pattern already used in the same
file for `strategy.mjs`, `scan.mjs` and `tooling.mjs`, and matches the in-file comment at
`test/strategy.test.mjs:8` ("paths.mjs reads HOME/STATE at import time, so set them before
importing the app").

## Why the fix is correct (reproduction performed)

`src/orchestrator.mjs` → `src/orchestrator-owner.mjs` → `src/role-config.mjs` → `src/paths.mjs`,
and `src/paths.mjs:7-9` captures `HOME`/`STATE_DIR` from the environment **at import time**. ESM
hoists static imports, so on the base version of the test the env vars were set after
`paths.mjs` had already captured the real `$HOME`. On the T6 branch's sources this is observable:

- base test file + head (T6) src: **3/24 fail** (`compose keeps a bare Pi model when settings are
  absent`, `plan ignores timestamp-only env.sh drift…`, `plan ignores fleet.json timestamp drift…`).
  Mechanism verified on the first failure: `compose` resolves the Pi provider from
  `~/.pi/agent/settings.json` under the stale real `$HOME` instead of the test's isolated home, so
  `azure/grok-4.7` leaks into an assertion that expects the bare model. The same stale
  `STATE_DIR` explains the plan-drift failures.
- head test file + head src: **24/24 pass** — the fix removes the stale capture at the root
  (import order), not by patching symptoms per assertion.

The change is surgical, test-only, and consistent with the file's own documented contract. No
production code is touched, so no behavior change outside tests is possible.

## Checks performed

1. Diff reviewed in full; only `test/strategy.test.mjs` changed (+1/−1), as the brief requires.
2. Import chain traced: `orchestrator.mjs` → `orchestrator-owner.mjs` → `role-config.mjs` →
   `paths.mjs`; confirmed `paths.mjs` reads `AGENT2MIND_AGENT_HOME`/`AGENT2MIND_STATE`/`HOME` at
   import time (`src/paths.mjs:7-9`).
3. Regression reproduced: base test file against the branch's `src/` fails 3/24 with the stale-HOME
   mechanism above; head test file against the same src passes 24/24.
4. `node --test test/strategy.test.mjs` on head: 24 pass, 0 fail.
5. `npm test` on head (this worktree): 2267 tests, 2267 pass, 0 fail, 0 skipped.
6. Merged-on-main run simulated: main is at `fdc427f` (PPO T5b merged; the T6 head is **not**
   merged yet), so main's `src/` + head's `test/strategy.test.mjs` were run in a temp checkout:
   24 pass, 0 fail. (Base's test file against main's src also passes 24/24 — the regression is
   specific to the T6 sources, consistent with the brief's "on the T6 branch".)

## Unverified areas

- The literal "merged-on-main local run" cannot be run yet because the head commit is not merged
  to `main` (merge is pending this review); a main-src + head-test simulation was used instead
  (see check 6). Relevant sources (`src/paths.mjs`, `src/orchestrator.mjs`) are identical between
  head and main, so the simulation is faithful for this test file.
- The original worker's failing run was not observed directly; the failure mechanism was
  reproduced from the base file and is environment-dependent (it needs a real `~/.pi` provider
  setting and/or real state-dir content to leak in), which explains why the base file still
  passes 24/24 in isolation against main's sources.

## Findings

### N1 — Adjacent test files share the static-import pattern but not the hazard (note)

`test/orchestrator.test.mjs:7` and `test/context.test.mjs:9-10` statically import
`orchestrator.mjs`/`policy.mjs` (which transitively capture `paths.mjs` state). These files never
set `AGENT2MIND_AGENT_HOME`/`AGENT2MIND_STATE` before their imports, so they do not rely on the
env-before-import contract and are not broken by hoisting today. This is out of scope for this
diff (Files allowlist is `test/strategy.test.mjs` only); recorded so the import-time-capture
contract is not forgotten if those files later need home isolation.

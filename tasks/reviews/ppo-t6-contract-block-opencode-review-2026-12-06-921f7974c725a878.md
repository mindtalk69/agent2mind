# Review — ppo-t6-contract-block (opencode)

- **Reviewer**: opencode/opencode-go/glm-5.3-flash
- **Base**: `0669b007adaecce2b359258c5966472776256c1d`
- **Head**: `968475495e65a138a694d4d5f785951727b2b8b4`
- **Diff**: 5 files, +126/−21 — `src/orchestrator.mjs`, `src/context.mjs`, `src/scaffold.mjs`, `src/strategy.mjs`, `test/orchestrator.test.mjs`
- **Dependency note**: the head builds on `src/orchestrator-owner.mjs` (PPO T1, already present at base).

## What the diff does

- `orchestratorBlock(owner)` gains an optional owner: an owner line (profile, agent, model,
  escalation routing) and a coordinators sentence that names the derived coordinators for the
  project instead of the static default. With `owner == null` / `owner.ok === false` the rendered
  block is unchanged.
- `projectOwnerInfo(policy)` composes `resolveOwner` + `defaultCoordinators` from
  `orchestrator-owner.mjs` (T1 module).
- `renderClaude`/`renderAgents` accept and pass through `owner`; new `renderGemini` mirrors the
  block plus one line of provenance.
- `scaffold` hoists the policy object, passes `owner` into AGENTS.md/CLAUDE.md, and writes
  GEMINI.md only for an `agy` owner.
- `strategy.buildPlan` upserts the owner block into CLAUDE.md/AGENTS.md and creates or refreshes
  GEMINI.md; `mergeFleet` preserves `policy.orchestrator` like `policy.coordinators`.
- `upsertOrchestrator` now replaces via a function (`() => block`) instead of a string replacement.
- Six new tests: legacy SHA-256 byte-identity, owner/coordinator rendering, `projectOwnerInfo`
  resolution via `AGENT2MIND_ROLES`, upsert replacement, and a `renderGemini` mirror test.

## Checks performed

- Inspected the full diff and the surrounding code (`orchestrator-owner.mjs`, `role-config.mjs`,
  `paths.mjs`, `provider-apply.mjs` apply path, `bootstrapPlan` in scaffold.mjs, all callers of
  `upsertOrchestrator`/`renderClaude`/`renderAgents`).
- `node --test test/orchestrator.test.mjs test/context.test.mjs test/scaffold.test.mjs
  test/strategy.test.mjs` at head → **51 pass / 4 fail**; the same four files at base (verified in a
  throwaway detached worktree, since removed) → **50 pass / 0 fail**.
- `npm test` at head → **2267 tests, 2263 pass, 4 fail** (the same four). Acceptance criterion
  "npm test green" is not met.
- Independently hashed the base commit's `orchestratorBlock()`:
  `e4e69589f2f4983aa30124eb4dc8b73f600374332ab8b5cf126960f35bc1e852` — matches the snapshot constant
  the new test asserts, so the byte-identity test is anchored to the real legacy output, and the
  new implementation reproduces it (that test passes).
- Reproduced the failure mechanism with an import-order probe: importing `src/orchestrator.mjs`
  first resolves `ENV_FILE` to the real machine path (`/home/orca/.config/agent2mind/env.sh`);
  setting the sandbox env first resolves it to the sandbox. Confirms the root cause of B1.
- Traced the GEMINI.md new-file apply path: `before: raw ?? ''` matches `provider-apply`'s
  ENOENT digest, so creating GEMINI.md via Apply works.
- Confirmed `mergeFleet` preserves `policy.orchestrator` symmetrically with `policy.coordinators`,
  and that no writer currently sets `policy.orchestrator` on a project fleet.json (forward-compat).

## Findings

### B1 — New import chain in orchestrator.mjs breaks the paths.mjs sandbox binding; 4 tests regressed, npm test not green (blocking)

`src/orchestrator.mjs` line 1 now statically imports `orchestrator-owner.mjs` →
`role-config.mjs` → `paths.mjs`. `paths.mjs` binds `HOME`, `STATE_DIR` and `ENV_FILE` at module
import time, and `test/strategy.test.mjs:7` statically imports `orchestrator.mjs` (for
`ORCHESTRATOR_START`) *before* lines 14–15 set `AGENT2MIND_AGENT_HOME`/`AGENT2MIND_STATE` — the
documented convention ("paths.mjs reads HOME/STATE at import time, so set them before importing
the app"). At base `orchestrator.mjs` had no imports, so `paths.mjs` was first loaded via
`strategy.mjs`, after the sandbox env was set. At head, `paths.mjs` evaluates with the real
machine home, and the hermetic tests now read the real machine's `env.sh` and Pi settings:
`compose keeps a bare Pi model when settings are absent`, `plan ignores timestamp-only env.sh
drift`, `plan ignores fleet.json timestamp drift`, and `dsh never receives a --model flag` all
fail (real-machine values like `azure/grok-4.7` and the fender-2765 endpoint leak into their
assertions). The acceptance criterion "npm test green" fails at 2263/2267. Fix direction: keep
`orchestrator.mjs` dependency-free — move `projectOwnerInfo` into `orchestrator-owner.mjs` (which
already owns `resolveOwner`/`defaultCoordinators`) or lazy-import inside the function; the owner
already reaches `orchestratorBlock(owner)` as a plain argument, so the module itself does not need
the eager dependency.

### S1 — Bootstrap doc path ignores the owner: legacy contract rendered, GEMINI.md never created (should-fix)

`bootstrapPlan` in `src/scaffold.mjs` (lines 335–351) renders AGENTS.md/CLAUDE.md via
`renderAgents`/`renderClaude` without `owner`, and creates no GEMINI.md. Bootstrapping a project
whose fleet policy carries an `orchestrator` profile therefore produces the legacy contract (and,
for an `agy` owner, no GEMINI.md mirror) until the next strategy Apply upserts the owner block via
`buildPlan`. The same gap exists in the CLI bootstrap path (`src/cli.mjs:960`, outside this task's
file list). Since `buildPlan` self-heals on the next Apply this is not blocking, but the two doc
paths in the same file should be consistent.

### N1 — Owner block shows derived coordinators even when explicit policy.coordinators differ (note)

With an owner, the block reads "Coordinator exclusion lives in `policy.coordinators` (this
project: `[codex, hermes, jev]`)" using `defaultCoordinators(policy)`. Everywhere else the
codebase resolves `policy?.coordinators || defaultCoordinators(policy)` (capabilities.mjs:281,
routing.mjs:20, ladder.mjs:135, plan.mjs:118), so a project that sets both `policy.orchestrator`
and an explicit `policy.coordinators` would get a doc that misstates its actual exclusion list.
No writer sets `policy.orchestrator` yet, so this cannot trigger today; worth aligning when the
Settings-tab writer lands.

### N2 — Owner line prints the raw model without validation (note)

`resolveOwner` validates only that `agent` is a string; a profile with a missing or empty model
renders "— `codex` / ``" or "/ `undefined`" in the owner line. Cosmetic edge for malformed
`orchestratorProfiles` data.

### N3 — upsertOrchestrator now replaces via a function (note)

`text.replace(re, () => block)` is behavior-neutral today (the block contains no `$` sequences —
verified), but it correctly hardens against future block content containing `$&`/`$'` being
interpreted as replacement patterns. A deliberate, correct fix; just not called out in the
deliverable description.

## Unverified areas

- The Settings/dashboard flow that would write `policy.orchestrator` into a project's
  `docs/agents/fleet.json` — no such writer exists in this diff or the current tree, so the owner
  path is only exercised through fixtures and tests.
- Whether `agy` itself reads GEMINI.md as intended (runtime behavior of the consumer agent).
- Rendering of the new `GEMINI.md orchestrator` plan-change kind in the public dashboard.
- Latent sandbox sensitivity in other test files that import `context.mjs`/`scaffold.mjs`
  statically (they currently pass because they do not sandbox HOME/STATE).

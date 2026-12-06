# Review: ppo-t4-owner-apply — PPO T4: Apply carries project owner into fleet.json (explicit null clears), writes a Claude owner model to project settings, CLI orchestrator launch command

- Reviewer: opencode/opencode-go/glm-5.3-flash (independent)
- Base: `9ffec16d7a03a2a36e9f0cd8873b4cc8b2a44204`
- Head: `a35700a91427e63a89b4bb31269ce1c4e60033bd`
- Diff: `git diff 9ffec16d7a03a2a36e9f0cd8873b4cc8b2a44204 a35700a91427e63a89b4bb31269ce1c4e60033bd` (6 files: src/strategy.mjs, src/role-apply.mjs, src/cli.mjs, test/strategy.test.mjs, test/role-apply.test.mjs, test/orchestrator-launch.test.mjs)
- Verdict: **accept** (no blocking findings; 1 should-fix, 2 notes)

## What the diff does

1. `src/strategy.mjs` — `fleetJson` copies the project's `policy.orchestrator` /
   `policy.allowOwnerLane` into the generated fleet policy: a truthy string is written, an
   explicit `null` becomes an own `undefined` value (omitted from JSON but visible to
   `Object.hasOwn`, which `mergeFleet` uses to distinguish "clear" from "absent → preserve"),
   and a non-true `allowOwnerLane` boolean clears the same way. `mergeFleet` now resolves
   owner/allowOwnerLane from generated-vs-old per that contract (absent preserves the old
   value, explicit null clears) and drops the two now-duplicated preservation branches at the
   end. `buildPlan` attaches the resolved `ownerProfile`/`projectDir` to a fleet.json change,
   or, when the fleet is already byte-identical but an owner is selected, emits a
   `kind: 'project owner'` reconcile change. `applyPlan` filters reconcile changes out of the
   provider apply, re-reads each owner-bearing file to confirm it still matches the planned
   content (staleness guard), resolves the profile against `loadRoles()`, and calls
   `applyProjectOwner`; failures land in `result.errors` / `result.refused` and flip
   `applied` to false.
2. `src/role-apply.mjs` — `writeClaudeRole` gains an explicit `file` option (project
   settings.json): reads tolerate ENOENT, non-object JSON is refused, the write is skipped
   when the rendered content is byte-identical, and a failed tmp-write now cleans its temp
   file. `applyProjectOwner(projectDir, owner)` skips launch-flag agents (codex/agy), refuses
   a symlinked `.claude` directory or a non-regular settings file, and otherwise delegates to
   `writeClaudeRole` with the profile's model/effort/fallback. `orchestratorLaunchCommand`
   maps agent → model flag (claude: none, codex: `-m`, agy: `--model`), requires a model when
   a flag exists, and emits a `cd <quoted dir> && A2M_ORCHESTRATOR_AGENT=<agent> <agent> [-m|--model <quoted model>]` one-liner.
3. `src/cli.mjs` — new `orchestrator <project>` command: resolves the project from
   `scanProjectInventory()`, requires a parseable fleet.json with a `lanes` array, resolves
   the owner profile (falling back to `defaultOrchestratorProfile` when fleet.json sets no
   owner), and prints `Profile: <name>` plus the launch command; unknown project/profile and
   unsupported agents exit 2 with a message.
4. Tests: a select → preserve-on-model-change → clear → byte-identical repeat → unresolved-profile
   strategy scenario; explicit-path write with 600 backup; `applyProjectOwner` skip/write/global-untouched/ENOTDIR/symlink cases; and a
   spawned-CLI test covering the happy path, quoting, unknown project and unknown profile.

## Checks performed

- Full diff read; every hunk traced against its surrounding code (`mergeFleet` callers in
  `strategy.mjs`, `scaffold.mjs`, and the test suite; `applyProviders`' drift/backup
  semantics; `pruneRemovedAfterApply`; `redactPlan`; the CLI `plan`/`apply` paths).
- Owner-clear contract traced end to end: `fleetJson` writes an own `undefined` for explicit
  `null` → `mergeFleet` sees `Object.hasOwn(generatedPolicy, key)` true and does not preserve
  the old value → JSON.stringify omits the key → the clear test asserts the key is gone, a
  600-mode backup holds the pre-clear bytes, and a repeat apply is byte-identical. Absent
  (undefined) in the strategy preserves an existing owner, which the reconcile path then
  re-applies (test: model-only profile change updates project settings while fleet.json stays
  byte-identical).
- `applyPlan` staleness guard verified for both change kinds: a written fleet.json is
  re-read and compared to `c.after`; a reconcile change compares to `before`. Refusals and
  owner errors both flip `applied` and surface file+reason/error.
- `writeClaudeRole` behavior-change audit: the implicit (`home`) path keeps its previous
  always-write semantics (condition `!explicitFile || next !== raw`), so existing callers
  (`applyRole`, `writeClaudeModel`, server role-apply routes) are unaffected; the
  explicit path adds ENOENT tolerance, the object-shape guard, byte-identical skip, and temp
  cleanup on failure. Existing role-apply tests still pass.
- `applyProjectOwner` safety checks read carefully: `.claude` symlink and non-regular
  settings file are refused before any write; global `~/.claude/settings.json` is asserted
  untouched, and no backup lands in the global directory.
- `orchestratorLaunchCommand`'s agent set ({claude, codex, agy}) cross-checked against
  `ORCHESTRATOR_RUNTIMES` in `src/role-capabilities.mjs` — exactly the agents
  `validateOrchestratorProfile` accepts, so an unknown agent cannot reach the command through
  a validated roles file; `A2M_ORCHESTRATOR_AGENT=<agent>` is interpolated from a validated
  key, and dir/model go through `shellQuote` (sweeps.mjs, POSIX single-quote escaping).
- CLI command verified against `scanProjectInventory()`'s yielded shape (`fleet`, `fleetPath`,
  `dir`) and `PROJECT_ROOTS` env handling used by its test; `path` and all new imports
  resolve (no circular-import issue between role-apply → sweeps).
- Consumed change shapes checked downstream: `pruneRemovedAfterApply` only reads
  `kind: 'fleet.json'`, `redactPlan` spreads new fields (profile name and project dir carry
  no secrets), and `provider-apply` sees the reconcile changes filtered out.
- `node --check src/strategy.mjs src/role-apply.mjs src/cli.mjs` — all pass.
- `node --test test/strategy.test.mjs test/role-apply.test.mjs test/orchestrator-launch.test.mjs`
  — 41 tests, 0 failures.
- `npm test` — 2317 tests, 0 failures (~32 s).
- No project linter exists (no eslint config; scripts are Node entry points), so tests are the gate.

## Acceptance criteria

- **select-apply-clear-apply leaves no orchestrator in fleet.json** — met; covered by the
  strategy test (`policy().orchestrator` gone after clear apply, byte-identical on repeat).
- **claude owner writes project .claude/settings.json with backup, global untouched** — met;
  settings content asserted, explicit-path backup asserted (600 mode), global settings and
  directory listing asserted untouched.
- **launch command per agent, quoted paths** — met; claude/codex/agy commands, quoted dir and
  model asserted, plus CLI happy/error paths via spawned process.
- **no-owner project byte-identical** — met; an owner-less project gains neither key
  (`fleetJson` sets nothing, `mergeFleet` preserves only what existed), and the
  post-clear repeat apply is byte-identical; the broader apply-determinism tests
  (T12, lane reconciliation, coordinator policy) still pass unchanged.
- **npm test green** — met (2317/2317).

## Findings

### S1 — Apply's new write target and the `orchestrator` CLI command are missing from README/GUIDE (should-fix)

Apply now also writes `<project>/.claude/settings.json` when a project selects a Claude
owner, and `node src/cli.mjs orchestrator <project>` is a new external command, but
README.md's "What it writes" list (item 4, line 282 area) still describes Apply as writing
only fleet.json per project, and GUIDE.md has no mention of the new command. The repo's
standing rule ("Keep the docs honest") asks behavior changes to update README.md/GUIDE.md.
None of the task's listed files include docs, so this is a follow-up, not a blocker.

### N1 — Clearing an owner leaves the last owner's model pinned in project settings (note)

When `orchestrator: null` clears the owner, only fleet.json is cleaned; the project's
`.claude/settings.json` keeps the previous profile's `model`/`effortLevel`/`fallbackModel`
forever, so any Claude session started in that project still runs the stale pinned model.
There is no obvious restore target (Apply never owned the pre-owner values), and the test
encodes leave-as-is as intended, so this is a documented design tradeoff worth an operator
note in the docs rather than a code change.

### N2 — Reconcile-only owner changes show as identical-content file changes in the plan preview (note)

With an owner selected and fleet.json already correct, `buildPlan` emits a
`kind: 'project owner'` change with `after === before`; `node src/cli.mjs plan` prints
`[project owner] <fleet.json>` with equal line counts and counts it in "would change",
even though fleet.json bytes never change. Cosmetic; the change does correspond to a real
settings reconcile.

## Unverified areas

- `node src/cli.mjs orchestrator` was exercised only through the spawned-process test with
  fixture roots/roles; I did not run it against a real scanned project on this machine.
- The server routes that call `buildPlan`/`applyPlan` with filtered change sets
  (`src/server.mjs` /api plan/apply) were reviewed by reading, not executed end to end.
- Rename-based atomic write behavior on platforms other than Linux (permissions, rename
  over an open file) is untested here; the repo targets this Linux host.

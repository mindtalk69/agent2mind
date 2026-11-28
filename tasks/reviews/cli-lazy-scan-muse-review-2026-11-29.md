# Review: cli-lazy-scan (codex, head 2e44631 over base bac6d5a)

Reviewer: muse · date: 2026-11-29 · type: independent review (read-only; only the two report files written)
Brief: `tasks/agent-codex-cli-lazy-scan.md` (goal: make the CLI scan lazy — memoised getter, scan-free commands never call `scanAll`)
Direction checked: AGENTS.md "Current direction" rule 10 (karpathy-guidelines: think first, simplicity, surgical changes, verify).

## Verdict: accept

No blocking findings. The diff implements exactly the two brief scope items, the new test covers the
brief's acceptance cases (scan-free commands succeed with scans disabled; `scan --json` still works),
and the full suite is green except one known-flaky timing test that passes in isolation and is
unrelated to this diff.

## What was reviewed

`git diff bac6d5a 2e44631` touches exactly two files (143 insertions, 25 deletions), both in the
brief's Files list:

- [src/cli.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-cli-lazy-scan/src/cli.mjs)
- [test/cli-lazy-scan.test.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-cli-lazy-scan/test/cli-lazy-scan.test.mjs) (new file)

No other files touched — command output unchanged by construction (see below). The gate-push scope
flag on the new test file is the known `(new file)` false positive noted by the lead: the file is
explicitly in the brief's Files list.

## Brief item 1 — lazy memoised scan: done, confirmed

Module-level `const scan = scanAll()` / `health` / `strategy` (eager for every command) is replaced by
([src/cli.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-cli-lazy-scan/src/cli.mjs:56)):

```js
let cachedScan;
const getScan = () => (cachedScan ??= scanAll());
let cachedStrategy;
const getStrategy = () => (cachedStrategy ??= S.loadStrategy(getScan()));
function getHealth() { /* parses routing logs from getScan().projects, fleetHealth(rows) */ }
```

Every former use of the module-level `scan`/`strategy`/`health` now goes through the getters — verified
by grepping all bare references: the only remaining bare `scan`/`strategy` identifiers are function
parameters and block-local `const scan = getScan()` / `const strategy = getStrategy()` bindings whose
values are identical to the old eager ones (same `scanAll()` result object, same `S.loadStrategy(scan)`
call, same routing-log parse + `fleetHealth`). `scan` and `lane` each call `getScan()` once into a
local; `export` calls each getter once. `getStrategy()` implies at most one `scanAll()` per process,
and `??=` guarantees a single scan even when several getters fire (e.g. `export` with limit 1 in the
new test proves single-scan reuse).

## Brief item 2 — scan-free commands never scan: done, confirmed

Commands whose paths contain no `getScan`/`getStrategy`/`getHealth` call (verified by reading every
`if (cmd === ...)` block):

- `hermes`, `claude-hooks` — exit via early dynamic import before the getters are even defined (lines 51–55).
- `key` (all subcommands: `aa`, `show`, `set`, `rm`) — vault/file only, exits in-block.
- `coordinate`, `coordination` — coordination store only.
- `stacks` — prints a constant.
- `provider add|key|test` — registry/vault only (`provider list|show` scans, `remove|bind|env` scan via `getStrategy()`, same values as before).
- `workplan list|show|draft|prepare|submit|review|authorize|task-review|accept-task|amend|cancel|accept|skill` — `fleetFor()` (the only workplan scan site) is called solely from `validate`, `gate`, `mark-dispatched`; `list` exits without touching it.
- `assign --complete` — exits before `getScan()`; unknown command / `--help` falls through to usage with no getter call.
- `audit` with a directory argument (or none) — `path.basename(arg) === arg` is false for paths, so no `getScan()`; only a bare project *name* triggers the lookup. The new test asserts `audit --json` and `audit <dir> --json` pass with the scan limit at 0 (any `scanAll` throws).

Empirical backing: the new test instruments `src/scan.mjs` via a module loader so `scanAll()` throws
past `A2M_TEST_SCAN_LIMIT`, then runs the CLI in a fixture env — `--help`, `workplan list --json`,
`provider key show`, and directory-form `audit --json` all succeed with limit 0, while `scan --json`
and `export` succeed with limit 1.

## Lead-note checks

- **Every former module-level use goes through the getters** — confirmed (see item 1). `readLaneRunEvidence`
  ([src/cli.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-cli-lazy-scan/src/cli.mjs:35)) still
  receives and forwards `scan`, but its caller is the `lane` handler's local `const scan = getScan()`
  (line 159), so the `lane` evidence path is unchanged.
- **Audit no longer passes `scan`; home fallback identical** — `runFleetAudit({ projectRoot, since,
  refreshCredits })` omits `scan`, and inside
  [src/audit-schedule.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-cli-lazy-scan/src/audit-schedule.mjs:48)
  the only use is `home: scan?.home ?? P.HOME`. `scanAll()` sets `home: P.HOME`
  ([src/scan.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-cli-lazy-scan/src/scan.mjs:555),
  `P.HOME` from `AGENT2MIND_AGENT_HOME || HOME || homedir()`), so the fallback is byte-identical to the
  old passed-in value. With empty lanes the home is not read at all (no `loadRuns` calls).
- **Output of plan/apply/lane/audit unchanged** — `plan`/`apply` call `S.buildPlan(getStrategy(), getScan(),
  ...)` with the same objects; `lane` resolves the project from the same scan list (`(scan.projects || [])`
  guard retained); `audit` name→dir resolution preserves old semantics (bare name looked up, else
  `path.resolve(arg)`; unknown bare name falls back to `path.resolve(arg)` exactly as before). No output
  formatting line was touched.

## Karpathy-guidelines (rule 10)

- Simplicity: two getters + one small function, no new dependency, no new abstraction; the audit
  directory-skip is one `basename` guard where the brief told it to live.
- Surgical: every changed line traces to the two scope items; the `bootstrap --all`/`policy --all` `persisted`
  tweaks only avoid the getter when `--all` is off (the loop still resolves identically), and the
  `policy` loop's inner `const strategy = getStrategy()` re-reads the memoised value (zero behaviour impact).
- Goal-driven: the new test fails first without the fix (any scan throws at limit 0) and passes with it.

## Findings

### N1 (note) — `audit` name lookup drops the `(scan.projects || [])` guard — [src/cli.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-cli-lazy-scan/src/cli.mjs:232)

Scenario: `getScan().projects.find(...)` with no `|| []` fallback (the `lane` handler kept its guard at
line 162). If `scanAll()` ever returned a scan without a `projects` array this would throw instead of
resolving the arg as a path. In practice `scanProjects()` always returns an array
([src/scan.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-cli-lazy-scan/src/scan.mjs:389),
sorted at line 435, and both `scanAll` variants always include it (lines 563, 597) — and `assign`
(line 345) already used the unguarded form before this diff — so no action needed. Recording only so the
asymmetry is explicit.

### N2 (note) — `getHealth()` is not memoised — [src/cli.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-cli-lazy-scan/src/cli.mjs:61)

Scenario: a future command calling `getHealth()` twice would re-read every `ROUTING-LOG.md` and recompute
`fleetHealth`. Today `scan` and `export` are the only callers and each calls it once, so cost is identical
to the old module-level computation. Deliberately not raised above note: memoising health would add stale
state for zero current saving.

## Checks performed

- `node --check src/cli.mjs` — pass.
- `node --test test/cli-lazy-scan.test.mjs` — 4/4 pass (scan-free commands at limit 0; name-vs-directory
  audit; `scan --json` output shape incl. `failures: none`; single-scan `export`).
- `npm test` — 1345/1346 pass; the single failure is `test/scan-async.test.mjs` "server stays responsive
  during cold/refresh scans" (`cold cheap route waited for a child process`), which passes 6/6 in
  isolation — a known flaky timing test (the base commit message itself calls scan-async flaky) in the
  server scan path this diff does not touch.
- `git diff bac6d5a 2e44631 --stat/--name-only` — only `src/cli.mjs` + `test/cli-lazy-scan.test.mjs`,
  matching the brief's Files list; no implementation file beyond `src/cli.mjs`.
- Source reads: all `if (cmd === ...)` blocks mapped to getter usage (scan-free list above); `scan.mjs:555`
  `home: P.HOME` + `paths.mjs` HOME definition proving the audit fallback; `readLaneRunEvidence` still
  receiving scan via the `lane` local; `workplan` `fleetFor` call sites (lines 587/634/644 only).

## Areas not verified

- Wall-clock savings on a real slow-scan host: no such host exists in this worktree and external
  network/hosts are out of bounds; covered instead by the instrumented-loader test (scan limit 0).
- Empirical scan-freedom of every listed command: the test covers `--help`, `workplan list`, `provider key
  show`, directory-form `audit`; the remaining commands (`key`, `coordinate`, `stacks`, other `workplan`
  actions, `provider add|test`) are verified by code reading only — none of their paths reference the getters.
- `gate-push` was not re-run here (no brief artefact under `/srv/orca/briefs/` in this worktree and no push
  is involved); scope-equivalence to the brief's Files list is established via `git diff --name-only`.

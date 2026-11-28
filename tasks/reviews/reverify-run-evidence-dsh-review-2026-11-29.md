# Independent review — re-verify a lane from run evidence (T10d part c)

- Task: `reverify-run-evidence`
- Branch: `agent/codex/reverify-run-evidence`, base `5f20fa3`, head `8901bf6`.
  `git merge-base --is-ancestor 5f20fa3 8901bf6` succeeds, `git rev-parse 8901bf6^` is
  `5f20fa38d1a7e2ae8ef8f4eb972fb72efbb275a4`, and `git log 5f20fa3..8901bf6` is the single commit
  `8901bf6`.
- Brief: `tasks/agent-codex-reverify-run-evidence.md` (committed on `5f20fa3`).
- Guidance: `AGENTS.md` "Current direction" rule 10 (karpathy-guidelines) and
  `.agents/skills/karpathy-guidelines/SKILL.md`, read in full.
- Reviewer: `dsh/deepseek-flash`, 2026-11-29. dsh replaced codebuddy (429 plan limit).
- Verdict: **accept** — the brief's in-scope behaviour is implemented and covered, the dry proof
  matches the lead's, and both gate-push escalations are confirmed false positives. Three
  non-blocking notes (N1–N3) are recorded; none is a correctness defect in the requested flow.

## What was reviewed

`git diff --stat 5f20fa3 8901bf6` is 3 files, +208/−7: `src/cli.mjs` (+42/−5), `src/lane.mjs`
(+23/−2), `test/lane-reverify.test.mjs` (new, +143). `git diff --name-status` is exactly
`M src/cli.mjs`, `M src/lane.mjs`, `A test/lane-reverify.test.mjs`, all inside the brief's `Files:`
allowlist. `git diff --check` is clean; the diff for `package.json`, `package-lock.json` and `data/`
is empty, so there is no dependency, generated-data or adjacent-module change.

The diff was read with its surrounding code: the new `readLaneRunEvidence` helper
(`src/cli.mjs:35-47`), the `lane` command's `--reverify` block (`src/cli.mjs:164-195`),
`pinRunEvidence` (`src/lane.mjs:108-127`), `validateLane` and its unadvertised-model check
(`src/lane.mjs:170-233`, change at `:221`), `runFleetAudit` (`src/audit-schedule.mjs:24-70`),
`dispatchRuns` and the real run shape (`src/fleet-audit.mjs:164-185`), `readProviderCredits`
(`src/provider-credit.mjs:91`), the registry reader (`src/capability-registry.mjs:248-260`), the
existing `lane` tests (`test/lane.test.mjs:138-143`), and the whole new test file. This review
edited no implementation file; the only writes are the two required report files.

## Brief acceptance criteria — result

| Criterion | Result | Evidence |
|---|---|---|
| `pinRunEvidence` newest `lane.agent` run with `used === lane.model` and `at >= flagsChangedAt`, else `null` | **met** | `src/lane.mjs:108-127`; cutoff is inclusive (`at >= newest`, `:116`), newest matched timestamp is advanced at `:123`; non-finite timestamps are skipped. Unit test at `test/lane-reverify.test.mjs:15-30` covers newer match, exact-cutoff match, older-than-cutoff refusal and no-cutoff. |
| `lane --reverify`: unadvertised pin + matching run after the flag change keeps the pin, sets `verifiedAt`/`verifiedBy`, deletes `staleReason`, backs up and writes, prints the message | **met** | `src/cli.mjs:171-193`; test `test/lane-reverify.test.mjs:93-107` asserts status 0, stdout `verified from run evidence: agent-copilot-fixture <at> used mai-code-2`, `model` kept, `verifiedBy` set, `staleReason` gone, exactly one backup whose content equals the original. |
| Same but run predates `flagsChangedAt` → exit 2 with the specified message, file unchanged | **met** | `src/cli.mjs:172-176`; test `:109-116` asserts status 2, the exact stderr line, unchanged file and zero backups. The exit happens before `backupFile` (`:184`) and `writeFileSync` (`:189`). |
| No flag for the pin → old behaviour | **met** | `src/cli.mjs:171` requires the pin in `--model`/`-m`; test `:118-125` (flags `--model fusion`) saves the configured `fusion`. |
| Advertised pin → old behaviour | **met** | `src/cli.mjs:171` skips the evidence branch when `observed.advertised` contains the pin; test `:127-134` saves the pin with no `verifiedBy`. |
| Dry proof on the real agent2mind copilot lane with real `dispatchRuns`, no real `--reverify` | **met (reproduced by this review)** | See the dry proof below: `agent-copilot-store-cache-fix` / `2026-11-28T10:38:51.677Z` / `mai-code-2`, after `flagsChangedAt` `2026-11-28T10:37:13.691Z`. No real `fleet.json` was written. |
| `node --check` on changed files; `npm test` green | **met** | `node --check src/cli.mjs`, `src/lane.mjs` and `test/lane-reverify.test.mjs` pass; targeted 6/6; full suite 1307/1307 twice. |

## Dry proof (real data, read-only)

Run with the real `src/audit-schedule.mjs`/`src/fleet-audit.mjs` on this checkout
(`projectRoot` = the agent2mind checkout, `P.HOME` = `/home/orca`,
`P.ENV_FILE` = `/home/orca/.config/agent2mind/env.sh`), injecting only `readFleet` narrowed to the
copilot lane and capturing `dispatchRuns`:

```text
flagsChangedAt: 2026-11-28T10:37:13.691Z
runs: 6
  copilot agent-copilot-store-cache-fix  2026-11-28T10:38:51.677Z  modelsUsed {"mai-code-2":18}
  copilot agent-copilot-store-cache      2026-11-28T10:03:35.536Z  modelsUsed {"gpt-6.1-terra":16}
  copilot agent-copilot-review-verdict-fix 2026-11-28T07:30:45.002Z modelsUsed {"gpt-6-luna":12}
  copilot agent-copilot-review-verdict   2026-11-28T07:18:58.005Z  modelsUsed {"gpt-6-luna":12}
  copilot agent-copilot-decision-fallback-fix 2026-11-28T06:10:52.290Z modelsUsed {"gpt-6-luna":11}
  copilot agent-copilot-decision-fallback 2026-11-28T05:54:46.643Z  modelsUsed {"gpt-6-luna":11}
evidence: {"branch":"agent-copilot-store-cache-fix","at":"2026-11-28T10:38:51.677Z","used":"mai-code-2"}
```

This matches the lead's dry proof (to the millisecond in the underlying data). The real
`dispatchRuns` rows have no `used` field (`src/fleet-audit.mjs:182`), so the `modelsUsed` fallback in
`pinRunEvidence` (`src/lane.mjs:118-121`) is necessary; without it the evidence would be `null` and
the real `--reverify` would refuse. The dominant-model rule matches the audit's own `usedModel()`
(`src/fleet-audit.mjs:208-213`). The lane returned is after `flagsChangedAt`, so the copilot pin
`mai-code-2` is legitimately retained.

## Lead-note items — confirmation

1. **gate-push scope escalation is a false positive.** `gate-push -C . tasks/agent-codex-reverify-run-evidence.md 5f20fa3 8901bf6` returns
   `{"verdict":"escalate","failed":"scope,test_skipped","extra":"test/lane-reverify.test.mjs"}`.
   The brief's `Files:` line is `- test/lane-reverify.test.mjs (new file)`. gate-push's `awk` claims
   the literal string `test/lane-reverify.test.mjs (new file)` (it does not strip the parenthetical
   annotation), so `grep -vxF` against the real diff path `test/lane-reverify.test.mjs` reports it as
   extra. The actual diff contains exactly the three files the brief lists; the new test file is not
   out of scope.
2. **gate-push `test_skipped` is a false positive.** gate-push's skip regex includes the unbounded
   alternation `xit\(`, which matches the `exit(` inside `process.exit(2)` on the two added lines at
   `src/cli.mjs:175` and `:182`. The new test file contains no `.skip(`, `.only(`, `xit(`,
   `xdescribe(`, `todo:` or `skip:` (grep returns none), and both full-suite runs report
   `skipped 0, todo 0`. There is no skipped test in this diff.
3. **Full suite / known flake.** I ran `npm test` twice and both runs were **1307 tests, 1307 pass,
   0 fail, 0 cancelled, 0 skipped, 0 todo** (≈19 s each). `node --test test/scan-async.test.mjs`
   alone is **6/6 pass** (≈5.1 s). I did not reproduce the lead's 1306/1307 failure; my runs are
   consistent with a load-sensitive timing test but do not independently prove the failure mode.
   The targeted `node --test test/lane-reverify.test.mjs` is **6/6 pass** (≈2.2 s).

## Findings

### N1 (note) — the run evidence is accepted only during `--reverify`; a later plain `lane` check still blocks

File: `src/cli.mjs:199` (with the write at `src/cli.mjs:187` and the acceptance at
`src/lane.mjs:221`)

`validateLane` now accepts an unadvertised model only when the caller passes an in-memory
`runEvidence` object (`src/lane.mjs:221`), and the CLI does that only inside the `--reverify` block
(`src/cli.mjs:199`). The persisted `verifiedBy` written at `src/cli.mjs:187` is not read by any code
(`grep` finds only that writer plus the tests), and the `--json` lane view does not expose it.
Concrete scenario, reproduced on a temp fixture with a fake copilot that advertises only `fusion`
and a matching run after the flag change:

1. `node src/cli.mjs lane <tmp> --lane core --agent copilot --reverify` → exit 0, saves
   `model: mai-code-2`, `verifiedBy: run agent-copilot-fixture <at>`, `verifiedAt` now.
2. `node src/cli.mjs lane <tmp> --lane core --agent copilot` (no `--reverify`) → exit 2 with
   `copilot does not advertise model "mai-code-2" (available: fusion)`.

So the re-verification is recorded but a later read-only validation still calls the lane blocked.
The `--reverify` invocation and the fleet audit are unaffected (the audit sees the fresh
`verifiedAt` and the last run's `used === pin`), and the brief did not require the plain `lane`
path to re-read run history, so this is an inspection-consistency note rather than a blocking
defect. A future fix would need a cheap way for `validateLane` to consult the persisted evidence
(e.g. structured evidence rather than the free-form `verifiedBy` string).

### N2 (note) — the `--model=<pin>` / `-m=<pin>` form is not recognized and silently falls back

File: `src/cli.mjs:170` (with `src/fleet-audit.mjs:203`)

The inline matcher `/(?:^|\s)(?:--model|-m)\s+.../` requires whitespace after the flag. It handles
`--model mai-code-2`, `-m mai-code-2`, `--model "mai-code-2"` and `-m 'mai-code-2'` (verified both
with the regex and end-to-end on a temp fixture). It does **not** match `--model=mai-code-2` or
`-m=mai-code-2`. Concrete scenario: a lane with `flags: "--model=mai-code-2"` and an unadvertised
pin — the evidence branch is skipped, `laneRunModel` returns the configured `fusion`, and
`--reverify` writes `model: fusion` and drops the operator pin, which is exactly the bug this task
fixes. The audit's `flagsEnforcePin` (`src/fleet-audit.mjs:203`) does accept `=`, so the two places
disagree on what "the flags pass the pin" means. No lane in `docs/agents/fleet.json` currently uses
the `=` form (all 10 use space-separated flags), so this is latent; the brief specified the
space-separated form, so it is not blocking.

### N3 (note) — `verifiedBy` is left stale when a lane is later re-verified by advertisement or by the no-pin path

File: `src/cli.mjs:187`

`verifiedBy` is set only when `runEvidence` is truthy (`src/cli.mjs:187`) and is never deleted.
Concrete scenario, reproduced on a temp fixture: a lane record already has
`verifiedBy: "run old-branch 2026-01-01T00:00:00.000Z"`; the agent then advertises the pin and
`lane --reverify` runs. The advertised-pin path writes a new `verifiedAt` but leaves the old
`verifiedBy`, so the record claims the new verification came from a run that predates it. The
same happens on the no-pin path (the model is written, `verifiedAt` is refreshed, `verifiedBy`
stays). The brief says the advertised and no-pin paths stay as today, but `verifiedBy` is a field
this diff introduces, so clearing it when the evidence path is not taken is a one-line hygiene fix;
non-blocking.

## Checks performed (observed output)

1. Scope: `git diff --stat 5f20fa3 8901bf6` → 3 files, +208/−7; `git diff --name-status` → only
   `M src/cli.mjs`, `M src/lane.mjs`, `A test/lane-reverify.test.mjs`; `git diff --check` → clean;
   `git diff 5f20fa3 8901bf6 -- package.json package-lock.json data` → empty; no new dependency.
2. Ancestry: `git merge-base --is-ancestor 5f20fa3 8901bf6` → success; `git rev-parse 8901bf6^` →
   `5f20fa38d1a7e2ae8ef8f4eb972fb72efbb275a4`; `git log 5f20fa3..8901bf6` → one commit.
3. Syntax: `node --check src/cli.mjs && node --check src/lane.mjs` → pass;
   `node --check test/lane-reverify.test.mjs` → pass.
4. Targeted tests: `node --test test/lane-reverify.test.mjs` → **6 tests, 6 pass, 0 fail, 0
   cancelled, 0 skipped, 0 todo** (≈2.2 s).
5. Full suite: `npm test` → **1307 tests, 1307 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo**
   (≈19.0 s), run twice with the same result. `node --test test/scan-async.test.mjs` → **6/6 pass**
   (≈5.1 s).
6. Dry proof: reproduced the lead's result exactly (see above) with the real `dispatchRuns`; no
   `--reverify` was run against the real `fleet.json`.
7. `readLaneRunEvidence` side effects: the helper calls `runFleetAudit({ projectRoot, scan, deps })`
   without `refreshCredits`, so `refreshCredits` is `false` and the credit path is
   `readProviderCredits` only (`src/provider-credit.mjs:91`) — a cache read, no refresh and no
   network. `registrySnapshot()` uses `createRegistryStore().current()`, which only reads
   `current.json`/`snapshot-*.json` (`src/capability-registry.mjs:259`; the `write` helper is used
   only by `commit`/`supersede`); `capabilitiesSnapshot` reads `data/capabilities.json`;
   `fs.statSync(P.ENV_FILE)` reads the env-file mtime. There is no `fs.write*` on this path. The
   only writes in the command remain `backupFile` + the fleet write in the `--reverify` block, and
   the evidence-missing path exits before both.
8. Fleet narrowing: `deps.readFleet` returns `{ ...found, fleet: { ...found.fleet, lanes: [lane] } }`
   (`src/cli.mjs:37-44`), which preserves `found.fleet.updated`; `runFleetAudit` therefore still
   computes `flagsChangedAt = max(fleet.updated, env.sh mtime)` (`src/audit-schedule.mjs:50-54`)
   from the real project while loading only the one agent's runs.
9. `validateLane` acceptance: the unadvertised-model error at `src/lane.mjs:221` is suppressed only
   when `runEvidence?.used === model`; the CLI passes the object returned by `pinRunEvidence`
   (`src/cli.mjs:177,199`). Without the object (all other callers, `test/lane.test.mjs`) the old
   error is unchanged.
10. Advertised/no-pin paths: compared with the base block (`git show 5f20fa3:src/cli.mjs`); the
    model value, `verifiedAt`, `staleReason` deletion, backup and write are the same; tests 4–6
    assert the old outcomes. The only behavioural change is that a null `runModel` is now checked
    after the evidence attempt, so an unadvertised pin can be kept even when the agent's configured
    model is unknown; that is the requested evidence path, not a no-pin change.
11. Flag parsing: regex probe over `--model mai-code-2`, `-m mai-code-2`, `--model "mai-code-2"`,
    `-m 'mai-code-2'`, `--model fusion --yolo`, `--yolo --model mai-code-2` all return the pin;
    `--model=mai-code-2` returns none (N2). End-to-end temp-fixture runs with double and single
    quotes both exited 0 and kept the pin.
12. No write when evidence is missing: test `test/lane-reverify.test.mjs:109-116` asserts the file
    is byte-identical and there are no backups; code inspection confirms the `process.exit(2)` at
    `src/cli.mjs:175` precedes `backupFile` (`:184`) and the write (`:189`).
13. gate-push: `{"verdict":"escalate","failed":"scope,test_skipped","extra":"test/lane-reverify.test.mjs"}`;
    both causes reproduced and shown to be false positives (lead-note section above).
14. Karpathy/rule 10: the diff is surgical and confined to the brief's three files; no dependency,
    no adjacent refactor, no speculative abstraction (the helper is a single-use reuse of
    `runFleetAudit`, as the brief asked); the `modelsUsed` fallback is necessary for the real
    `dispatchRuns` shape and is explained by one comment; the new tests are direct regression tests
    for the four acceptance scenarios. No changed line falls outside the request.

## Areas not verified

- No real `--reverify` on the real `fleet.json` (forbidden by the brief); the real-path evidence is
  the dry proof above and the temp-fixture end-to-end runs.
- No live audit command or provider-credit refresh: no network and no provider key were used; the
  credit cache read is verified by code inspection, not by a real refresh.
- I did not reproduce the lead's 1306/1307 failure; both of my full runs passed 1307/1307, so the
  specific load-sensitive failure remains unobserved in this environment.
- No browser/dashboard exercise of the `lane` view; all observations are the CLI and JSON output.
- The 14-day default run window: `runFleetAudit` uses `dispatchRuns`' default 14-day history
  (`src/fleet-audit.mjs:14,19-24`). If `flagsChangedAt` is older than 14 days, a matching run older
  than the window is not considered, so the refusal message could overstate "no run since ...".
  This is consistent with the audit's own window and did not matter for the real copilot lane
  (flag change same day), but it is not exercised by the tests.
- Downstream consumption of `verifiedBy` (Apply/strategy merge) was not verified; `Apply` is
  disabled per `AGENTS.md`, and no code reads the field today.

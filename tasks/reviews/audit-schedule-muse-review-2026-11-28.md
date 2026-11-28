# Independent review: codex audit-schedule (T10c trigger part)

- task: audit-schedule
- base: `a48c1f0`, head: `f0e3bb2` (`agent/codex/audit-schedule`, 1 commit)
- brief: `tasks/agent-codex-audit-schedule.md` (on main)
- reviewer: muse
- date: 2026-11-28
- verdict: **accept** (no blocking findings)

## Scope reviewed

`git diff a48c1f0 f0e3bb2` touches exactly the 7 files the brief lists, nothing else:

- `src/audit-schedule.mjs` (new, 216 lines)
- `src/cli.mjs` (audit body moved into `runFleetAudit`, prints unchanged)
- `src/coordination.mjs` (`appendCoordinationInbox` export, +5 lines)
- `src/fleet-audit.mjs` (N4 unknown-credit field, `auditSummaryLine` extract)
- `src/server.mjs` (supervisor startup, +9 lines)
- `test/audit-schedule.test.mjs` (new, 152 lines)
- `test/fleet-audit.test.mjs` (N4 assertions)

Out-of-scope files (`src/provider-credit.mjs`, `src/openrouter.mjs`, `src/assessment.mjs`,
`src/capacity.mjs`, `src/capabilities.mjs`) have an empty diff. Verified with
`git diff a48c1f0 f0e3bb2 -- <those five files>` producing no output.

## Checks performed

1. `node --check` on all five source files: pass.
2. `node --test test/audit-schedule.test.mjs test/fleet-audit.test.mjs
   test/coordination.test.mjs`: 39/39 pass, 0 skipped.
3. `node src/cli.mjs audit agent2mind` (text) and `--json` (10 lanes, summary object):
   both exit 0. The moved body is line-faithful to the old `cli.mjs` audit block
   (same project resolution, registry snapshot, capabilities read, `dispatchRuns` loop,
   flag-time max, credit read/refresh, `auditFleet` args, same `--json`/Markdown printing).
   Parity subtlety checked: `runFleetAudit` calls `refresh({ now: stamp })` /
   `readCredits(undefined, { now: stamp })` with `stamp === undefined` in production, and both
   `refreshProviderCredits` ([src/provider-credit.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-audit-schedule/src/provider-credit.mjs:72))
   and `readProviderCredits` (`{ now = Date.now(), ... } = {}`) default `undefined` to
   `Date.now()`, so behavior is identical to the pre-move direct calls.
4. `npm test`: run 1 showed 1275 pass / 1 fail (failing test identity not captured, tail-only
   output); three consecutive reruns each show 1276 pass / 0 fail / 0 skipped. The single
   failure did not recur and the branch's own 39 tests pass consistently, so it reads as a
   flake, recorded under "Not verified" rather than as a finding.
5. `grep -ni "key|secret|token|vault|process.env"` on `src/audit-schedule.mjs`: the only hit
   is the `AGENT_BILLING` map-key variable (line 141). No provider key is read, logged, or
   printed; credit data flows only through `refreshProviderCredits` / `readProviderCredits`.
6. Credit-notice wording: the test asserts every posted `provider-credit` detail matches
   `!/\d|USD/` and the suite passes; template strings in `creditNotice`
   ([src/audit-schedule.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-audit-schedule/src/audit-schedule.mjs:95)) contain no balance interpolation by construction
   (only provider display name + agent-id list).
7. Permissions: the test asserts mode 600 on report file, state file, and inbox file, and mode
   700 on the report dir, and passes. `writePrivate` (tmp + rename, `wx`, 600; `mkdir 700`)
   mirrors the existing `provider-credit.mjs` pattern.
8. Failure isolation: the test forces a throwing `refreshProviderCredits` and a throwing
   `dispatchRuns` for one project and asserts the remaining audits still post
   (`good/info`, `stale/medium`, `blocked/high`); passes. `scheduleTick` also guards a
   throwing `scanAll` and per-provider status filtering (unknown statuses preserve last
   known state without posting).
9. `server.mjs` guard (line 381): `A2M_FLEET_AUDIT !== 'off' && !NODE_TEST_CONTEXT &&
   NODE_ENV !== 'test'`. Present and correct.
10. `scan.projects` carries `fleet.lanes`: corroborated on disk, 12 of 17 entries under
    `/home/orca/projects/` contain `docs/agents/fleet.json`, matching the lead's "12 projects
    audited". The schedule loop skips projects with empty/missing lanes.
11. Gate-push escalation (scope + test_skipped) confirmed as false positives:
    - scope: the diff's only two new files are exactly the two the brief marks `(new)`
      (`src/audit-schedule.mjs`, `test/audit-schedule.test.mjs`); all 7 changed files are in
      the brief's Files list.
    - test_skipped: `grep -n "only" test/audit-schedule.test.mjs` finds a single hit, the word
      "only" inside a test title (line 133, "refreshes only when requested"); there is no
      `.skip`, `.only(`, `test.skip`, or `todo` in the file.
12. Karpathy-guidelines (rule 10) read in full and applied: the change is surgical (only brief
    files, `auditSummaryLine` is a pure extract with identical output), simple (reuses
    `append`, `normalizeCoordinationEvent`/`recordCoordination`, the supervisor start/stop
    shape, and the tmp+rename write pattern; no new dependencies), and goal-driven (acceptance
    criteria each map to a named test).

## Findings

### N1 (note) — first tick does a full scan plus audits ~2.5 s after server start
`startAuditSchedule` ([src/audit-schedule.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-audit-schedule/src/audit-schedule.mjs:192))
fires `tick` on a 2500 ms warmup timer, exactly mirroring `startCoordinationSupervisor`
([src/coordination.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-audit-schedule/src/coordination.mjs:777)).
That shape is what the brief mandates, and the timer is `unref`'d with a no-overlap guard,
so it cannot block `server.mjs` listen or 7417 responses. Concrete scenario: on a host with
12 fleet projects, ~2.5 s after dashboard start the process runs one full `scanAllAsync` plus
up to 12 `runFleetAudit` passes and one provider credit refresh in the background. No action
required; flagging so the operator expects that startup-adjacent load. Not a reject reason
since the brief explicitly specifies this shape.

No blocking and no should-fix findings. The N4 `creditOf` change
([src/fleet-audit.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-audit-schedule/src/fleet-audit.mjs:248))
is exactly the brief's item 5 (`{ status: 'unknown', provider: null }`, Markdown cell stays
`—` via the new `lane.credit?.provider` guard), and the `buildLane` guard adjustments follow
necessarily from the field no longer being nullable.

## Checks not performed (unverified)

- Live dashboard run on 7417 (constraint: no servers on 7317/7417); the supervisor startup
  path in `server.mjs` is review-only, covered indirectly by `NODE_TEST_CONTEXT` guard
  inspection, not by execution.
- Real provider credit refresh against the network (constraint: no external network); only
  fake-dep paths exercised.
- Byte-identical CLI output against pre-move `main` code (the old block no longer exists at
  head); equivalence established by diff inspection plus the `now: undefined` default-argument
  check above, not by running both versions.
- Identity of the single flaky failure in the first `npm test` run (1275/1276); three reruns
  are fully green (1276/1276), but the original failing test name was not captured.

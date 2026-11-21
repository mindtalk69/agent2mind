# Review: P1b — capability freshness

Type: review

## Goal
Independently review branch `agent/codex/p1b-capability-freshness` (commit `be74eaa`, merged at `93694cd`) against the P1b brief. Report blocking findings, nonblocking suggestions, checks performed and unverified areas. Do not modify implementation files.

Base: `main` after P4a review fix (`8f673fc`)
Head: `agent/codex/p1b-capability-freshness` (`be74eaa`)
Implementer: codex / gpt-6.1-sol
Reviewer: agy / gemini-4-argon (different model family)

Files:
- src/plan.mjs
- src/cli.mjs
- src/capacity.mjs
- test/fleet-freshness.test.mjs

## What P1b had to deliver
- Compare `lane.model` against the live agent model from the scan and check `lane.verifiedAt` against the freshness window (default 14 days, overridable by `policy.freshnessDays`)
- Stale lane effects:
  - high-impact tasks: blocking finding naming the lane and the stale reason
  - routine tasks: advisory finding; assignment may proceed
- `node src/cli.mjs lane <project> --lane <name>` printing model, `verifiedAt`, live model, and stale reason without mutating on read
- Explicit re-verification flag (`--reverify`) writing `verifiedAt` and observed model into the project's `fleet.json` lane with a mode-600 backup

## How to verify
```bash
cd /home/orca/projects/.worktrees/providers-tooling-foundation
git diff 8f673fc...be74eaa
node --test test/fleet-freshness.test.mjs test/plan.test.mjs
```

## Specific questions
1. Does freshness evaluation reject missing, malformed, future-dated, and expired `verifiedAt` timestamps as well as model drift (`lane.model !== liveModel`)?
2. Does a stale lane block `high`-impact tasks while allowing `routine` tasks with an advisory finding?
3. Does `checkPlanDispatch` recheck live freshness at dispatch time so a model change after plan validation is caught?
4. Is `node src/cli.mjs lane <project> --lane <name>` strictly read-only unless `--reverify` is passed, and does `--reverify` create a mode-600 backup before updating `fleet.json`?
5. Was the out-of-scope `package-lock.json` removed before merge (`be74eaa`)?

## Scope boundary
In scope: only `src/plan.mjs`, `src/cli.mjs`, `src/capacity.mjs`, `test/fleet-freshness.test.mjs`. Anything else in `8f673fc...be74eaa` is a scope finding.

## Acceptance criteria for the review
- [ ] Findings labelled blocking/nonblocking with file and line
- [ ] Exact test command and real output included
- [ ] Unverified areas stated
- [ ] No implementation file modified

## Constraints
- Read-only: do not edit, commit or push anything

## Recorded review outcome (2026-11-21)
- **Reviewer:** `agy` (`gemini-4-argon`, independent session)
- **Outcome:** `accept` (0 blocking findings, 3 nonblocking observations)
- **Diff verified:** `git diff --stat 8f673fc...be74eaa` (`src/capacity.mjs` +15, `src/cli.mjs` +34/-3, `src/plan.mjs` +40/-11, `test/fleet-freshness.test.mjs` +90; generated `package-lock.json` dropped in `be74eaa`)
- **Tests verified:** `node --check src/plan.mjs src/cli.mjs src/capacity.mjs` (ok); `node --test test/fleet-freshness.test.mjs test/plan.test.mjs` (23/23 pass)
- **Nonblocking notes:**
  - `n1`: CLI uses `--reverify` for explicit re-verification (`src/cli.mjs:143`).
  - `n2`: `dispatchGate` `no-eligible-lane` message maps freshness reasons across all passed `workers` (`src/plan.mjs:870`), whereas `validatePlan` filters to capability-matched stale workers first.
  - `n3`: `fleetFor` falls back to `agent.model.value` when `lane.model` is omitted in `fleet.json` (`src/cli.mjs:452`), though missing/expired `verifiedAt` and `validatePlan` overlay still catch staleness.

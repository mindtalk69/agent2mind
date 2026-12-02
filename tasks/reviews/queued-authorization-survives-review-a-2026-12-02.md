# Independent review A — queued authorization survives / project capacity (HQ1)

- **Verdict:** accept (no blocking findings)
- **Reviewer:** codebuddy/hy3 (standalone review replacing one gate-held review; RG2 gap)
- **Base / head:** `2267a3b` / `14522a2`
- **Brief:** `tasks/queued-authorization-survives.md`
- **Method:** read brief, AGENTS.md "Current direction" (rules 9, 10, orchestrator contract §§2/6),
  `.agents/skills/karpathy-guidelines/SKILL.md`; inspected `git diff 2267a3b 14522a2` and full
  surrounding code at the head ref (the worktree itself is on the review branch, so code was read
  via `git show 14522a2:src/assessment.mjs`). No other review report for this revision was read.

## Checks performed

1. `git diff --stat 2267a3b 14522a2` — 2 files: `src/assessment.mjs` (+76/-15),
   `test/assessment-supervisor.test.mjs` (+92). Both are in the brief's `Files:` list.
2. `node --check src/assessment.mjs` at head — clean.
3. Focused tests at head (isolated `git archive` copy, no repo file touched):
   `node --test test/assessment-supervisor.test.mjs test/assessment.test.mjs`
   → **56 tests, 56 pass, 0 fail** (7284 ms).
4. Full suite at head: `npm test` → **1608 tests, 1608 pass, 0 fail** (47959 ms).
   Matches the lead's recorded counts.
5. Base-failure check: head's `test/assessment-supervisor.test.mjs` run against an isolated
   `2267a3b` tree → 17 tests, 13 pass, **4 fail**: the four new tests at positions 13–16.
   Detail: tests 13/14/15 fail in the shared `qualifiedOverride()` helper at
   `test/assessment-supervisor.test.mjs:273` (`namedAgent` is `undefined` on base — a field this
   change introduces); test 16 fails at its behavioral assertion (`state` actual `qualified`,
   expected `dispatched`) — the right reason for the capacity defect.
6. Extra empirical checks (temporary test file in the isolated head copy only, not in the repo):
   - Pre-change override with no `namedAgent`/`namedModel`: carries via `steps.local.proposed`
     fallback; dispatched with `carriedFromRun=1`, `overriddenBy=claude`, `note=orig-note`,
     `namedAgent=codex`, `namedModel=test-model`; JEV calls = 1.
   - Two consecutive availability reassessments: `carriedFromRun` 1 → 2, `via`, `overriddenBy`,
     `note`, `namedAgent` all preserved; JEV calls = 1.
7. `gate-push -C <repo> tasks/queued-authorization-survives.md 2267a3b 14522a2 --dry`
   → `{"verdict":"dry-ok","mode":"questions","asked":"tests","files":["src/assessment.mjs","test/assessment-supervisor.test.mjs"]}`.
   Offline scope/whitespace checks pass; the network-backed "tests" question was not sent (see Unverified).

## Answers to the lead questions

**1. Carry scope — clean.** `carriedVerification` (`src/assessment.mjs:797`) returns null unless
`pending.via === 'orchestrator-override'` and both `pending.namedAgent === proposed?.agent` and
`pending.namedModel === proposed?.model`. The supervisor builds `carry` only for the four availability
reasons and explicitly excludes `fleet assignment changed` (`src/assessment.mjs:1485-1498`).
Orchestrator `reassess` (`api.submit` at 1236), `retry`/`reassign` (1250) call `store.submit` without
`carry`, so they never set `pendingOverride`. `api.submit` (1072-1089) has no `carry` parameter.
`store.submit` creates `steps: {}` and sets `pendingOverride` only when `carry` is passed
(`src/assessment.mjs:329-338`); a later reassess therefore cannot inherit it from the previous
job's steps. A `via: 'policy'` job fails the `via === 'orchestrator-override'` guard.

**2. Chained carries / pre-change fallback — clean.** `carriedVerification` copies
`overriddenBy`, `note`, `namedAgent`, `namedModel` and `carriedFromRun: pending.fromRun`; the
supervisor sets `fromRun: job.run` on each carry, so `carriedFromRun` walks 1 → 2 → … across
chains (verified empirically above). `stage()` adds a fresh `at`
(`src/assessment.mjs:752-754`), satisfying the spec's "new at". Pre-change overrides without
`namedAgent`/`namedModel` fall back to `job.steps.local?.proposed?.agent/model` at
`src/assessment.mjs:1497-1498`; the qualified job always has `steps.local.proposed`, and the
fallback was verified to carry correctly. (No automated test for either — see N2.)

**3. Queue-path staging — needed; key consistent.** Staging `steps.jev` in the `queue` branch
(`src/assessment.mjs:866-868`) is what lets a carried job that is still `qualified` be carried
again: without it, a fresh reassessment job has `steps: {}` and the supervisor's `override` would
be undefined. The key there is computed with the same expression as the dispatch path
(`policyKey(t, local) + ':' + (provider ?? 'jev')`, lines 867 and 899). In the normal reassess flow
the staged key is not compared across runs at all — `store.submit` resets `steps`, so the dispatch
path recomputes the key from its post-evidence proposal and calls `carriedVerification` fresh.
On lease-resume within the same run, the two keys agree when the proposal is unchanged (same
`policyKey` inputs), and a changed proposal is rejected by the agent/model check. No mismatch.

**4. Project capacity — split is right.** `projectReadyLanes` (`src/assessment.mjs:465-492`)
excludes enabled/ready/dispatchable/model-available/project-policy facts (`capacity exhausted`,
`no model configured`, model unavailable/unknown, `excluded by project policy`, `not in the
machine scan`) while `recoveryExcluded`, routing-policy and missing-permission reasons remain
per-task `reasons`. This matches spec item 2 and AGENTS.md rule 9 (no fleet-wide cap; count
ready, dispatchable project lanes). `projectReadyLanes.length >= old readyLanes.length`, so
`maxConcurrent` can only stay equal or grow — never newly self-limit. `maxConcurrent` can be
larger than the number of lanes usable by a *particular* task type (e.g. a lane barred by that
type's routing policy is still counted), but the per-task shortlist is unchanged and its
"every eligible lane is busy" check still gates dispatch, so no job is over-dispatched (see N4).

**5. New tests on base — fail, with one caveat.** All four fail on `2267a3b`. Test 16 fails for
the intended behavioral reason. Tests 13–15 fail in the shared helper before reaching their
behavioral assertions because `namedAgent` is a new field (see N1).

## Findings

### N1 — note — `test/assessment-supervisor.test.mjs:273` — indirect "fails on main" for the three carry tests

Scenario: a CI check that reverts only the carry logic but keeps the `namedAgent` field on
`authorize` would still be caught by test 13's later assertions (`dispatched`,
`carriedFromRun`, `jev.calls === 1`), so the regression is covered. However, on the real base
`2267a3b` the three carry tests abort in `qualifiedOverride()` at the `namedAgent` assertion — a
field introduced by this patch — rather than at the behavior they claim to guard. Tests 14 and 15
are guard tests for the new "don't over-carry" behavior and would otherwise pass on base. Moving
the `namedAgent` assertion out of the shared helper (or into test 13 only) would make the
fails-on-main evidence point directly at the override-loss defect.

### N2 — note — `src/assessment.mjs:797` — chained carries and pre-change fallback have no automated coverage

Scenario: a future refactor drops `namedAgent: pending.namedAgent` from `carriedVerification` or
changes the `fromRun: job.run` fallback; every existing test still passes because no test performs
two consecutive availability reassessments or simulates an override written before this change.
This reviewer verified both paths empirically with a temporary harness (see checks 6), but the
suite itself does not lock them down.

### N3 — note — `src/assessment.mjs:801` — carried override is stamped with the *new* JEV key

Scenario: a job authorized under caps hash `H1` is carried on `model availability or capabilities
changed` to caps hash `H2`; `carriedVerification` writes the current `key` (which embeds
`local.capsHash`/`fleetHash`) onto a decision actually reviewed under `H1`. No policy cache entry
is written for carried overrides (the `store.writePolicy` call sits in the JEV-call branch that
is skipped), so this is not a reuse bug; it only means `steps.jev.key` no longer identifies the
exact evidence the Orchestrator override was based on. Intentional under spec item 1; recorded
for auditability.

### N4 — note — `src/assessment.mjs:492` — project limit may count lanes unusable by a specific task type

Scenario: a 3-lane project whose routing policy allows only lane B for `core`; `maxConcurrent`
will be 3 while only one `core` task can run at a time. Jobs queue via "every eligible lane is
busy" rather than being dispatched to an ineligible lane, so there is no correctness or
over-dispatch issue; this is the intended project-level fact per spec item 2 / AGENTS.md rule 9.

## Karpathy-guidelines check

- Simplicity/surgical: changes are confined to the two allowed files; no new dependency, no
  unrelated refactor. The `projectReason` helper and `carriedVerification` are local to the two
  defects.
- Think-before-coding: spec items 1 and 2 map one-to-one to code blocks; `fleet assignment
  changed` and `via: 'policy'` are explicitly excluded rather than assumed safe.
- Goal-driven: acceptance criteria have executable tests; focused and full suites are green on
  head and the four tests fail on base.

## Unverified

- `gate-push` stage 3 (the network-backed "tests" question) was not run: the task constraint
  forbids external network. Only the offline `--dry` stage was executed; the lead's recorded
  "gate-push accept" is taken as reported, not independently reproduced.
- Live `~/.config/agent2mind/assessments.jsonl` persistence and real JEV/provider behavior were
  not exercised (explicitly out of scope; all checks used the test store and stubs).
- No production `docs/agents/fleet.json` or live capability snapshot was consulted; project-capacity
  reasoning is from code and fixture data only.
- No test was added for the `assessment expired`, `model availability or capabilities changed`, or
  `capability evidence changed` carry reasons individually (only `capacity freed` is tested);
  the shared `availability` predicate was reviewed by inspection.

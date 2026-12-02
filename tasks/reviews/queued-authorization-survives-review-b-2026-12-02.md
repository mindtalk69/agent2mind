# Independent review B — HQ1 queued authorization survives

- Base: `2267a3b`
- Head: `14522a2`
- Brief: `tasks/queued-authorization-survives.md`
- Reviewer: `kimi/kimi-code/k3.1-pro`
- Verdict: **accept**

The implementation satisfies the authorization-carry and project-capacity requirements. I found no blocking correctness issue. One non-blocking test issue makes the new tests' failures on the base revision less diagnostic than they should be.

## Findings

### B1 — should-fix — the shared helper fails on the base before exercising override survival

`test/assessment-supervisor.test.mjs:273`

`qualifiedOverride` asserts that the pre-reassessment override already has `namedAgent`. That field is added by this head, so on `2267a3b` all three override tests stop at this helper assertion with `undefined !== 'codex'`. Consequently, the same-proposal test does not itself demonstrate the original failure (a new JEV escalation after capacity is freed), and the changed-agent/fleet-change tests fail during setup rather than passing as guards on the old implementation.

Concrete reproduction: run the four new tests against the base with only the test file from the head. All four fail, but the first three fail at line 273. Remove only that new metadata assertion in a temporary base copy and rerun: the same-proposal test reaches its target and fails with `awaiting-orchestrator !== dispatched`; the changed-agent and fleet-change tests pass; the capacity test still fails with `qualified !== dispatched`.

Move the `namedAgent` assertion out of the shared helper (for example, into a dedicated authorize-metadata assertion) so the shared setup is valid on both revisions and the regression test fails at the behavior it is intended to protect. This is non-blocking because the adjusted base run confirms the intended regression and the head implementation passed direct carry checks.

## Lead questions

1. **Carry scope is constrained correctly.** `store.submit` creates fresh `steps: {}` and adds `pendingOverride` only when its new `carry` argument is supplied (`src/assessment.mjs:309-338`). The sole producer is the supervisor's qualified-job reassessment path, gated on one of the four availability reasons and `via === 'orchestrator-override'` (`src/assessment.mjs:1484-1500`). `carriedVerification` then requires both the proposed agent and model to equal the override's named values (`src/assessment.mjs:797-808`). A fleet hash change does not set `carry`; Orchestrator `reassess`, `retry`, and `reassign` call the normal submit path without it (`src/assessment.mjs:1236-1258`). Policy reuse is excluded by the exact `via` check. A mismatched pending override is not copied into later manual reassessments and therefore cannot bypass a later JEV call.

2. **Chained carries preserve the authorization correctly.** Each availability resubmit takes `fromRun` from the immediately preceding qualified run, while `overriddenBy`, `note`, named agent/model, and the original JEV outcome are copied forward. `stage` supplies a fresh `at` (`src/assessment.mjs:751-755`). Three consecutive `assessment expired` carries passed in a targeted check: every run remained `qualified`, retained `via: 'orchestrator-override'` and the original actor/note, named the previous run in `carriedFromRun`, and made no additional JEV call. A simulated legacy override with both named fields removed successfully fell back to `steps.local.proposed` and dispatched without another JEV call (`src/assessment.mjs:1497-1498`).

3. **Queue staging is needed and key handling is consistent.** Without staging `steps.jev` before returning `qualified` (`src/assessment.mjs:866-869`), the next supervisor pass would have no override to carry into another availability-only run. Both queue and dispatch paths construct the key as `policyKey(t, local)` plus the configured assessor provider (`src/assessment.mjs:867,899`). The queue key describes the same current `local` object being staged. If a resumed eligible run has different post-evidence ranking, the `job.steps.jev.key === key` check rejects the stale step and the second carry guard revalidates the final proposal before reuse (`src/assessment.mjs:892-912`).

4. **The project/per-task capacity split matches the brief.** Missing scan entries, disabled/not-ready/non-dispatchable lanes, exhausted capacity, project-policy exclusion, missing models, and unavailable/unknown models mark a lane not project-ready (`src/assessment.mjs:462-490`). Recovery exclusions, routing-policy exclusions, and missing task permissions still affect only `ineligible` and the task shortlist. `maxConcurrent` uses `projectReadyLanes`, with the configured ceiling still applied (`src/assessment.mjs:531-534`). The resulting limit can intentionally exceed the number of lanes usable by one particular task; that cannot dispatch an ineligible lane because the shortlist, per-lane busy, workspace-conflict, and no-shortlist blocking checks remain unchanged. A lane unusable by every task type could still inflate a nominal project-wide count, but that follows the brief's project-fact definition and does not weaken dispatch eligibility.

5. **The four new tests do not all fail on the base for the right reason.** Unmodified, the result is 0/4 passing: the three override tests fail early at the new `namedAgent` helper assertion, and capacity fails at `qualified !== dispatched`. With only that helper assertion removed, the result is 2/4 passing: same-proposal and capacity fail for the intended reasons, while changed-agent and fleet-change pass. See B1.

## Checks performed

- Inspected the complete `git diff 2267a3b 14522a2`; only `src/assessment.mjs` and `test/assessment-supervisor.test.mjs` changed.
- `node --check src/assessment.mjs` on the archived head: pass.
- `node --test test/assessment-supervisor.test.mjs test/assessment.test.mjs` on the archived head: **56/56 pass, 0 fail**.
- `npm test` on the archived head: **1608/1608 pass, 0 fail**.
- Four new tests on the unmodified base implementation: **0/4 pass**, with the setup-masked failures described in B1.
- Four new tests on the base with only the line-273 metadata assertion removed: **2/4 pass**; the two expected regressions fail for their target reasons.
- Additional mocked head checks: **5/5 pass**, covering three chained carries, same-agent model change, explicit Orchestrator reassess, legacy named-field fallback, and policy non-carry.
- The lead reported gate-push `accept`; this review did not rerun gate-push.

## Unverified areas

- No live JEV call, real worker dispatch, or production fleet capacity was exercised; all dynamic authorization checks used the repository's mocked harness.
- Orchestrator `retry`/`reassign` non-carry was established by code inspection, not a new dynamic probe.
- Gate-push was not independently rerun.

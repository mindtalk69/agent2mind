# Review (read-only): assessment supervisor reassess-loop fix (high-impact core)

Type: review. You write only a verdict file under tasks/reviews/; do not edit implementation files.
Range: `dfcacf9..46a7734` on branch `agent/codex/assessment-reassess-loop-run-2` (codex wrote it). Brief: tasks/assessment-reassess-loop.md. Report: tasks/reports/assessment-reassess-loop.md.
Files: tasks/reviews/assessment-reassess-loop-review-2026-12-16.verdict.json
This code runs in the shared assessment supervisor for every project; judge it for correctness under concurrency and for what it could silently stop doing.

## Check
1. Root cause: the report says two supervisors with different `data/capabilities.json` snapshots (an opencode review worktree and the dashboard checkout) alternate on one qualified job, each seeing the other's `capabilitiesHash` as a change. Confirm from the evidence it cites, read-only; do not touch the live store.
2. Reassessment still happens when it should: fleet assignment change, registry version change, TTL expiry, capacity freed, the proposed agent/model becoming unavailable, an eligible-set change that alters the proposal, an operator named override (carry). Write or run a differential against main for each.
3. `store.submit(..., { expected })` uses object identity (`all.get(expected.id) !== expected`). `store.view()` returns the stored objects, `readAll()` may rebuild them when the journal file changes. Show whether this can make EVERY reassessment return duplicate:true under a busy shared journal (two processes appending), i.e. starve legitimate reassessments, and what the worst-case delay is.
4. Cooldown (5 min, `lastAvailabilityReassessedAt`) carried across runs: can it delay a legitimate availability reassessment that matters (the proposed lane went down) beyond what is acceptable? Is that case exempt?
5. `checkAvailability` recomputes `checkLocalEligibility` every tick once the cooldown passed while the hash differs; measure the per-tick cost with many qualified jobs.
6. One supervision report per wait state (`waitReportKey`, `previousWait`): confirm a real change (different state or different requires, or an escalation reason) still reports and a restart or a different supervisor does not lose the first report.
7. No change to verdict semantics, JEV policy, recovery budgets, dispatch authorization. Tests: re-run; the new tests fail on main (orchestrator saw 5 of 6 fail; judge the one that passes on main); full suite.

## Output
Verdict JSON: verdict accept|reject, findings (blocking/should-fix/note), checks performed, unverified areas.

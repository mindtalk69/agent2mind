# Review (read-only): supervisor reassess-loop fix round 1 (high-impact core)

Type: review. You write only a verdict file under tasks/reviews/; do not edit implementation files.
Range: `17ae19c..a02d636` on branch `agent/codex/assessment-reassess-loop-fix` (codex wrote it). Your previous verdict: tasks/reviews/assessment-reassess-loop-review-2026-12-16.verdict.json (reject: B1, B2, S1, S2, N1). Brief: tasks/assessment-reassess-loop-fix.md.
Files: tasks/reviews/assessment-reassess-loop-fix-agy-review-2026-12-16.verdict.json

## Re-run your own probes against this head
1. B1: proposed lane lost inside the 5-minute cooldown reassesses at once (O(1) snapshot test, then the full check); unrelated flapping still does not; a capacity waiter whose lanes all become blocked leaves `qualified`; a hidden runnable model that disappears without a hash change (`proposal-unconfirmed` key) is caught. Look for false negatives: a lane that is usable but not advertised (verified pin, runtime-only model) must not cause a reassessment storm, and one that is really gone must not be missed.
2. B2: a different escalation reason / proposal / JEV outcome on a re-held job reports and reaches the inbox; an identical one is suppressed once; `previousWait` never persists on the saved job. Try goose-vs-codex, a changed JEV probability only, and a changed summary only.
3. S1: queue-status job re-ranks and keeps `requires`. S2: value-based race check (`run`, `updatedAt`, `state`, id): survives a full journal reload between view() and submit(), and two racing ticks still produce exactly one reassessment record; look for a case where two supervisors both pass the check.
4. N1: the memo (job id plus capsHash, per record version): confirm per-tick cost at 10/50/200 jobs (report: steady divergent median 1.3 / 2.1 / 5.7 ms, first divergent tick 28 / 87 / 341 ms), memory growth, eviction when the job changes or leaves, and that alternating hashes from two supervisors do not defeat it.
5. Regression: reassessment still fires for fleet change, registry version change, TTL expiry, capacity freed, eligible-set change that alters the proposal, named override carry; verdict semantics, JEV policy, recovery budgets, dispatch authorization unchanged. Re-run the differential against main.
6. Tests: 14 new tests (orchestrator: 14/14; 8 fail on the previous head, 12 on main), 266 assessment tests, full suite 2901.

## Output
Verdict JSON: verdict accept|reject, findings (blocking/should-fix/note), checks performed, unverified areas.

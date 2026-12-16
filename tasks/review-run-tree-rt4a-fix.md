# Review (read-only): RT4a fix 1, re-check of the refresh cost blocker

Type: review. You write only a verdict file under tasks/reviews/; do not edit implementation files.
Range: `420e8c5..53e51c7` on branch `agent/codex/run-tree-rt4a-fix` (codex wrote it). Briefs: tasks/run-tree-rt4a-coordination-per-project.md, tasks/run-tree-rt4a-fix.md.
Earlier verdict (yours): tasks/reviews/run-tree-rt4a-agy-review-2026-12-16.verdict.json (B1 blocking, N1).
Files: tasks/reviews/run-tree-rt4a-fix-agy-review-2026-12-16.verdict.json

## Check
1. B1: re-run your read-only warm benchmark on the live logs. The author reports (7 pairs): fleet-only refresh inside the per-project TTL median 397 ms (main 468); refresh that also rebuilds 18 project summaries median 930 ms worst 1120 (main 447, original RT4a 1555). Reviewer-side spot check: 625-1212 ms, one 3074 ms outlier under load. Judge whether a ~0.9 s synchronous stall every 10 s (per-project TTL) is acceptable on this 1 s poll, and whether the first collection after the TTL (rebuild plus fleet window) can stack with a signature-change refresh. Say accept or what is still needed.
2. Equivalence, the main risk: `readCoordination` itself was refactored (`selectCoordinationWindow`, `readCoordinationWindows`). Confirm it returns exactly what main returned for the same inputs (ordering, ties on equal at/id, limit handling incl. Infinity and MAX_EVENTS, since/correlationId filters, shared/file overlap, duplicate ids) with a differential run against main's function on the live logs and on the test fixtures. The new `readCoordinationByProject` must equal per-project `readCoordination` for every project.
3. N1 closed: project discovery skips entries without an id and passes real warnings.
4. Tests: the new tests fail on main and on the first RT4a head (a19ca9c); re-run. Full suite.
5. Scope: only src/coordination.mjs, src/server.mjs, the two test files, report. Callers of readCoordination elsewhere (assessment.mjs, mcp/capabilities.mjs, cli.mjs, coordination.mjs supervise) unaffected.

## Output
Verdict JSON: verdict accept|reject, findings (blocking/should-fix/note), checks performed, unverified areas.

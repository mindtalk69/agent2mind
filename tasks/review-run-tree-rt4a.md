# Review (read-only): RT4a per-project coordination windows

Type: review. You write only a verdict file under tasks/reviews/; do not edit implementation files.
Range: `0121daa..a19ca9c` on branch `agent/codex/run-tree-rt4a-coordination-per-project` (codex wrote it). Brief: tasks/run-tree-rt4a-coordination-per-project.md.
Files: tasks/reviews/run-tree-rt4a-agy-review-2026-12-16.verdict.json

## Check
1. Correctness: `collectCoordinationEntry()` builds each project summary from that project's own latest 1000 events via `readCoordination({ project })`; project list from `listCoordinationProjects()`. Events without a project still pass every project filter; the fleet summary is unchanged. Look for projects missed by the index scan, double counting, mutated shared state.
2. Tests: the new tests (coordination-index, coordination-live-cache) must fail on main sources and pass on head. Re-run them.
3. Cost, the main question: the author measured the warm refresh at 455 ms before vs 1.6 s after on the 1.5 GB log (reviewer-side measurement: fleet 330-900 ms, per-project 870-1060 ms, 18 projects). The refresh runs synchronously on a log signature change or the 30 s TTL, and a noisy project appends often. Judge whether this is acceptable or needs a mitigation (per-project signature, lower per-project limit, lazy or stale-while-revalidate), and say which, with the evidence you ran. Do not edit code.
4. Scope: only src/server.mjs, src/coordination.mjs, tests, report. No change to event writing, deriveCoordination, the Run Tree model or view.

## Output
Verdict JSON: verdict accept|reject, findings (blocking/should-fix/note), checks performed, unverified areas.

# Review (read-only, real Chromium): RT4b fix 3 re-check

Type: review. You write only a verdict file under tasks/reviews/; do not edit implementation files.
Range: `826cc3e..9b64aad` on branch `agent/muse/run-tree-rt4b-fix3` (muse wrote it). Your previous verdict: tasks/reviews/run-tree-rt4b-agy-review-2026-12-16.verdict.json (reject: B1, S1, S2). Briefs: tasks/run-tree-rt4b-fix3.md,
tasks/run-tree-rt4b-agent-tree-style.md (operator rule: only worker cards move; orchestrator, Hermes, decision and reviewer cards stay).
Files: tasks/reviews/run-tree-rt4b-fix3-agy-review-2026-12-16.verdict.json
Harness: tasks/reports/run-tree-rt3/ and tasks/reports/run-tree-rt4b-repro/ (headless Chromium, playwright-core, synthetic /api/state, LIVE.applySnapshot).

## Re-run your own probes against this head
1. B1: on a fresh mount, real Tab key order reaches the header buttons, Needs you, Failed, fold-all, then the first card (one roving tab stop, tabindex 0), arrows move only among cards, Tab leaves the tree. The orchestrator measured the DOM order only (tiles, Needs you, Failed, Cost tile, fold-all, first card); confirm with real key presses and judge whether the three rt-tile buttons without any action should be tab stops.
2. S1: a runtreeAfterPaint()/renderArchitecture() 100 ms into the settle still ends folded; also at 200 and 400 ms, with and without reduced motion; the second tick must not double-apply or leak timers.
3. S2: leaf retry predecessors carry no child dot; a parent with children does.
4. S3: with no objective and with an objective with 0 attempts the Run Tree shows none of "No objective recorded", "No recorded objective found", "No tasks recorded"; a later render fills the same mounted root; the error state still reads "Run Tree failed to render". Singular label "Show 1 sub-agent of X".
5. Regressions: reviewer stays visible after a fold and is counted out of +N; failed/needs-you branches do not auto-fold; connectors clear at scales 1, 0.63, 0.45; 640 and 390 px layouts; dialogs read-only (Esc, focus return); 0 console and page errors.
6. Tests: targeted tests, full suite, the new tests fail on the previous head (fix2), every changed existing assertion listed and judged (stubs must now return the real header buttons).

## Output
Verdict JSON: verdict accept|reject, findings (blocking/should-fix/note), checks performed, unverified areas.

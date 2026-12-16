# Review (read-only, real Chromium): RT4b Run Tree restyle (Agent Tree style, settle, orchestration panels)

Type: review. You write only a verdict file under tasks/reviews/; do not edit implementation files.
Range: `3c1ae6e..6d486a0` on branch `agent/muse/run-tree-rt4b-fix2` (muse wrote it; briefs: tasks/run-tree-rt4b-agent-tree-style.md, -fix.md, -fix2.md; report tasks/reports/run-tree-rt4b.md).
Files: tasks/reviews/run-tree-rt4b-agy-review-2026-12-16.verdict.json
Tooling: headless Chromium with playwright-core (see tasks/reports/run-tree-rt3/ and tasks/reports/run-tree-rt4b-repro/ for the harness, a synthetic /api/state server and a
LIVE.applySnapshot driver). Visual reference frames are not in the repo (third-party product demo); the motion is described in words in tasks/run-tree-rt4b-agent-tree-style.md requirement 5. Operator rule: only worker attempt cards spawn, settle and fold; the orchestrator, Hermes, the decision step
(JEV/MS Decision) and reviewer cards never fold, fade or leave.

## Check in the real browser, desktop 1200 px, camera scales 1 and 0.63, and 390 px
1. Settle: running to done/accepted fires the fold (toggle 2 v to +N >), fade about 0.45 s, children leave layout; a branch with a failed or needs-you attempt does not fold; reduced motion reaches the same end state at once; reopening by hand pins the branch open; selection and expanded branches survive a live update.
2. Operator rule: after a fold the reviewer card (reviewOf) is still visible, focusable, in the roving tab order and counted OUT of +N; orchestrator, Hermes and decision panels never change on settle.
3. Header strip: Agents, Running, Needs you, Failed, cost with partial label; "Needs you" and "Failed" open read-only dialogs (question or reason, Close and Show in inspector only, Esc closes, focus returns); no approve/reject/retry anywhere.
4. Cost: branch roll-up counts each cost once, partial label when coverage is incomplete, leaf cards say "cost not recorded" (not "branch"); collapsing keeps totals identical.
5. Orchestration panels: Hermes and decision show recorded state or "Not observed", never guessed; single label for the decision step.
6. Regressions: RT2 items (connectors clear of unrelated cards at scales 1, 0.63, 0.45; quoted attempt ids keep focus; roving tab stop skips hidden cards; aria-expanded on owning parent only), escaping of hostile titles, switcher keeps the other four views, no horizontal overflow at 390 px, 0 console and page errors.
7. Tests: re-run the targeted tests and the full suite; confirm the new tests fail on main sources; list every existing assertion the branch changed and judge whether any was weakened (the narrow breakpoint moved 640 to 559, labels changed to "Show N sub-agents of X"; the fix rounds changed "+N" counts).

## Output
Verdict JSON: verdict accept|reject, findings (blocking/should-fix/note), checks performed, unverified areas.

# Task: independent review b of SL2 + SL2b (dead-holder takeover, one taker at a time)

Type: review

## Goal
Re-review the shared file lock after SL2b. Branch `agent/codex/store-lock-stale-race-fix` (contains SL2 and SL2b); diff `git diff b22cc9feeac2360da7e27a6a344ca0bd83e2db87 64fb65d08fa6afe8d7544e5605ccba699cc9a9f1`.
Briefs: `tasks/store-lock-stale-race.md`, `tasks/store-lock-stale-race-fix.md`. Your earlier review of SL2
(`tasks/reviews/store-lock-stale-race-review-b-2026-12-04.md` on `agent/dsh/review-store-lock-stale-race-b`)
found B1/B2/S1; check each is closed.

Files:
- tasks/reviews/store-lock-stale-race-fix-review-b-2026-12-04.md
- tasks/reviews/store-lock-stale-race-fix-review-b-2026-12-04.verdict.json

## Focus
- Can two processes ever be inside `fn`? Live holder never taken over; dead holder removed by one taker only;
  re-check under `.takeover` (fd fstat vs name stat) right before unlink; release safety.
- `.takeover` itself: abandoned takeover recovery (recursive `removeStaleLock` on `.takeover`), crash between
  open and write, unlink of the takeover file in `finally`.
- `process.kill(pid, 0)`: ESRCH vs EPERM, pid reuse (safe-failure: timeout naming holder), holder line parsing.
- Tests: deterministic interleavings for each acceptance criterion in the SL2b brief; plan-store timeout text.

## Output
docs/review-verdict.md format. Finding headings `### <id> — <summary> (<severity>)`; same ids and severities
in the JSON. No findings → the line `No findings.` under the Findings heading.
verdict JSON: task=store-lock-stale-race-fix, reviewer=<agent>/<model>, base=b22cc9feeac2360da7e27a6a344ca0bd83e2db87, head=64fb65d08fa6afe8d7544e5605ccba699cc9a9f1.

## How to verify
```bash
node -e 'JSON.parse(require("node:fs").readFileSync("tasks/reviews/store-lock-stale-race-fix-review-b-2026-12-04.verdict.json","utf8"))'
```

## Constraints
- Independent review; never edit implementation files. Do not merge or push.

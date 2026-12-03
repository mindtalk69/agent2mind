# Task: independent review a of SL1 (assessment store lock wait)

Type: review

## Goal
The SL1 gate reviews could not run (opencode's lane is blocked by a dead run from the reboot; JEV objected
to muse; the gate then dropped both: RG4). Review SL1 independently. Branch `agent/codex/assessment-store-lock-wait-run-2`; diff
`git diff 7da3646924148cf6bf6500cd4b3d1a22b2cf4fb2 bbfd8b922005b7877a7ef4f1cb74417f942a69c1`. Brief: `tasks/assessment-store-lock-wait.md`. High impact: the store is the single
source of assessment truth.

Files:
- tasks/reviews/assessment-store-lock-wait-review-a-2026-12-03.md
- tasks/reviews/assessment-store-lock-wait-review-a-2026-12-03.verdict.json

## Focus
- Lock correctness: `wx` acquire, holder line written before `fn`, release in `finally`, stale-lock
  removal (30 s), wait budget and backoff, `A2M_STORE_LOCK_WAIT_MS` parsing.
- Warm-before-lock: every locked method still re-reads under the lock; no decision is made from the pre-read.
- Any locked method missed by the change; any behaviour change for callers.
- The pre-existing stale-removal race (two waiters both see the old lock as stale; one removes the other's
  fresh lock): say whether SL1 makes it better, worse or unchanged.
- Tests: each acceptance criterion in the brief has a test that fails on main.

## Output
docs/review-verdict.md format. Finding headings `### <id> — <summary> (<severity>)`; same ids and severities
in the JSON. No findings → the line `No findings.` under the Findings heading.
verdict JSON: task=assessment-store-lock-wait, reviewer=<agent>/<model>, base=7da3646924148cf6bf6500cd4b3d1a22b2cf4fb2, head=bbfd8b922005b7877a7ef4f1cb74417f942a69c1.

## How to verify
```bash
node -e 'JSON.parse(require("node:fs").readFileSync("tasks/reviews/assessment-store-lock-wait-review-a-2026-12-03.verdict.json","utf8"))'
```

## Constraints
- Independent review; never edit implementation files. Do not merge or push.

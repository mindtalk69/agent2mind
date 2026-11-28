# Independent review: review-gate (codex 7c7d9b9 vs base 9726d23)

Task: `tasks/agent-codex-review-gate.md` (PRD T27). Reviewer: independent (muse), not the implementer.
Scope: `git diff 9726d23 7c7d9b9` — `src/review-gate.mjs` (new), `src/assessment.mjs`, `test/review-gate.test.mjs`.
Out-of-scope files were not touched: `src/server.mjs`, `src/plan.mjs`, `mcp/`, `src/jev.mjs`, `data/roles.json`, UI.

Verdict: **accept**. No blocking findings. Two notes below (both non-blocking, fail-closed behavior).

## Checks performed

- Read the full diff (571 insertions, 8 deletions, 3 files — all inside the brief's Files list).
- `node --check src/review-gate.mjs && node --check src/assessment.mjs` — pass.
- `node --test test/review-gate.test.mjs` — 28/28 pass.
- `npm test` — 1190/1190 pass, 0 fail.
- Re-read the gate block (`src/assessment.mjs` ~1101–1170), `decide('accept')` guard (~995–1010),
  `src/review-verdict.mjs`, `src/review-policy.mjs`, and role-config reviewer policy defaults.
- Grepped `src/review-gate.mjs` for merge/push/spawn: only the words "merge-base" and the
  "Do not merge or push" brief instruction — no merge/push/child-process code in the gate.

## Criterion-by-criterion findings

- Policy modes: `disabled` skips (job stays `verifying`); `advisory` dispatches but the
  `gated` flag stays false so it never accepts or blocks, even on reject/failed reviews;
  `automatic` gates only `impact: 'high'` or `security` capabilities; `mandatory` gates every task.
  Each mode has a dedicated dispatch-count test (6-case matrix) plus the advisory-never-blocks test.
- Implementer never reviews: `reviewersFor` passes the dispatch agent to `pickReviewers` (excluded
  from the pool); `localEligibility` routes a review task only to its assigned reviewer lane;
  the review-parent guard blocks when the implementation agent equals the reviewer agent.
- 2 reviewers for high impact/security: `pickReviewers` needs 2; tested for `high` and `security`,
  including the shortfall path returning the job to the orchestrator with zero dispatches.
- Dispatched once / idempotent: gate record persisted on the job; existing reviews matched by
  taskId+projectRoot and reused; brief written only for new submissions; verified across repeated
  ticks, a fresh assessor on the same store (restart), and concurrent supervisors with distinct
  lease owners (exactly 2 dispatches for high impact).
- Clean accept: all verdicts valid, `consistent()` in both directions, `isCleanAccept` (accept +
  no blocking findings) → `decide('accept', { by: 'hermes (review gate)', note: 'review:<id> accept' })`,
  which satisfies the pre-existing T0/T18 guard (hermes authorship requires a `review:<id> accept`
  reference) and persists `acceptedBy`/`reviewRef` (T19 S-1). Partial completion never accepts:
  one-of-two reviews finished leaves the job `verifying`. should-fix findings accept with T29 notes.
- Reject/invalid/inconsistent/missing/failed: each maps to `awaiting-orchestrator` with reasons —
  tested for reject-with-blocking, the 2026-11-28 copied-clean-JSON-vs-S1-report case, missing
  verdict file, missing report finding, invalid schema, cancelled review, and review-worker failure
  (which bypasses automatic recovery via the `job.task.reviewOf` ingestion branch).
- Accept never merges or pushes: the gate calls only `decide('accept')` (state change); grep confirms
  no merge/push code in the new module.
- roles.json reviewer mapped to a lane: `reviewersFor` matches `role.model`/`role.provider`
  (provider optional) to a lane, then `pickReviewers` with that lane as role preference; shortfall
  fails closed to the orchestrator.
- No sync child process on the tick path: `defaultDispatch` keeps the `spawnSync` fallback only when
  no `exec` is injected; the assessor default injects async `execFile`, and `readVerdicts` defaults
  to async `execFile`; a test that makes `spawnSync`/`execFileSync`/`execSync` throw still ticks green.
- T6/T19/T0 interaction: ingestion moves a finished worker to `verifying` and the gate dispatches
  reviews in the same tick; review jobs never recursively spawn reviews; the
  verdict-IO-vs-concurrent-cancel race re-reads the job and holds a cancelled state; normal queue,
  lease, and drain machinery is untouched.
- Karpathy (rule 10): surgical — every hunk traces to the brief; no adjacent refactors; new-module
  complexity (`consistent()` parser) is covered by targeted edge-case tests rather than speculative
  generality.

## Findings

### N1 — Advisory mode with an unreadable fleet silently dispatches nothing (note)

No review is dispatched and no reason is recorded when `readFleet` fails under `advisory`
(`src/assessment.mjs:1111-1114`, `if (gated)` guard skips the block for advisory, then `continue`).
Scenario: fleet.json temporarily unreadable while policy is `advisory` — the job sits in `verifying`
with no `reviewGate` step and no log line, so the orchestrator cannot distinguish "not yet ticked"
from "fleet unreadable". Fail-open toward the orchestrator's manual path, hence a note, not blocking:
advisory is best-effort by definition and nothing incorrect is accepted or merged.

### N2 — Partial reviewer shortfall blocks without waiting for the available review (note)

When `pickReviewers` returns a shortfall (e.g. only 1 of 2 eligible lanes for a high-impact task),
`gate.reasons` is non-empty from the start, so the gate blocks the job to the orchestrator on the
first tick without waiting for the one dispatched review's verdict (`src/assessment.mjs:1136-1156`,
`!reasons.length` guard). Scenario: high-impact task, one reviewer lane down — the remaining
review still runs, but its verdict can never accept; the orchestrator must re-handle. Fail-closed
and consistent with the tested total-shortfall path, so a note, not blocking. A possible follow-up:
wait for in-flight reviews before blocking on shortfall, and surface their verdicts as evidence.

## Areas not verified

- Live multi-process supervisor races beyond the single-process concurrent-tick test (file-store
  behavior under two real processes was not exercised).
- Real `git worktree list --porcelain -z` output shape against the `readVerdicts` parser (tests use
  a mocked `exec`; the `\0\0` record split matches git's documented `-z` blank-line separator
  but was not run against a real worktree here).
- Dashboard/UI presentation of the new `reviewGate` step (out of scope; UI untouched).

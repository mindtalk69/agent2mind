# Task: RG2 on current main: a gate review held before dispatch keeps its parent verifying (RG2-fix2)

Type: core

## Goal
Hermes's gate reviews are often held by JEV before dispatch (`awaiting-orchestrator`). The review gate counts that as a
failure and moves the parent implementation from `verifying` to `awaiting-orchestrator`; after that the held review can
no longer be authorized (`runJob` refuses a review whose parent is not `verifying`, "review implementation attempt is
no longer eligible"). On 2026-12-01/02 the lead had to cancel such reviews and submit standalone reviews about six
times (TI1, HQ1, DSH1b r3/r4, RC1, DSH1c). Original briefs: `tasks/review-gate-held-review.md` (RG2) and
`tasks/review-gate-held-review-fix.md` (RG2-fix, never ran: blocked during the store outage). Saved partial work:
commit 6e9246e on `agent/codex/review-gate-held-review` (based on an older main; the `failed` list it edits is now at
`src/assessment.mjs` ~1401 after ST1 and HQ1).

Files:
- src/assessment.mjs
- test/reviewer-gate.test.mjs
- test/review-gate.test.mjs

## Spec
1. Start from current main. Reuse 6e9246e where it helps (`git cherry-pick 6e9246e` and resolve, or copy its tests);
   its one-line source change is superseded by item 2.
2. In the review-gate loop (~1401), a gate review is **pending**, not failed, only when it is `awaiting-orchestrator`
   **and** was never dispatched (`steps.dispatch` absent) **and** has no `failure`. Such a review keeps the parent
   `verifying` with no parent-level block. Every other `awaiting-orchestrator` review (worker failure, dispatch-unknown
   follow-up) and every `blocked`, `needs-clarification`, `dispatch-unknown`, `cancelled`, `superseded` review still
   fails the gate as today.
3. `finished` stays "every review is `verifying`": a held review delays acceptance and never auto-accepts the parent.
4. After the Orchestrator authorizes the held review, it runs against the still-`verifying` parent (existing `reviewOf`
   check unchanged) and its verdict flows through the gate as usual.
5. `test/review-gate.test.mjs:293` ("review worker failure returns implementation to the orchestrator...") passes
   **unchanged**. For `:402` ("reviewer routing still requires JEV acceptance"): if it holds a review at JEV before
   dispatch and expects the parent to move to `awaiting-orchestrator`, that expectation is exactly what this task
   changes; update only that expectation (parent stays `verifying`), keep every other assertion, and explain it in the
   commit message. Otherwise leave it unchanged.
6. No other change: review selection, verdict parsing, the RG1 `decide accept` path, the advisory policy, ST1's
   save-on-change logic and HQ1's override carry stay as they are. No new state, no timeout.

## Acceptance criteria
- [ ] Test (fails on main): gated parent with two reviews, one `verifying` with a clean accept verdict and one held at
      JEV before dispatch: after a tick the parent is still `verifying`, no new parent `assessment.blocked` report.
- [ ] Test (fails on main): authorizing that held review dispatches it (no "no longer eligible" block); when its clean
      accept verdict arrives, the gate accepts the parent.
- [ ] Test: a gate review whose worker failed (`awaiting-orchestrator` with `failure`) still moves the parent to
      `awaiting-orchestrator`; a `cancelled` gate review still does too.
- [ ] `test/review-gate.test.mjs:293` passes unchanged; all of `test/reviewer-gate.test.mjs`, `test/review-gate.test.mjs`,
      `test/assessment*.test.mjs` pass; `node --check src/assessment.mjs`; `npm test` green.

## How to verify
```bash
node --test test/reviewer-gate.test.mjs test/review-gate.test.mjs test/assessment-supervisor.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not edit `~/.config/agent2mind/assessments.jsonl`.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

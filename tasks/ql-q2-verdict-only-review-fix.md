# Task: quality-ladder Q2 fix: carry the verdict-only contract end to end

Type: core

## Goal
These are the review findings on `agent/codex/ql-q2-verdict-only-review`. Both independent
reviewers (codebuddy and opencode) rejected it with the same two blocking findings. The original
brief's `Files:` list was too narrow; that was the orchestrator's mistake. This brief widens it.
Fix it on that branch.

- **B1.** `npm test` on the branch gives **24 failures**:
  - `test/review-gate-replacement.test.mjs` (tests 1747–1791);
  - `test/reviewer-gate.test.mjs` (tests 1949–1952).

  These tests and two code paths still assume a review has two artifacts:
  - `src/assessment.mjs` `reviewOutputPaths` (around line 129) builds
    `[reviewOf.reportPath, verdictPathFor(reviewOf.reportPath)]`;
  - `src/runtimes/a2a.mjs` review instructions (around line 288) and `reviewArtifacts`
    (around line 295) require both files.
- **B2.** Remote A2A reviews still demand Markdown plus JSON, so the contract is not end to end.

The contract, unchanged from the Q2 brief:
- the reviewer writes **only** `verdictPathFor(reportPath)`;
- `reviewOf.reportPath` stays the path the gate renders to;
- an old review that has both files is still checked with `consistent()`.

Change:
1. **`src/assessment.mjs` `reviewOutputPaths`:** return the verdict path, plus the report path
   only when that file exists in the worktree (an older two-file review). Change nothing else in
   this file.
2. **`src/runtimes/a2a.mjs`:**
   - The review instructions ask for the JSON verdict only.
   - `reviewArtifacts` requires the verdict artifact, and accepts (does not require) a report
     artifact.
3. **Tests:**
   - Update the fixtures in `test/review-gate-replacement.test.mjs`, `test/reviewer-gate.test.mjs`
     and `test/a2a-adapter.test.mjs` that create or expect two review files, so they follow the
     verdict-only contract.
   - Keep each test's behavioural assertion: hold, replace, retry, accept or reject. Change only how
     the artifacts are produced or counted. List every assertion you changed, and why, in your
     report.
   - Add one test per runtime (local and A2A) showing that an old two-file review still works.
4. **Run the whole suite before you report.** The first attempt reported success while `npm test`
   had 24 failures.

Files:
- src/review-gate.mjs
- src/assessment.mjs
- src/runtimes/a2a.mjs
- test/review-gate.test.mjs
- test/review-gate-replacement.test.mjs
- test/reviewer-gate.test.mjs
- test/a2a-adapter.test.mjs

## Context
- Skills to load: none.
- Pattern: your own Q2 changes in `src/review-gate.mjs` (`renderReviewReport`, the verdict-only
  `readVerdicts` path).
- Quality-ladder Q1 (`agent/codex/ql-q1-jev-advisory-routine-run-2`) also edits `src/assessment.mjs`,
  in the JEV block around line 1510–1600. Touch only `reviewOutputPaths`, so the merge stays clean.

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20.
- Complexity and ambiguity: moderate.
- Incorrect-result impact: high. The review gate decides merges.
- Review depth: high-impact. An independent re-review through Hermes, plus an orchestrator line
  review.
- Base: `agent/codex/ql-q2-verdict-only-review`.

## Acceptance criteria
- [ ] `npm test` gives **0 fail** on the branch. Report the actual counts.
- [ ] `grep -n "verdictPathFor(reportPath)\]" src/runtimes/a2a.mjs` shows no two-file requirement.
- [ ] `~/.config/agent2mind/env.sh` is unchanged by your test runs (`wc -l` before and after).

## How to verify
```bash
for f in src/review-gate.mjs src/assessment.mjs src/runtimes/a2a.mjs; do node --check $f || exit 1; done
node --test test/review-gate.test.mjs test/review-gate-replacement.test.mjs test/reviewer-gate.test.mjs test/a2a-adapter.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies; no unrelated refactors.

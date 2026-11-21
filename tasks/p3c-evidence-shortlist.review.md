# Review: P3c — evidence shortlist

Type: review

## Goal
Independently review branch `agent/codex/p3c-evidence-shortlist` (commit `ebb7c05`, merged at `46224c4`) against the P3c brief. Report blocking findings, nonblocking suggestions, checks performed and unverified areas. Do not modify implementation files.

Base: `main` after P3b merge (`9a33629`)
Head: `agent/codex/p3c-evidence-shortlist` (`ebb7c05`)
Implementer: codex / gpt-6.1-sol
Reviewer: agy / gemini-4-argon (different model family)

Files:
- src/model-evidence.mjs
- src/assessment.mjs
- test/model-evidence.test.mjs

## What P3c had to deliver
- `modelgrepRanking(collection, {fetchImpl, cache, now, timeoutMs}) -> {ok, slug, answer, count, data, fetchedAt}` cached for ~1h; 404 or `count <= 0` returns `{ok: false, error: 'empty-collection'}`
- Task-type mapping: `ui` → `design` then `ui-components`; `core` → `coding` then `agents`; `research` / `docs` → no ranking
- Shortlist ordering in `src/assessment.mjs` uses the ranking only when `count > 0`, records `{collection, answer, count, fetchedAt}`, and never overrides local readiness/capacity precedence or the JEV verdict
- Artificial Analysis stays key-gated: missing `AA_API_KEY` or fetch failure is recorded as `unavailable`, never an invented score or zero

## How to verify
```bash
cd /home/orca/projects/.worktrees/providers-tooling-foundation
git diff 9a33629...ebb7c05
node --test test/model-evidence.test.mjs test/assessment.test.mjs
```

## Specific questions
1. Does `modelgrepRanking` enforce the 1-hour cache TTL (`3600_000` ms) and return `{ok: false, error: 'empty-collection'}` on 404 or empty data without falling back to raw Elo?
2. Does `gatherEvidence` in `src/assessment.mjs` try `design` then `ui-components` for `ui` and `coding` then `agents` for `core`, skipping `research`/`docs`?
3. When reordering `shortlist.candidates`, does the sort preserve idle/capacity precedence (`busy` status) before applying ranking position?
4. When `AA_API_KEY` is absent or AA fails, does `gatherEvidence` keep `aa: { status: 'unavailable', ... }` with null scores?
5. Was the out-of-scope `package-lock.json` removed before merge (`ebb7c05`)?

## Scope boundary
In scope: only `src/model-evidence.mjs`, `src/assessment.mjs`, `test/model-evidence.test.mjs`. Anything else in `9a33629...ebb7c05` is a scope finding.

## Acceptance criteria for the review
- [ ] Findings labelled blocking/nonblocking with file and line
- [ ] Exact test command and real output included
- [ ] Unverified areas stated
- [ ] No implementation file modified

## Constraints
- Read-only: do not edit, commit or push anything

## Recorded review outcome (2026-11-21)
- **Reviewer:** `agy` (`gemini-4-argon`, independent session)
- **Outcome:** `accept` (0 blocking findings, 2 nonblocking observations)
- **Diff verified:** `git diff --stat 9a33629...ebb7c05` (`src/assessment.mjs` +38/-6, `src/model-evidence.mjs` +49/-2, `test/model-evidence.test.mjs` +66; generated `package-lock.json` dropped in `ebb7c05`)
- **Tests verified:** `node --check src/model-evidence.mjs src/assessment.mjs` (ok); `node --test test/model-evidence.test.mjs test/assessment.test.mjs` (29/29 pass)
- **Nonblocking notes:**
  - `n1`: A literal `null` JSON payload on HTTP 200 in `modelgrepRanking` (`src/model-evidence.mjs:383-386`) maps to `modelgrep_unreachable` rather than `empty-collection`.
  - `n2`: `evidence.requested` in `runJob` (`src/assessment.mjs:580-582`) logs the top `maxCandidates` before `gatherEvidence` reorders the shortlist via `orderEvidenceShortlist`.

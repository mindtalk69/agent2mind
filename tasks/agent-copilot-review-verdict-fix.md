# Fix: review-verdict review S1 + S2 (T29 rule: small should-fix in the brief's files -> send back)

Type: core
Base: branch `agent/copilot/review-verdict` (your branch). Commit on top of it.
Review: `tasks/reviews/review-verdict-review-2026-11-28.md` + `.verdict.json` on branch `agent/agy/review-review-verdict` (accept, 2 should-fix). gate-push also escalated on test quality (0.65).

Files:
- src/review-verdict.mjs
- test/review-verdict.test.mjs

## S2: reviewer must be "<agent>/<model>" with both parts non-empty
`src/review-verdict.mjs` ~14 accepts '/', 'agent/', '/model'. Reject them.

## S1: negative and edge-case tests
Add tests that fail for the right reason, one assertion on the error message each: missing required fields (verdict,
reviewer, task, base, head, findings), findings not an array, finding without id/summary, line not an integer or null,
non-string file, `checks`/`unverified` not arrays of strings, unknown top-level verdict like "approve", a path with a
`..` segment in the middle (`a/../b`), a legitimate filename starting with `..` (`..notes.md`) that must be ACCEPTED,
and the empty reviewer segments from S2.

## How to verify
```bash
node --check src/review-verdict.mjs
node --test test/review-verdict.test.mjs
npm test
```

## Constraints
No other changes; zero dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.

<!-- agent2mind: agent=copilot branch=agent/copilot/review-verdict-fix base=agent/copilot/review-verdict -->

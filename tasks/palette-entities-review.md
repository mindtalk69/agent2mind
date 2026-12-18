# Task: independent review of palette T5b (project and agent entries)

Files: tasks/reviews/palette-entities-review-2026-12-18.verdict.json, tasks/palette-entities-review.md

## Goal
Review `git diff 4e6e97ef880ad1eb9c6aca06feee519466c90416 cb308e44fd5fd1acb01f5cf8da3e1fbbc3b446b7` (branch agent/muse/palette-entities-ui; public/palette.js, public/app.js, test/palette.test.mjs).
Brief: `git show 4e6e97ef880ad1eb9c6aca06feee519466c90416:tasks/palette-entities-ui.md`. Pin the review to head cb308e44fd5fd1acb01f5cf8da3e1fbbc3b446b7.

## Where to look hardest
1. Escaping: entity labels and details are untrusted; check every path into innerHTML and attribute values (ids, data-entry, aria ids).
2. Selector injection in paletteGo: names with quotes, backslashes or brackets in the querySelector strings.
3. Empty-query rule: no entities except recents; stale recents skipped; pick on an entity reaches go with kind and ref.
4. T5a behaviour unchanged: focus trap, modal watch, status dots, recents, keyboard handling.
5. Scope: only the allowed files; no test removed or skipped.

## Known and accepted
Nothing was seen in a browser.

## Report format
Verdict JSON: reviewer, branch, base, head, verdict (accept | accept-with-should-fix | reject), findings (id, severity blocking|should-fix|nit, file, line, claim, evidence), checks_run (real commands), unverified.

## How to verify
```bash
node --check public/palette.js && node --check public/app.js && node --test test/palette.test.mjs && npm test
```

## Constraints
No edits except the verdict file; no push, merge, rebase or branch switch.

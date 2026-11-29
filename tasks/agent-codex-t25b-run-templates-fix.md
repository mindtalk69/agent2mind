# Task: T25b fix - an unreadable dispatcher must not make every agent non-dispatchable

Type: core

## Goal
Your T25b branch (`agent/codex/t25b-run-templates`) fails 5 existing tests (1439 pass / 5 fail), e.g.
`test/lane-reverify.test.mjs` "reverify still saves the configured model when there is no pin": exit 2.
Cause: the tests set `AGENT2MIND_DISPATCH` to a missing file; `dispatcherBranches()` then returns no ids, so
`src/scan.mjs` (~line 528-539) marks EVERY agent `dispatchable: false` and reverify refuses.

Rule (decision 2026-11-29): when the dispatcher text cannot be read (null/empty), the scan does not know - keep the
registry value (`def.dispatchable !== false`) and set `dispatchVia: 'unknown'`. Only a dispatcher that WAS read
and lacks a branch/template makes an agent non-dispatchable. Same rule in `src/verify.mjs` if it derives
dispatchability from the same text (a missing dispatcher is a warn, not a fail, there).

Files:
- src/scan.mjs
- src/verify.mjs
- test/run-template.test.mjs

## Acceptance criteria
- [ ] Test: missing/unreadable dispatcher → kilocode-like manual agent keeps its registry value, `dispatchVia: 'unknown'`.
- [ ] The 5 failing tests pass without being edited; `npm test` fully green (report the counts).
- [ ] `node --check` on changed files.

## How to verify
```bash
node --test test/lane-reverify.test.mjs test/run-template.test.mjs
npm test
```

## Constraints
Do not edit the failing tests. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + codebuddy.

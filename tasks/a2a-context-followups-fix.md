# Task: AF1-fix — type-changed paths get the same unsafe-path check

Type: core

## Goal
Gate review of AF1 (`agent/omp/a2a-context-followups`, head fceb595, opencode) found one should-fix:

> S1 `src/runtimes/a2a.mjs:259` — the `--diff-filter=T` loop pushes paths raw into the omitted list without the
> control-char filter and `JSON.stringify` used for AMR paths, so an unsafe type-changed path injects raw control
> characters into the review message.

Fix it on the same branch.

Files:
- src/runtimes/a2a.mjs
- test/a2a-adapter.test.mjs

## Classification and review
- Incorrect-result impact: moderate. Base: `agent/omp/a2a-context-followups` (your AF1 branch).

## Scope
1. In the type-changed loop, a path with a control character (same regex as the AMR loop) is listed as
   `- <JSON.stringify(path)>: unsafe path`; other type-changed paths stay `- <path>: type changed`. Use one shared
   helper for the check if that is simpler; do not change the AMR output.

## Acceptance criteria
- [ ] Test: a type-changed path `"t\nx.md"` is listed as `- "t\nx.md": unsafe path` and the raw newline path does
      not appear in the message.
- [ ] All AF1 tests still pass; `npm test` green.

## How to verify
```bash
node --check src/runtimes/a2a.mjs
node --test test/a2a-adapter.test.mjs
npm test
```

## Out of scope
- The reviewer's N1 note (404 also fires for task-not-found; accepted as is).

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.

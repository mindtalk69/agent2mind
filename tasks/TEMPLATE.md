# Task: <one-line title>

Type: <ui | api | core | perf | tail | migration | research | tests | review | docs | integration>

## Goal
What must be true when this is done, in 2-4 sentences, and why it matters.

<!-- gate-push reads the bullets under "Files:" to prove the diff stayed in scope.
     The label must sit at column 0, and no comment may sit between it and the bullets. -->
Files:
- path/to/file.ts
- path/to/file.test.ts

## Scope
- In scope:
  - ...
- Out of scope - do NOT touch:
  - ...

## Acceptance criteria
- [ ] ...
- [ ] Existing tests and lint still pass

## How to verify
```bash
# the exact commands that must pass
npm test
```

## Constraints
- No new dependencies unless listed here
- Do not change public APIs or function signatures unless stated above
- Match existing style; no unrelated refactors, renames or reformatting
- If something is ambiguous, choose the simplest option and note it at the end

<!-- agent2mind: agent=<id> branch=agent/<id>/<slug> base=<ref> -->

# Task: pin roles in test/worker-isolation.test.mjs (PRD T27b follow-up)

Type: tests · Impact: low · Depends on: t27b-pin-roles-tests-r2 merged (provides test/helpers/pinned-roles.mjs)

## Problem
t27b pinned `readRoles` in ten test files. `test/worker-isolation.test.mjs` (merged after the t27b
brief was written) also calls `createAssessor(` without `readRoles` (line ~463), so it still reads the
live `data/roles.json`.

## Change
- Import `readPinnedRoles` from `./helpers/pinned-roles.mjs` and pass `readRoles: readPinnedRoles` to
  every `createAssessor(` call in the file that does not already inject one.
- Change no assertion. Do not edit `src/`, `data/` or the helper.

Files: test/worker-isolation.test.mjs

## How to verify
```bash
bad=$(for f in test/*.test.mjs; do grep -q -E 'createAssessor\(' "$f" && ! grep -q readRoles "$f" && echo "$f"; done); [ -z "$bad" ] || { echo "unpinned: $bad"; exit 1; }; npm test
```

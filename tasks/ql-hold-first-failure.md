# Task: hold summary names the first failing test (ql-gate-tail-failures follow-up)

Type: core

## Goal
Gate rungs now carry `failures: [{ name, detail }]` (`tapFailures` in `src/quality-gate.mjs`), but
the hold text still quotes the last tail line, e.g.
"Hermes held X: quality gate failed: verify: # duration_ms 32832.16". It is built in
`src/assessment.mjs` around line 2430:
`const reason = rung.tail.trim().split(/\r?\n/).at(-1).trim().slice(0, 300) || \`exit ${rung.exitCode ?? 'unknown'}\`;`

1. In `src/assessment.mjs`: when `rung.failures?.length`, reason =
   `<first name>` plus ` (+<n-1> more)` when there are more, trimmed to 300 chars; otherwise the
   current tail-line rule unchanged.
2. In `src/quality-gate.mjs` `tapFailures`: do not record empty lines inside a diagnostic block as
   detail lines (review note).

Files:
- src/assessment.mjs
- src/quality-gate.mjs
- test/quality-gate-failures.test.mjs
- test/hold-first-failure.test.mjs

## Context
- Existing assessment tests that assert the old hold text for rungs without `failures` must pass
  unchanged. Pattern for driving a failed gate: search `test/` for `quality gate failed`.

## Classification and review
- Capabilities: core. Complexity: routine. Incorrect-result impact: low (message text only).
- Review: independent reviewer through Hermes. Base: main.

## Acceptance criteria
- [ ] Test: a failed rung with two failures yields "quality gate failed: verify: <name1> (+1 more)";
      without `failures` the old text is unchanged.
- [ ] Test: blank lines inside a TAP diagnostic block are not in `detail`.
- [ ] `npm test` green; `node --check` both files; no file outside `Files:`.

## How to verify
```bash
node --check src/assessment.mjs && node --check src/quality-gate.mjs
node --test test/hold-first-failure.test.mjs test/quality-gate-failures.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No change to pass/fail, hold state or requires. No new dependency.

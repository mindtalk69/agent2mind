# Task: ST1 fix round 2: update the old removal assertion to the new keep-cache rule (ST1-fix2)

Type: core

## Goal
Branch `agent/codex/st1-store-growth-fix-reebaed960931958f` is correct; `npm test` has one failure:
`test/assessment-store-cache.test.mjs:59` "truncation, replacement, same-size rewrite and removal reload the store"
asserts that after `fs.unlinkSync(file)` a loaded store's `list()` is `[]`. ST1 fix round 1 (kimi B1) deliberately
changed that rule: after a successful load, a missing file keeps the cached jobs; a new file (new inode) reloads. The
lead's fix brief did not list this test file; this round does.

Files:
- test/assessment-store-cache.test.mjs

## Spec
1. In that test only, change the assertion after `fs.unlinkSync(file)` to expect the cached content
   (`[{ id: 'replacement', value: 'a longer recorD' }]`), and keep the following lines (write a new file, expect
   `[{ id: 'new' }]`). Rename the test to say "removal keeps the cache until a new file appears" or similar.
2. No other change.

## Acceptance criteria
- [ ] `node --test test/assessment-store-cache.test.mjs test/assessment-store.test.mjs` passes.
- [ ] `npm test` green (0 failures).

## How to verify
```bash
node --test test/assessment-store-cache.test.mjs test/assessment-store.test.mjs && npm test
```

## Constraints
- Only the file above. No production change. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

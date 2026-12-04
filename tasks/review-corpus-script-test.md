# Task: T-OMP1 — regression test for scripts/review-consistency-corpus.mjs

Type: tests

## Goal
`scripts/review-consistency-corpus.mjs` (added 2026-12-04 with RC3) runs `consistent()` from src/review-gate.mjs over every
`tasks/reviews/*.md` + `*.verdict.json` pair under a worktree root and prints the failing verdict file names, sorted, then
`# total <n> inconsistent <m>`. It is the regression check for gate changes but has no test. This is also omp's first
trial task in the tests lane (operator 2026-12-04).

Files:
- test/review-consistency-corpus.test.mjs

## Classification and review
- Incorrect-result impact: low (new test file only). One independent reviewer.
- Base: main.

## Scope
Create `test/review-consistency-corpus.test.mjs` with `node:test` + `node:assert/strict`, following
`test/a2a-gateway-service.test.mjs` (lines 1-35) for running a script with `spawnSync(process.execPath, [...])`.
Build a temporary root with `fs.mkdtempSync(path.join(os.tmpdir(), 'corpus-'))` and remove it in `t.after` / `finally`.

Fixtures (write them in the test):
- `<root>/wt-a/tasks/reviews/ok.md` = `## Findings\n\nNo findings.\n` with `ok.verdict.json` =
  `{"verdict":"accept","findings":[]}` → consistent.
- `<root>/wt-a/tasks/reviews/bad.md` = `## Findings\n\nNo findings.\n` with `bad.verdict.json` =
  `{"verdict":"accept","findings":[{"id":"S1","severity":"should-fix","file":"x","line":1,"summary":"y"}]}` → inconsistent.
- `<root>/wt-b/tasks/reviews/ok.md` + `ok.verdict.json`, identical to wt-a's → counted once (deduplicated by file name).
- `<root>/wt-b/tasks/reviews/broken.verdict.json` = `{not json` with a `broken.md` → skipped, not counted.
- `<root>/wt-b/tasks/reviews/orphan.verdict.json` with no `.md` → skipped.
- `<root>/wt-c/` with no `tasks/reviews` → ignored.

## Acceptance criteria
- [ ] Running the script with `<root>` as its only argument exits 0, prints `bad.verdict.json` on its own line, and its last
      line is exactly `# total 2 inconsistent 1`.
- [ ] Running it with a root that does not exist prints `# total 0 inconsistent 0` and exits 0.
- [ ] The temp directory is removed after the test.
- [ ] `node --test test/review-consistency-corpus.test.mjs` passes; `npm test` green.

## How to verify
```bash
node --test test/review-consistency-corpus.test.mjs
npm test
```

## Existing tests that touch this area
None use the script. Do not edit src/review-gate.mjs or the script (another task is changing review-gate.mjs right now).
If the script's behaviour differs from this brief, stop and report the difference.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.

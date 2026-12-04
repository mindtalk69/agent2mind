# Task: HC1 — hermes CLI output is cut at 64 KiB when piped

Type: core

## Goal
`node src/cli.mjs hermes state <id> | …` stops at exactly 65,536 bytes (the same command redirected to a file
writes 329,432 bytes). `src/hermes-cli.mjs` prints with `console.log` and then calls `process.exit(...)`; on a pipe,
stdout is asynchronous, so the process exits before the rest is written. BP1 (merge of
`agent/codex/hermes-brief-test-precheck`) already fixed `submit` by awaiting `process.stdout.write`. Fix every other
path the same way.

Files:
- src/hermes-cli.mjs
- test/hermes-cli-output.test.mjs (new)

## Classification and review
- Incorrect-result impact: moderate. Truncated JSON breaks every script and the Orchestrator's own `| node -e` checks.
- Base: main.

## Scope
1. Add one helper in `src/hermes-cli.mjs`, e.g. `async function exit(code)`, that waits until stdout **and**
   stderr have flushed everything written so far (write an empty string with a callback on each), then calls
   `process.exit(code)`.
2. Replace every `process.exit(n)` in the file with `await exit(n)`. Make `out()` unchanged or have it write
   through `process.stdout.write`; either way, nothing printed before an exit may be lost.
3. Fold `submit`'s own `await new Promise(... process.stdout.write ...)` into the same helper so there is one way
   to exit.

## Acceptance criteria (each a test in test/hermes-cli-output.test.mjs)
- [ ] With `AGENT2MIND_ASSESSMENTS` pointing to a temp `assessments.jsonl` that holds one job whose `summary` is
      300 KiB, `spawn(process.execPath, ['src/cli.mjs', 'hermes', 'state', '<id>'])` with stdout piped yields
      output that `JSON.parse`s and whose summary length is 300 KiB; exit code 0. (Write the job line in the store
      format `createAssessmentStore({ file }).put(job)` produces; use that function to write it.)
- [ ] `hermes state <unknown id>` exits 1 and prints `unknown assessment`.
- [ ] `hermes help` exits 0 with the usage text.
- [ ] No `process.exit(` remains in `src/hermes-cli.mjs` outside the helper (`grep -c` in the test, or a source read).
- [ ] `npm test` green.

## How to verify
```bash
node --check src/hermes-cli.mjs
node --test test/hermes-cli-output.test.mjs
npm test
```

## Out of scope
- `src/cli.mjs` and other CLIs, output formats, subcommand behaviour.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Tests must not touch the real assessment store.

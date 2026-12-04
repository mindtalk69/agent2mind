# Task: RD1 — A2A redaction: token first, exact artifact names, brief size before read

Type: core

## Goal
Three notes from the R2b/R2c review (agy N1, dsh N1–N3) on `src/runtimes/a2a.mjs`:

1. **Order (agy N1, dsh N2).** `cleanText` (~line 136) runs `redactSecrets` before `redactToken`. When the bearer
   token itself looks like a secret (`sk-…`, or follows `TOKEN=`), `redactSecrets` rewrites it to `sk-…abcd`
   first, so `redactToken` no longer finds the full token and **the last 4 characters stay visible**. Redact the
   exact token first, then run `redactSecrets`.
2. **Artifact names (dsh N1).** `reviewArtifacts` (~line 269) passes each artifact `name` through `cleanText`. A
   task id starting `sk-` gives a report path like `tasks/reviews/sk-abcdef12-review.md`, which `redactSecrets`
   rewrites, so the expected file never matches. A name that **exactly equals** the expected report path or its
   verdict path (`verdictPathFor(reportPath)`) is kept as is; every other name is still cleaned.
3. **Brief size (dsh N3).** `loadBrief` (~line 189) reads the whole brief file and then checks the 256 KiB limit.
   When reading from `task.brief`, check the size with `stat` first and return `a2a_brief_too_large` without
   reading. Keep the existing post-read check (the file can change between stat and read). Make `stat` injectable
   next to `read` in `dispatch` (default `stat` from `node:fs/promises`).

Files:
- src/runtimes/a2a.mjs
- test/a2a-adapter.test.mjs

## Classification and review
- Incorrect-result impact: high. Secret handling: a wrong change can leak a token into logs, the store or the
  dashboard. Two reviewers; the Orchestrator also reviews line by line.
- Base: main (after AF1 merges; same files).

## Scope
- Only `cleanText`, `reviewArtifacts` (and passing the expected paths to it), `loadBrief` and the `dispatch`
  parameter list. `redactSecrets` in `src/strategy.mjs` is unchanged.

## Acceptance criteria (each a test in test/a2a-adapter.test.mjs)
- [ ] Token `sk-live0123456789abcd` appearing in an error detail, a status message and an artifact text → output
      contains neither the token nor its last 4 characters `abcd` next to `sk-`; contains `…redacted…`.
- [ ] Same for a token appearing as `TOKEN=<token>` in text.
- [ ] A non-token secret (`sk-other0123456789`) in text is still redacted by `redactSecrets`.
- [ ] Review with `reportPath: 'tasks/reviews/sk-abcdef12-review.md'`: artifacts named exactly that path and its
      verdict path are returned with those exact paths; an artifact named `notes sk-zzzzzzzzzzzz.md` is returned
      cleaned.
- [ ] Brief file whose `stat` size is over 256 KiB → `a2a_brief_too_large` and `read` is never called.
- [ ] Existing tests keep their assertions.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/runtimes/a2a.mjs
node --test test/a2a-adapter.test.mjs
npm test
```

## Out of scope
- `redactSecrets` patterns, the gateway, auth, limits other than the brief stat.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Never print, log or store a real token in tests (use fixed fakes).

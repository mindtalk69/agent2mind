# Task: R4 — A2A review messages carry changed-file context; the agent card is cached per endpoint

Type: core

## Goal
The ADK pilot (`tasks/reviews/a2a-pilot-comparison-2026-12.md`, 2026-12-04) proved the A2A review path end to end.
Two client-side gaps came out of it:

1. **No file context.** A remote reviewer gets only the brief and the diff. gemini-3.8-flash reported a false blocker
   on JE5 ("async scan path omitted"): `src/scan.mjs:652` uses the same generator as the sync path, but that line is
   not in the diff, and the reviewer cannot open files.
2. **Card fetched on every call.** `connection()` (src/runtimes/a2a.mjs ~248) GETs `/.well-known/agent-card.json`
   before every `dispatch`, `status` and `cancel`. A 5-minute review polled every 2 s made about 150 card requests.

Files:
- src/runtimes/a2a.mjs
- test/a2a-adapter.test.mjs

## Classification and review
- Incorrect-result impact: moderate. No live A2A lane exists (no `data/runtimes.json`). One independent reviewer.
- Base: main.

## Scope
1. **Changed-file context (review tasks only), in `reviewMessage`.**
   - After the diff, list changed paths with the injected `exec`:
     `git -C <projectRoot> diff --name-only --diff-filter=AMR <base> <head>`. Deleted files have no head content.
   - For each path, in that order, read `git -C <projectRoot> show <head>:<path>` through the same `exec` (argument
     array, never a shell string). Skip a file whose content contains a NUL byte (binary).
   - Limits: at most 128 KiB per file and 300 KiB for all files together. A file over either limit is not
     included. List it under `## Files not included` with its size and the reason (`binary`, `over 128 KiB`,
     `total limit`). Never truncate a file part-way. Never fail the dispatch because of context size.
   - Message section, placed between the diff and the reply format:
     `## Changed files at <head>` followed, for each included file, by `### <path>` and a fenced block with its content.
   - Add one sentence to the reply-format section: "Use the changed files at head to check a claim before you report
     code as missing; cite only lines you can see."
   - A failing `name-only` or `show` call → `{ ok: false, error: 'a2a_context_failed' }`, no request sent.
   - Non-review tasks: unchanged.
2. **Card cache, inside `createA2AAdapter`.**
   - Cache the resolved service (`serviceUrl`, `binding`, `tenant`) per endpoint name + configured tenant, for
     5 minutes (an `A2A_WIRE.cardTtlMs` constant). Inject `now` through the adapter options, with `Date.now` as the
     default, so tests need no sleeps.
   - Resolve the token through `authorize` on every call, as today; never cache the token.
   - Clear the entry when a request to that service fails with `a2a_network` or `a2a_protocol`, so the next call fetches
     the card again.
   - The cache is per adapter instance; nothing is written to disk.

## Acceptance criteria (each a test)
- [ ] Review dispatch: the message holds the changed-files section with the fake `exec` contents, after the diff
      and before the reply format, plus the new sentence.
- [ ] A deleted file is not requested; a binary file and a 129 KiB file are listed under "Files not included" with
      their reasons; when the total would exceed 300 KiB, the remaining files are listed as `total limit`, and the
      dispatch still succeeds.
- [ ] A failing `show` call → `a2a_context_failed`, no request.
- [ ] Non-review dispatch makes no extra `exec` calls.
- [ ] dispatch + 3 × status within the TTL → one card GET; after the TTL (injected `now`) → a second card GET.
- [ ] A `status` that fails with `a2a_network` → the next call fetches the card again.
- [ ] Existing adapter tests pass unchanged (they use a fresh adapter per test).
- [ ] `npm test` green.

## How to verify
```bash
node --check src/runtimes/a2a.mjs
node --test test/a2a-adapter.test.mjs
npm test
```

## Existing tests that touch this area (checked before dispatch)
test/a2a-adapter.test.mjs asserts exact request sequences (`['/.well-known/agent-card.json', '/rpc…']`) for a single
call on a fresh adapter. Those stay valid with a per-instance cache. test/a2a-gateway-e2e.test.mjs,
test/runtime-adapter.test.mjs and test/assessment-runtime-completion.test.mjs only send non-review tasks or use
fresh adapters, so they must pass unchanged. If one fails, stop and report: it is outside Files.

## Out of scope
- Redacting repository content (the diff is not redacted either), server-side auth, the review gate itself.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.

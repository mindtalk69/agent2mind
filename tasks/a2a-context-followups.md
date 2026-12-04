# Task: AF1 — A2A review context: four reviewer notes from R4

Type: core

## Goal
R4 (merge 5336bdd) added changed-file context and a card cache to the A2A runtime. The opencode gate review left
four notes (N1–N4). Close them without changing the context format otherwise.

Files:
- src/runtimes/a2a.mjs
- test/a2a-adapter.test.mjs

## Classification and review
- Incorrect-result impact: moderate. It changes what an A2A reviewer sees and when a cached card is dropped.
- Base: main.

## Scope
1. **N1, name-only buffer** (~line 222): the `git diff --name-only … -z` call passes no `maxBuffer`, so a huge
   rename list fails the whole context with the default 1 MiB. Give it `maxBuffer: 16 * 1024 * 1024` (a named
   constant next to the other review limits). Overflow still returns `a2a_context_failed`.
2. **N2, unsafe paths** (~line 248): a path containing a control character (`/[\u0000-\u001f\u007f]/`, e.g. a
   newline) is not shown as a `### path` heading and its content is not read. List it under
   `## Files not included` as `- <JSON.stringify(path)>: unsafe path` (no byte count; do not call `git show` for it).
3. **N3, HTTP-status cache** (~line 392, `call()`): also forget the cached service when the error is
   `a2a_http_404` or `a2a_http_410` (a moved service). Other `a2a_http_*` statuses keep the cache, as today.
4. **N4, typechanged files** (~line 223): files with a type change (`T`) are neither shown nor listed. Run one
   more call, `git -C <root> diff --name-only --diff-filter=T -z <base> <head>` (same options as the name-only
   call), and list each path under `## Files not included` as `- <path>: type changed`. Do not read their
   content. A failure of this call returns `a2a_context_failed` like the others.

## Acceptance criteria (each a test in test/a2a-adapter.test.mjs)
- [ ] The name-only exec receives `maxBuffer` of 16 MiB.
- [ ] A changed path `"a\nb.md"` is listed as `- "a\nb.md": unsafe path`, no `### a` heading appears, and no
      `git show` is called for it.
- [ ] A cached service is refetched after an `a2a_http_404` reply and after an `a2a_http_410` reply; it is still
      reused after an `a2a_http_500` reply.
- [ ] A typechanged path is listed as `- <path>: type changed` and its content is not included.
- [ ] Existing tests keep their assertions; route the new exec call in their fakes where needed (say which in the
      commit message).
- [ ] `npm test` green.

## How to verify
```bash
node --check src/runtimes/a2a.mjs
node --test test/a2a-adapter.test.mjs
npm test
```

## Out of scope
- Limits (128 KiB / 300 KiB / diff limit), the card TTL, auth, the reply format.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.

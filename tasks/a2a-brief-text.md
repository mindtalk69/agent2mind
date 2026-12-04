# Task: R2b — the A2A message carries the brief's text; R2 review findings

Type: core

## Goal
Live probe on 2026-12-04 against a loopback ADK 2.16.0 agent (`to_a2a`, a2a-sdk 1.4.0): card, `SendMessage`,
`GetTask` and `TASK_STATE_COMPLETED` → `done` all work with our client. But `dispatch` in `src/runtimes/a2a.mjs`
(~264) sends `parts: [{ text: String(task.brief) }]`, and `task.brief` is a **file path on this machine**
(src/assessment.mjs:202; gate review briefs are written to a file at ~1262). A remote A2A worker has no checkout, so
it receives a path and nothing else.

Update after R2 (rev 2 of this brief): R2's `reviewMessage` already reads an absolute brief path for **review**
tasks (error `a2a_brief_unreadable`). Non-review tasks still send `String(task.brief)`. R2 also registers the adapter
at module load: `loadA2AConfig()` rethrows a JSON parse error, so a malformed `data/runtimes.json` crashes every
process that imports `src/runtime-adapter.mjs`, including both dashboards.

Files:
- src/runtimes/a2a.mjs
- src/runtime-adapter.mjs
- test/a2a-adapter.test.mjs
- test/runtime-adapter.test.mjs

## Classification and review
- Incorrect-result impact: moderate (no live lane until R3). One independent reviewer.
- Base: main (R2 merged 0a238f9). Rev 3 adds the R2 gate findings.

## Scope
1. One brief loader for every task type. Move R2's brief reading out of `reviewMessage` into a shared helper that
   `dispatch` uses for all tasks; review tasks then append the diff and reply format as today. `dispatch` builds the message text from the brief's content. Use `task.briefText` when it is a non-empty string.
   Otherwise read `task.brief` as a file (inject the reader through the adapter deps, the same way R2 injects
   `exec`). Then append R2's diff and reply-format sections as R2 does.
2. Cap the brief at 256 KiB. Over the cap, return `{ ok: false, error: 'a2a_brief_too_large' }` and send no request.
   If the file is unreadable or empty, return `{ ok: false, error: 'a2a_brief_unreadable' }` (R2's code; keep one
   code) and send no request.
   Never send the path alone.
3. The first line of the text is `# Task <task.id>: <task.objective>`, so a worker without the file still sees what
   the task is.
4. **Config must not crash startup.** In `src/runtime-adapter.mjs`, a `loadA2AConfig` error other than a missing file
   leaves the `a2a` adapter unregistered and logs exactly one line to stderr:
   `a2a runtime disabled: data/runtimes.json is invalid (<error message>)`. It never prints file contents or a
   token. A file without an `endpoints` object counts as invalid too. Missing file: unchanged (silent, not
   registered).
5. **R2 gate findings (rev 3).**
   - muse S1: `reviewArtifacts` applies only the bearer-token redaction. Apply the same `redactSecrets` +
     token redaction used everywhere else (`cleanText`) to artifact names and texts.
   - opencode N1: a review task missing `reviewOf.base`, `head` or `reportPath` → `{ ok: false, error:
     'a2a_review_incomplete' }`, no request (today it falls back to a brief-only message, or `verdictPathFor` throws).
   - opencode N3: every successful `dispatch` returns the object ref `{ id, endpoint, tenant? }`, not only review
     tasks, so assessment can poll any A2A task without the original lane. Add `review: true` to the ref for review
     tasks, and make `status` decide "review" from `task.taskType` or `ref.review === true`, never from the
     presence of `ref.endpoint`. A legacy string ref still works when a lane is passed.
6. Token rules unchanged: the brief text goes through the existing redaction before it is returned in any detail
   or error.

5. **R2 gate, both reviewers (S1 / S2).** `loadA2AConfig` rethrows any error except ENOENT, and
   `src/runtime-adapter.mjs` calls it at module import. A malformed or unreadable `data/runtimes.json` therefore
   crashes every process that imports the adapter registry (server, hermes-cli, MCP). Change it so that invalid
   JSON, a read error other than ENOENT, or a missing or non-object `endpoints` returns `null`. Also write one
   line to stderr, `a2a: data/runtimes.json ignored (<error code or 'invalid'>)`, with no file content. The A2A
   adapter is then not registered; agent-dispatch stays registered. Never throw at import.
6. **R2 gate, muse S1.** `reviewArtifacts` redacts only the bearer token. Also pass names and texts through
   `redactSecrets` (already imported in a2a.mjs), as every other returned field does.
7. **R2 gate, opencode N1.** A review task (`taskType: 'review'`) without `reviewOf.base` and `reviewOf.head`, or
   without a report path, returns `{ ok: false, error: 'a2a_review_incomplete' }` and sends no request. It must not
   fall back to a brief-only message or throw.

## Acceptance criteria (each a test, using the in-process fake A2A server)
- [ ] Brief file with known content → the sent message contains that content and not the path.
- [ ] `task.briefText` set → used without reading the file.
- [ ] Non-review task with a brief file → content sent, not the path (today it sends the path).
- [ ] Missing brief file → `a2a_brief_unreadable`, no request sent.
- [ ] Brief over 256 KiB → `a2a_brief_too_large`, no request sent.
- [ ] Malformed runtimes.json → importing/registering does not throw, no `a2a` adapter, one stderr line without file contents; missing `endpoints` → same.
- [ ] reviewArtifacts output passes through redactSecrets (fixture with a secret-shaped string in an artifact text).
- [ ] Review task missing reportPath → `a2a_review_incomplete`, no request.
- [ ] Non-review dispatch returns an object ref without `review`; `status({ ref })` with no lane polls it and does not treat it as a review.
- [ ] Review task: brief, then diff, then reply format, in that order (R2's test still passes).
- [ ] Malformed runtimes.json, an unreadable file, and `{}` without endpoints each give `null`, one stderr line,
      no throw. Importing the registry still lists `agent-dispatch` and not `a2a`.
- [ ] A review artifact whose text contains a provider-key-shaped secret comes back redacted.
- [ ] A review task without base/head → `a2a_review_incomplete`, no request.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/runtimes/a2a.mjs
node --check src/runtime-adapter.mjs
node --test test/a2a-adapter.test.mjs test/runtime-adapter.test.mjs
npm test
```

## Existing tests that touch this area
test/a2a-adapter.test.mjs, test/runtime-adapter.test.mjs, test/a2a-gateway-e2e.test.mjs and test/assessment-runtime-completion.test.mjs. The last
two must pass unchanged; if one fails, stop and report.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.

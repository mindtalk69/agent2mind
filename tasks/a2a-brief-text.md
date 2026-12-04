# Task: R2b — the A2A message carries the brief's text, not its local path

Type: core

## Goal
Live probe on 2026-12-04 against a loopback ADK 2.16.0 agent (`to_a2a`, a2a-sdk 1.4.0): card, `SendMessage`,
`GetTask` and `TASK_STATE_COMPLETED` → `done` all work with our client. But `dispatch` in `src/runtimes/a2a.mjs`
(~264) sends `parts: [{ text: String(task.brief) }]`, and `task.brief` is a **file path on this machine**
(src/assessment.mjs:202; gate review briefs are written to a file at ~1262). A remote A2A worker has no checkout, so
it receives a path and nothing else. R2 assumed the brief text was "already sent".

Files:
- src/runtimes/a2a.mjs
- test/a2a-adapter.test.mjs

## Classification and review
- Incorrect-result impact: moderate (no live lane until R3). One independent reviewer.
- Base: `agent/codex/a2a-review-packaging` (R2).

## Scope
1. `dispatch` builds the message text from the brief's content. Use `task.briefText` when it is a non-empty string.
   Otherwise read `task.brief` as a file (inject the reader through the adapter deps, the same way R2 injects
   `exec`). Then append R2's diff and reply-format sections as R2 does.
2. Cap the brief at 256 KiB. Over the cap, return `{ ok: false, error: 'a2a_brief_too_large' }` and send no request.
   If the file is unreadable or empty, return `{ ok: false, error: 'a2a_brief_missing' }` and send no request.
   Never send the path alone.
3. The first line of the text is `# Task <task.id>: <task.objective>`, so a worker without the file still sees what
   the task is.
4. Token rules unchanged: the brief text goes through the existing redaction before it is returned in any detail
   or error.

## Acceptance criteria (each a test, using the in-process fake A2A server)
- [ ] Brief file with known content → the sent message contains that content and not the path.
- [ ] `task.briefText` set → used without reading the file.
- [ ] Missing file → `a2a_brief_missing`, no request sent.
- [ ] Brief over 256 KiB → `a2a_brief_too_large`, no request sent.
- [ ] Review task: brief, then diff, then reply format, in that order (R2's test still passes).
- [ ] `npm test` green.

## How to verify
```bash
node --check src/runtimes/a2a.mjs
node --test test/a2a-adapter.test.mjs
npm test
```

## Existing tests that touch this area
test/a2a-adapter.test.mjs, test/a2a-gateway-e2e.test.mjs and test/assessment-runtime-completion.test.mjs. The last
two must pass unchanged; if one fails, stop and report.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.

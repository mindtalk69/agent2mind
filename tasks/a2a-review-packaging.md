# Task: R2 — A2A review packaging (diff inline, artifacts named by path)

Type: core

## Goal
Make the A2A adapter usable for review tasks. A review worker over A2A has no checkout, so the
message must carry everything it needs, and its reply must come back as artifacts named by the exact
report/verdict paths that `reviewTaskFor` assigns, so R1's bridge can commit them.

Files:
- src/runtimes/a2a.mjs
- src/runtime-adapter.mjs
- test/a2a-adapter.test.mjs
- test/runtime-adapter.test.mjs

## Classification and review
- Incorrect-result impact: moderate (no live lane until R3).
- Review depth: routine + agy (A2A precision) as extra reviewer.
- Base: main (rev 2, 2026-12-04). R1 and R1b are merged; GW6 (a2a-client-tenant) already sends `tenant` as the JSON-RPC request field.

## Spec
- dispatch: when `task.taskType === 'review'` and `task.reviewOf` has `base` and `head`, append to the
  message text: the brief text (already sent), then a section `## Diff (git diff <base> <head>)` with the
  output of `git -C <projectRoot> diff <base> <head>` (inject `exec`), capped at 400 KiB; over the cap →
  `{ ok:false, error:'a2a_diff_too_large' }` (do not truncate silently). Then a section `## Reply format`
  stating: return exactly two artifacts, named by these paths: `<reportPath>` (markdown) and
  `<verdictPath>` (JSON), using the A2A v1.0 Artifact name field as recorded in
  `docs/research/a2a-2026-12.md`.
- status on `completed`: map each artifact to `{ path: <artifact name>, text: <concatenated text parts> }`;
  non-text parts → leave them out and add `nonTextParts: n` to detail. Return `{ state:'done', artifacts, worktree:false }`.
  Path validation is R1's job; do not filter here beyond requiring a string name.
- Non-review tasks: unchanged.
- Registration (A3 left the adapter unregistered): in `src/runtimes/a2a.mjs` export
  `loadA2AConfig({ file = P.dataFile('runtimes.json') })` → `{ endpoints }` or `null` when the file is
  absent; `src/runtime-adapter.mjs` registers `createA2AAdapter({ endpoints, resolveToken })` only when
  it returns non-null. `resolveToken(tokenRef)` reads the key with `readProviderKey(tokenRef)` from
  `src/provider-vault.mjs` (same 600 key-file convention as providers), never from fleet.json or env.
  Absent file → not registered, no error, no log line.
- **State names (rev 2).** `status` maps only the lowercase 0.3 names (`working`, `submitted`, …). A2A 1.0 servers
  (and ADK 1.x, the R3 pilot target) send `TASK_STATE_SUBMITTED`, `TASK_STATE_WORKING`, `TASK_STATE_COMPLETED`,
  `TASK_STATE_FAILED`, `TASK_STATE_CANCELED`, `TASK_STATE_REJECTED`, `TASK_STATE_INPUT_REQUIRED`,
  `TASK_STATE_AUTH_REQUIRED` (docs/research/a2a-2026-12.md:159). Map each to the same internal state as its
  lowercase twin; keep the lowercase names working. An unknown state stays as today. Do not add `TASK_STATE_RUNNING`
  (the spec rejects it).
- **Vault read (rev 2).** Call `readProviderKey(tokenRef)` with no `envKey`, so the token never comes from the
  environment. If importing provider-vault.mjs into the adapter module creates an import cycle, stop and report.

## Existing tests that touch this area (checked before dispatch)
test/a2a-adapter.test.mjs, test/runtime-adapter.test.mjs, test/a2a-gateway-e2e.test.mjs and
test/assessment-runtime-completion.test.mjs. The last two must pass unchanged. If one fails, stop and report: it is
outside Files.

## Acceptance criteria
- [ ] Test: review dispatch message contains the brief, the diff section with the fake `exec` output, and both paths.
- [ ] Test: diff over 400 KiB → `a2a_diff_too_large`, no request sent.
- [ ] Test: completed task with two text artifacts → `artifacts` with names and texts; a file part → counted, not returned.
- [ ] Test: no runtimes.json → `listAdapters()` has no `a2a`; with a temp file → registered; token comes from the vault reader.
- [ ] Tests: each `TASK_STATE_*` name maps like its lowercase twin; lowercase still works.
- [ ] `npm test` green; no new dependency.

## How to verify
```bash
node --check src/runtimes/a2a.mjs
node --test test/a2a-adapter.test.mjs
npm test
```

## Recovery
- Budget: project default.

## Constraints
- No new dependencies. Token rules from A3 stay (never in returned fields or errors).

# Task: R2 — A2A review packaging (diff inline, artifacts named by path)

Type: core

## Goal
Make the A2A adapter usable for review tasks. A review worker over A2A has no checkout, so the
message must carry everything it needs, and its reply must come back as artifacts named by the exact
report/verdict paths that `reviewTaskFor` assigns, so R1's bridge can commit them.

Files:
- src/runtimes/a2a.mjs
- test/a2a-adapter.test.mjs

## Classification and review
- Incorrect-result impact: moderate (no live lane until R3).
- Review depth: routine + agy (A2A precision) as extra reviewer.
- Base: main after A3 (a2a-client-adapter-fix) and R1 are merged. Depends on: A3, R1.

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

## Acceptance criteria
- [ ] Test: review dispatch message contains the brief, the diff section with the fake `exec` output, and both paths.
- [ ] Test: diff over 400 KiB → `a2a_diff_too_large`, no request sent.
- [ ] Test: completed task with two text artifacts → `artifacts` with names and texts; a file part → counted, not returned.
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

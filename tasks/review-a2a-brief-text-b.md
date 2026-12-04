# Task: independent review b of R2b + R2c (A2A brief text, config safety, refs, redaction)

Type: review

## Goal
R2b's own review gate never ran: its job was superseded by a duplicate submission from a forked coordinator session.
R2c's gate reviewed only the fixture delta. Review the **whole change** independently:

```bash
git diff 87c1a7b8ccedc1408e6627c99453dca79df64f14...agent/codex/a2a-brief-text-fix
```

Briefs: `tasks/a2a-brief-text.md` (R2b rev 3) and `tasks/a2a-brief-text-fix.md` (R2c).

## Focus
1. Brief loading: `briefText` is preferred; otherwise the brief file is read; 256 KiB cap; an unreadable or empty
   brief fails before any request; the path is never sent alone; the `# Task <id>: <objective>` heading.
2. `src/runtime-adapter.mjs`: a malformed or endpoint-less `data/runtimes.json` never throws at import; exactly one
   stderr line, with no file contents and no token.
3. Redaction: `reviewArtifacts` names and texts go through redactSecrets plus token redaction; nothing returned
   or logged carries the bearer token.
4. Refs: every dispatch returns `{ id, endpoint, tenant? }`; `review: true` only for review tasks; `status`
   decides "review" from `task.taskType` or `ref.review`, never from `ref.endpoint`; legacy string refs still work
   with a lane.
5. An incomplete review task fails with `a2a_review_incomplete` before any request.
6. R2c fixture: are behavioural assertions kept, and is nothing weakened?

Files:
- tasks/reviews/a2a-brief-text-review-b-2026-12-04.md
- tasks/reviews/a2a-brief-text-review-b-2026-12-04.verdict.json

## Deliverable
The report, plus a verdict JSON with `verdict` (accept or reject), `reviewer`, `task`, `base`, `head`,
`findings[]` (`id`, `severity` blocking|should-fix|note, `file`, `line`, `summary`), `checks[]` and
`unverified[]`. The report and the JSON must list the same finding ids. Run `npm test` at the head and report
the result.

## How to verify
```bash
node -e 'JSON.parse(require("node:fs").readFileSync("tasks/reviews/a2a-brief-text-review-b-2026-12-04.verdict.json","utf8"))'
```

## Constraints
- Independent review; never edit implementation files.

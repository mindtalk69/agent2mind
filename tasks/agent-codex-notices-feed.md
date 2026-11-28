# Task: one operator notices feed for failures and top-ups (PRD T10d, part a)

Type: core

## Goal
The operator should learn, in plain words, when any agent fails or needs a top-up (operator decision
2026-11-28: every agent, not only DeepSeek; no balance numbers). Today failures are spread over the
coordination inbox (Hermes assessment path only) and the per-run `.agent-status` files that
`agent-dispatch` writes (hand dispatches never reach the inbox: two runs SIGTERM'd at 23:05 on 2026-11-28
left no trace there). Build one feed and its API; the UI (bell, lane badges, Architecture) is a later task
that consumes exactly the API below.

Files:
- src/notices.mjs (new file)
- src/server.mjs
- test/notices.test.mjs (new file)

## Scope
- In scope:
  1. `src/notices.mjs`:
     - `noticeFor(failure, { agent, task })` → `{ kind, severity, title }` from the class returned by
       `classifyFailure` (src/delegation.mjs:657). Plain words, agent display name capitalised as the id:
       `credits` → kind `top-up`, high, `"<agent> needs a top-up"`;
       `rate_limit` → `plan-limit`, medium, `"<agent> hit its plan limit - resets in <n> min"` or
       `"... - reset time unknown"` (`failure.resetMinutes`);
       `auth` → `sign-in`, high, `"<agent> needs to sign in again"`;
       `network` → `failure`, medium, `"<agent> could not reach its provider"`;
       `context` → `failure`, medium, `"<agent>: the task is too large for its model"`;
       `timeout` → `failure`, medium, `"<agent> ran out of time on <task>"`;
       `killed` → `failure`, medium, `"<agent> was stopped before finishing <task>"`;
       `task` → `failure`, medium, `"<agent> could not finish <task>"`;
       `unknown` → `failure`, medium, `"<agent> failed on <task> - cause unknown"`.
       No balance amounts or currencies in any title.
     - `runFailures({ roots = P.PROJECT_ROOTS, readLogTail })`: for each `<root>/.worktrees/<project>/<dir>/.agent-status`
       with `state=failed`, parse `agent`, `exit`, `commits`, `finished`; read the last 64 KB of the sibling
       `<root>/.worktrees/<project>/<dir>.dispatch.log`; `classifyFailure({ log, exitCode, commits })`.
       Return `{ source: 'run', project, branch: <dir>, agent, at: finished, failure }`. Missing/unreadable
       files are skipped, never thrown.
     - `inboxNotices(events)`: from `readCoordinationInbox` events take `supervision.report` with status
       `provider-credit` (kind `top-up`, its detail is already plain words; `info` severity = topped up → kind
       `recovered`), `auto-recovered` (kind `recovered`, info; title from `data.autoRecovery`:
       `"<from> failed (<class>) - task moved to <to>"`), `awaiting-orchestrator` / `blocked` (kind `failure`,
       high, title = first 140 chars of detail), `fleet-audit` (kind `audit`, its severity, title = detail up to
       the first " · /"). Ignore other statuses.
     - `collectNotices({ events, runs, dismissed = {}, now, limit = 100 })` → `{ notices, unread }`. Each notice:
       `{ id, at, kind, severity, title, agent|null, project|null, branch|null, moved: { from, to }|null, source }`.
       `id` = stable sha1 (first 12 hex) of source + project + branch/event id. Newest first, at most `limit`;
       `unread` = count of notices not in `dismissed` with severity high or medium.
     - Dismiss store `data/notices-state.json` (P.dataFile, mode 600, tmp + rename): `{ dismissed: { <id>: <iso> } }`;
       `readDismissed()`, `dismissNotices({ ids, all, notices })`.
  2. `src/server.mjs`: `GET /api/notices` → `{ ok: true, at, notices, unread }` (events from
     `readCoordinationInbox({ limit: 200 })`, runs from `runFailures()`); `POST /api/notices/dismiss` with JSON
     `{ ids: [...] }` or `{ all: true }` → `{ ok: true, unread }`. Place them next to `/api/coordination/inbox`
     (around line 437) and use the same auth / same-origin / body-size handling the neighbouring POST routes use.
     Validate `ids` (array of up to 200 strings matching `/^[0-9a-f]{12}$/`); anything else → 400.
- Out of scope - do NOT touch: public/ (UI is part b), src/delegation.mjs, src/coordination.mjs, the inbox file,
  `.agent-status` files, other routes.

## Acceptance criteria
- [ ] Tests: every failure class maps to the kind/severity/title above, and no title contains a digit except
      the rate-limit reset minutes; `runFailures` on a temp tree with a failed status + log (402 / "insufficient
      balance" text → credits/top-up, exit 143 → killed) and a done status (ignored); `inboxNotices` for each
      status; `collectNotices` ordering, limit, stable ids, unread excludes dismissed and info; dismiss store is
      mode 600 and survives a reload; POST validation rejects bad ids.
- [ ] Real output: `node -e` (or a small script) printing `collectNotices` for this host - paste the first 10
      titles in the report (the two killed runs from 23:05 may already be cleaned up; say what you see).
- [ ] `npm test` green; `node --check` on changed files.

## How to verify
```bash
node --check src/notices.mjs && node --check src/server.mjs
node --test test/notices.test.mjs
npm test
```

## Constraints
No new dependencies. Read-only except the dismiss store. Never print log contents beyond the classified
signal (logs can hold secrets; `classifyFailure` keeps 160 chars - keep that limit). Tests that spawn
`src/server.mjs` must pass `A2M_FLEET_AUDIT: 'off'`. Do not start servers on 7317/7417.
Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default. Reviewers: codebuddy + muse.

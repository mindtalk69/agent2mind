# Review: notices-feed-fix (codex, head 262a0d0 over base c407b50)

Reviewer: muse · date: 2026-11-29 · type: independent review (read-only; only the two report files written)
Brief: `tasks/agent-codex-notices-feed-fix.md` (goal: fix S1 audit-flood + surface done/0-commit provider refusals with absolute reset time)
Direction checked: AGENTS.md "Current direction" rule 10 (karpathy-guidelines: think first, simplicity, surgical changes, verify).

## Verdict: accept

No blocking findings. Both brief items are implemented exactly as specified, with tests that reproduce the
brief's acceptance cases, and the full suite is green.

## What was reviewed

`git diff c407b50 262a0d0` touches exactly two files (58 insertions, 9 deletions), both in scope:

- [src/notices.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-notices-feed-fix/src/notices.mjs)
- [test/notices.test.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-notices-feed-fix/test/notices.test.mjs)

Out-of-scope files untouched as required: `src/delegation.mjs`, `src/server.mjs`, `public/`, API shape unchanged.
`git diff --name-only` confirms only the two files above.

## Brief item 1 — audit flood (S1): fixed, confirmed

Requirement: `collectNotices` keeps only the newest `audit` notice per project; audits never count as unread.

- Implementation ([src/notices.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-notices-feed-fix/src/notices.mjs:142)): after the
  newest-first sort, a first-wins-per-project `Set` filter drops older same-project audits, then `limit` applies
  (dedup-before-slice, so the page holds the newest per project rather than an arbitrary subset).
  `unreadCount` ([src/notices.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-notices-feed-fix/src/notices.mjs:127)) excludes `kind === 'audit'`.
- Test `only the newest audit per project appears and audits do not count as unread` feeds 4 same-project audits
  (16:06Z, 16:08Z, 16:09Z-equivalent `09:09:00-07:00`, 23:08:30+07:00) + 1 other-project audit + 1 blocked event with
  `limit: 3`, and asserts titles `['Latest audit', 'Other project audit', 'Worker stopped']` — i.e. the newest
  same-project audit wins — and `unread` equals the blocked-only baseline. This is the S1 scenario (many duplicate
  audits, unread dominated by them) reduced to a deterministic unit case. Passes.

## Brief item 2 — done/0-commit provider refusals: fixed, confirmed

Requirement: `runFailures` also includes `state=done` + `commits=0` runs whose log classifies as `rate_limit`,
`credits`, or `auth`; absolute `reset at <date time> UTC+N` parsed in notices.mjs into `resets YYYY-MM-DD HH:MM UTC+N`.

- Implementation ([src/notices.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-notices-feed-fix/src/notices.mjs:62)): `doneWithoutCommits`
  gate is `state === 'done' && status.commits === 0` — `parseAgentStatus` ([src/runs.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-notices-feed-fix/src/runs.mjs:37))
  coerces `commits` with `Number(...)`, so the strict `=== 0` comparison is sound. Non-refusal done runs are still
  skipped (line 69 allowlist), and done runs *with* commits are still ignored (gate requires 0). No `delegation.mjs` edit.
- The 429 line from the brief classifies correctly: `classifyFailure` ([src/delegation.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-notices-feed-fix/src/delegation.mjs:652))
  matches `\b429\b` → `rate_limit` before the network rules, so the codebuddy log qualifies.
- Regex (line 71) `/\bresets? at (\d{4}-\d{2}-\d{2} \d{2}:\d{2})(?::\d{2})? UTC([+-]\d{1,2})\b/i` matches the brief's
  log (`reset at 2026-11-29 14:02:12 UTC+8`; optional `:SS` consumed, `+8` captured) and `noticeFor` (lines 18–20)
  prefers `resetAt`, keeping `resets in <n> min` / `reset time unknown` otherwise.
- Observed (independent `node -e` probe, not just the repo test):
  `Codebuddy hit its plan limit - resets 2026-11-29 14:02 UTC+8` — byte-identical to the brief's expected title.
  Relative (`resets in 30 min`) and unknown forms still render as before.
- Test `done runs without commits surface only provider refusals` covers all four brief sub-cases: 429 done/0-commit
  → plan-limit with the exact absolute title; credits and auth done/0-commit → surfaced; normal-log and network-log
  done/0-commit → ignored; done run *with* commits + 429 → ignored. Passes.

## Karpathy-guidelines (rule 10)

- Simplicity: ~15 lines of logic, no new dependency, no new abstraction; absolute-reset parsing is one inline regex
  where the brief told it to live (notices.mjs, not delegation.mjs).
- Surgical: every changed line traces to brief item 1 or 2; neighbouring wording, inbox projection, dismiss store,
  and routes untouched. The `writeRun` helper change (parametrised `commits`) and the renamed test title
  (`read only the failed run` → `read bounded sibling tails`) serve the new cases.
- Goal-driven: each brief acceptance case has a failing-first test; verified green before and after via the full suite.

## Findings

### N1 (note) — null-project audits share one dedup bucket — [src/notices.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-notices-feed-fix/src/notices.mjs:142)

Scenario: two `fleet-audit` events with `project: null` (inbox defaults missing project to `null` at
[src/notices.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-notices-feed-fix/src/notices.mjs:89)) — only the newest is kept
(probed: 2 null-project audits → 1 notice). This is the natural reading of "newest per project" (null is one key)
and real audit events carry a project, so no action needed. Recording only so the bucketing choice is explicit.

### N2 (note) — absolute reset without a UTC offset falls back to relative/unknown — [src/notices.mjs](/home/orca/projects/.worktrees/agent2mind/agent-muse-review-notices-feed-fix/src/notices.mjs:71)

Scenario: a log reading `reset at 2026-11-29 14:02 UTC` (no `+N`) does not match the regex and renders
`resets in <n> min` or `reset time unknown`. The brief's only example carries `UTC+8` and the fallback preserves
prior behaviour, so this is acceptable. Not raised above note because no brief case requires it.

## Checks performed

- `node --check src/notices.mjs` — pass.
- `node --test test/notices.test.mjs` — 7/7 pass (incl. the 2 new tests).
- `npm test` — 1308/1308 pass, 0 fail.
- `git diff c407b50 262a0d0 --stat/--name-only` — only `src/notices.mjs`, `test/notices.test.mjs`; no
  `delegation.mjs`/`server.mjs`/`public/` changes; API shape unchanged.
- Independent `node -e` probes: exact brief title reproduced; relative/unknown reset titles unchanged;
  null-project audit bucketing observed (see N1).
- Source reads: `parseAgentStatus` numeric `commits` coercion, `classifyFailure` rule order (429 → rate_limit),
  auth/credits signals for the 401/402 sub-cases.

## Areas not verified

- Live-host feed output (original T10d acceptance asked for pasted real titles): no live `.worktrees` run with the
  codebuddy 429 state exists in this worktree, and spinning up servers on 7317/7417 or hitting the network was out
  of bounds. Covered instead by the fixture-based tests plus the title probe above.
- The S1 production ratios (48/55 notices, 44/51 unread) predate this diff and cannot be re-observed here; the
  dedup mechanism that fixes them is unit-verified.
- UI consumption (part b: bell, badges) is explicitly a later task and was not reviewed.

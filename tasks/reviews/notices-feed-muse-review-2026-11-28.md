# Review: notices-feed (agent/codex/notices-feed @ c407b50 vs base 5f20fa3)

**Verdict: ACCEPT** — no blocking findings. One should-fix (S1, audit dedup) and one note (N1, auth layering).
**Reviewer:** muse/spark · **Task:** notices-feed · **Base:** 5f20fa3 · **Head:** c407b50
**Brief:** `tasks/agent-codex-notices-feed.md` · **Worker:** codex

## Scope kept

`git diff 5f20fa3 c407b50 --stat` touches exactly three files: new `src/notices.mjs`
(162 lines), `src/server.mjs` (+22, two route blocks next to `/api/coordination/inbox`),
new `test/notices.test.mjs` (196 lines). No `public/`, `delegation.mjs`,
`coordination.mjs`, inbox-file, or other-route changes. No new dependencies.
Surgical per karpathy rule 3; `O_NOFOLLOW`/`wx`-tmp+rename/600-mode handling shows
rule 1 (think before coding) was applied to the security-sensitive paths.

## What passes (verified by running, not by reading)

- `node --check src/notices.mjs && node --check src/server.mjs` — clean.
- `node --test test/notices.test.mjs` — 5/5 pass (exact wording per failure class +
  digit rule; runFailures credits/killed/missing-log/done + 64 KB tail-byte assertion;
  all six inbox statuses + moved/agent/branch projection; ordering/limit/stable-ids/
  unread-excludes-dismissed-and-info; full route test incl. 401/403/400 matrix, 600
  mode, reload survival).
- `npm test` — **1306/1306 pass**, 0 fail.
- Live `collectNotices` on this host — 200 events, 5 runs → **55 notices, unread 51**,
  kinds `{"audit":48,"failure":7}`, reproducing the lead's numbers exactly. First 10
  titles (all audit, newest first):
  1. `[audit/medium] smartlib-mini :: Summary: 7 lanes · 2 ok · 5 stale · 0 not routable · flags changed 2026-11-28T10:37:13.691Z`
  2. `[audit/medium] bestindo_app :: (same shape)`
  3. `[audit/medium] bedool :: Summary: 6 lanes · 5 ok · 1 stale · ...`
  4. `[audit/high] agentcv :: Summary: 11 lanes · 4 ok · 4 stale · 3 not routable · ...`
  5. `[audit/high] Agent_Socialmedia :: (same shape)`
  6. `[audit/info] agent2mind-orca :: Summary: 2 lanes · 2 ok · 0 stale · ...`
  7. `[audit/medium] altrovis-website :: Summary: 3 lanes · 2 ok · 1 stale · ...`
  8. `[audit/medium] smartlib-basic :: Summary: 5 lanes · 3 ok · 2 stale · ...`
  9. `[audit/info] bais-malware :: Summary: 7 lanes · 7 ok · 0 stale · ...`
  10. `[audit/high] agent2mind :: Summary: 10 lanes · 6 ok · 1 stale · 3 not routable · ...`
- The 7 failures: 2 inbox high ("Hermes held g3-fix …", "Hermes held
  readiness-loop-hardening …") + 5 run failures (Kimi/Hermes/Codex ×2 unknown-cause,
  1 Codebuddy killed) — matches the lead's 2-held + 5-worktree split.
- Brief acceptance spot-checks: 402/"insufficient balance" log → credits/top-up and
  exit 143 → killed are covered by the committed `runFailures` test (temp tree, real
  assertions); digit rule holds for `noticeFor` titles; zero balance-like titles in
  the live 55 (`/\$|balance|USD|credit/i` → 0 hits; the digits present are lane
  counts from audit detail, not balances).

## Findings

### S1 (should-fix) — fleet-audit duplicates swamp the feed; keep only the newest audit per project
**File:** `src/notices.mjs:106-113`

`inboxNotices` keys audit ids by event id (`noticeId('inbox', project, event.id)`),
so every repeated audit run for the same project yields a separate notice. Live data:
12 projects × 4 identical-title copies = 48 audit notices of 55 total, and 44 of the
51 unread are audits (`medium:30, high:14`). The 7 real failures sit below a wall of
copies, and `limit = 100` is half-consumed by one audit family (a fifth repeat run
would start pushing failures off the page entirely).

Concrete scenario: the 2026-11-28 double-run bug wrote 4 audit events per project;
`collectNotices` returns all 4 per project (verified: every project in the per-project
breakdown shows exactly 4 copies, same title, newest `2026-11-28T16:01:45.405Z`), so
an operator dismissing "the audit" must dismiss it 4× per project — 48× total —
before `unread` reflects only actionable items.

Suggested fix (follow-up task, not this branch): in `collectNotices`, dedupe
`kind === 'audit'` to the newest notice per project before sort/limit. This stays
within the brief's id/unread contract; only the duplicate rows disappear. Whether
audits should count toward `unread` at all is a product call — the severity-based
`unread` rule is brief-specified, so I do not ask to change it; dedup alone removes
36 of the 44 audit unread without touching the rule.

### N1 (note) — dismiss same-origin check is additive, not a substitute; neighbours rely on the global gate alone
**File:** `src/server.mjs:433,480-481`

Lead Q2 answered: the global `authorized()` gate (token / loopback, line 433) runs
at the top of the handler for **every** route, including both `/api/notices` routes.
The dismiss route's same-origin check (lines 480-481) is the *only* origin check in
the file — neighbouring POST routes such as `/api/hooks/claude` have none and rely
solely on the global gate. So dismiss gets global-auth **plus** same-origin: strictly
stricter than its neighbours, and exactly what the brief asked for ("same auth /
same-origin / body-size handling the neighbouring POST routes use" — body handling
is the shared `body()` helper with the 2 MB cap). No mismatch, no action needed.
Recorded here so the next reader does not mistake the extra check for a missing
global gate.

## Lead notes confirmed (not findings)

- **T10d gate-push scope escalation: false positive, confirmed.** The two flagged
  files are genuinely new (`new file mode` in the diff for both) and the brief lists
  exactly them as `Files:` with "(new file)". Nothing out of scope was touched.
- **600 store (Q3): not flagged per lead instruction.** `dismissNotices`
  (`src/notices.mjs:148-161`) writes tmp + `wx` + rename at mode 600, `mkdir` 700;
  the route test asserts `statSync mode & 0o777 === 0o600` and reload survival.
  Readable-test exemption + `.gitignore` are merge-time lead actions.
- **No balance numbers (Q4): confirmed.** Zero of 55 live titles match
  `/\$|balance|USD|credit/i`; `noticeFor` never interpolates amounts and the test
  asserts the digit rule per class.
- **Log privacy (Q5): confirmed.** `runFailures` feeds the 64 KB tail only into
  `classifyFailure`, whose signal is capped at 160 chars
  (`src/delegation.mjs:658-659`); `collectNotices` drops the `signal` entirely —
  notices carry only kind/severity/title/agent/project/branch. The committed test
  asserts the exact run object shape, so no log text can leak through later edits
  without failing the test.

## Checks performed

`node --check` on both changed source files; `node --test test/notices.test.mjs`
(5/5); full `npm test` (1306/1306); live `collectNotices` reproduction with counts,
first-10 titles, failure breakdown, audit per-project copy counts, balance-title
grep, and audit severity split; `authorized()` + origin-check inspection for Q2;
`classifyFailure` 160-char cap read for Q5; diff-scope check for the gate-push
question.

## Not verified

- Part-b UI consumers of `GET /api/notices` (out of scope for this task).
- Dismiss POST against a live server on this host (constraint: no servers on
  7317/7417); the committed route test covers the same paths on an ephemeral port,
  including 401/403/400 and the 600-mode reload.
- `runFailures` against multi-root layouts beyond the temp-tree test and this host's
  `.worktrees` (missing/unreadable-file skip logic is unit-tested, not host-varied).

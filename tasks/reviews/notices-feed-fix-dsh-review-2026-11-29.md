# Notices-feed-fix independent review (dsh) — T10d part a

- Date: 2026-11-29
- Type: independent read-only review of `agent/codex/notices-feed-fix`. No implementation file was changed, no server was started on 7317/7417, no external network was used.
- Full review base: `5f20fa3` (before the feature). Head: `262a0d0` (`agent/codex/notices-feed-fix`, `agent(codex): agent/codex/notices-feed-fix`). Fix-only parent: `c407b50` (`agent/codex/notices-feed`).
- Diff reviewed: `git diff 5f20fa3 262a0d0` in full — `src/notices.mjs` (+176, new), `src/server.mjs` (+22), `test/notices.test.mjs` (+231, new). Fix-only diff `git diff c407b50 262a0d0` — `src/notices.mjs` (+26/−9), `test/notices.test.mjs` (+41/−3).
- Briefs: `tasks/agent-codex-notices-feed.md` and `tasks/agent-codex-notices-feed-fix.md` (both on main); AGENTS.md § "Current direction" rule 10 (karpathy-guidelines); lead notes.

## Verdict

**REJECT.** The fix's own unit tests pass (7/7), the full suite passes (1308/1308), the live feed reproduces the lead's 19 notices / 7 unread, and the audit dedupe, unread exclusion, dismiss store and route auth behave as briefed. However, the feed reads the wrong log file: `runFailures` reads `.dispatch.log`, while `agent-dispatch` writes the agent's provider output to `.agent.log` and only the wrapper summary to `.dispatch.log`. On this host that misclassifies **4 of 5 real failed runs** as "cause unknown" instead of `rate_limit` / `credits`, and the motivating codebuddy `done` / `0 commits` 429 is still invisible. The fix's regression test writes the 429 to `.dispatch.log`, so it passes without exercising the real layout. One blocking finding and one should-fix.

Karpathy-guidelines/scope check: the fix is surgical (only the brief's two files), adds no dependency, keeps the 64 KB tail and the classification-only output, and does not widen scope. The failure is an integration mismatch between the notice reader and the dispatcher's log layout, not overengineering.

## Findings

### B1 (blocking) — `runFailures` reads the wrong log, so real provider failures are still invisible

**File:** `src/notices.mjs:67` (read); the filter that drops the unclassified run is `src/notices.mjs:69`.

`runFailures` reads the sibling `<root>/.worktrees/<project>/<dir>.dispatch.log`. The dispatcher does **not** put the agent's output there: `/usr/local/bin/agent-dispatch:172` runs the agent with `>> .agent.log 2>&1`, and `.dispatch.log` is only the background wrapper's stdout (`:138-139`), which ends with the `[done]` / `[failed]` summary (`:204`). For a failed run the summary has the exit code and commit count but not the provider text; for a `done` / `0 commits` run the summary has even less.

Concrete scenario verified on this host (read-only): the live feed has 5 run notices, 4 of them "cause unknown". The same 64 KB tail of each run's `.agent.log` says something else:

| Run | Live feed class / title | `.agent.log` class (signal) |
|---|---|---|
| `bais-malware` / `agent-kimi-t9-review-t12` | `unknown` — "Kimi failed on ... - cause unknown" | `rate_limit` ("usage limit") |
| `sapa-bnn` / `agent-codex-review-pr15-akses` | `unknown` — "Codex failed on ... - cause unknown" | `rate_limit` ("rate limit") |
| `sapa-bnn` / `agent-codex-review-pr15-push` | `unknown` — "Codex failed on ... - cause unknown" | `credits` ("402") |
| `sapa-bnn` / `agent-hermes-sweep-3` | `unknown` — "Hermes failed on ... - cause unknown" | `rate_limit` ("rate-limit", reset in 49 min) |
| `sim-koreksi` / `agent-codebuddy-konverter-bakeoff` | `killed` — correct | `killed` (exit 143) |

The exact codebuddy case from the fix brief is the same shape: `agent-dispatch` writes `state=done exit=0 commits=0` after the agent exits 0, while the `429 usage exceeds frequency limit` line is in `.agent.log`. A temporary-tree probe with that status and the 429 in `.agent.log` (and only the wrapper summary in `.dispatch.log`) returns `runs: []` — the fix still does not see the motivating case. The fix's `done/0` branch is correct, but it is fed the wrong file.

Fix: read the agent's `.agent.log` tail (as `src/completion.mjs:44` already does) and use `.dispatch.log` only as a fallback; keep the 64 KB bound and pass it only to `classifyFailure` so no raw log text reaches a notice. A small brief amendment to the feature's `.dispatch.log` sentence is appropriate because the production layout is `.agent.log`.

### S1 (should-fix) — the regression test fixtures the wrong log file and hides B1

**File:** `test/notices.test.mjs:24` (helper); the new assertion is `test/notices.test.mjs:77-94`.

`writeRun` writes the supplied `log` to `${dir}.dispatch.log`. The new test's 429 case therefore puts the provider text in the one file the real dispatcher uses only for its summary. The test passes, but it would still pass with `.dispatch.log` unchanged and `.agent.log` containing the real 429 — which is exactly the production failure. The bounded-read assertion at `test/notices.test.mjs:74` also pins `.dispatch.log`, so a fix that reads `.agent.log` will have to update it.

Fix: write the wrapper summary to `.dispatch.log` and the 429 / 402 / 401 text to `.agent.log`, then assert the plan-limit / top-up / sign-in notice. Add one failed-run case (for example the kimi or hermes 429) so the existing `failed` path is covered with the real log file as well.

## Lead notes confirmed (not findings)

- **19 notices / unread 7, 12 newest audits.** Reproduced exactly: 200 inbox events, 5 runs, 19 notices, unread 7; the 12 audits are one per project after dedupe, and the 7 failures are 2 inbox `blocked`/`awaiting-orchestrator` plus 5 run failures.
- **Newest audit per project.** `collectNotices` sorts globally, keeps the first audit per `project`, then applies `limit` (`src/notices.mjs:141-148`); the focused test covers four copies for one project and one for another. Audits are excluded from `unread` by `kind` (`src/notices.mjs:127`).
- **Route auth / same-origin / body size / validation.** The global `authorized()` gate runs for every route (`src/server.mjs:433`); the dismiss route adds the same-origin check at `src/server.mjs:480-481`, uses the shared 2 MB `body()` helper, accepts only `{ ids: [...] }` (≤200 lowercase 12-hex strings) or `{ all: true }`, and returns 400 otherwise (`src/server.mjs:484-489`). The route test covers 401, 403 and the 400 matrix, plus mode-600 state and reload survival.
- **No balance numbers.** `noticeFor` titles are the briefed plain words; the live 19 titles contain no `$`/balance/currency. The audit titles contain lane counts and timestamps, which are audit detail, not balances.
- **Log tails classified only.** The tail is passed to `classifyFailure`; only `kind` / `severity` / `title` reach a notice, and the 160-char `signal` is not exposed. This privacy property holds even though B1 reads the wrong file.
- **Dismiss store 600.** `src/notices.mjs:168-173` writes a `wx` tmp file at mode 600 and renames; the route test asserts `mode & 0o777 === 0o600` and a reload. The `test/readable.test.mjs` exemption for `data/notices-state.json` and the `.gitignore` entry are the lead's stated merge actions, not branch defects.
- **Gate-push scope escalation is the known new-file false positive.** The diff touches exactly `src/notices.mjs`, `src/server.mjs` and `test/notices.test.mjs`; both new files are in the brief's `Files:`. `git diff --check` is clean.

## Checks performed

- Read `git diff 5f20fa3 262a0d0` in full and the fix-only `git diff c407b50 262a0d0`; read the surrounding `src/notices.mjs`, the notices routes and `authorized()` in `src/server.mjs`, `classifyFailure` in `src/delegation.mjs`, `parseAgentStatus` in `src/runs.mjs`, `dataFile`/`PROJECT_ROOTS` in `src/paths.mjs`, and `test/notices.test.mjs`.
- `node --check src/notices.mjs && node --check src/server.mjs && node --check test/notices.test.mjs` → pass.
- `node --test test/notices.test.mjs` → **7 tests, 7 pass, 0 fail**.
- `npm test` → **1308 tests, 1308 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo** (19.4 s).
- Live `collectNotices` with `readCoordinationInbox({ limit: 200 })`, `runFailures()` and `readDismissed()` → **200 events, 5 runs, 19 notices, unread 7**; 12 audits, 7 failures.
- Real failed-run comparison: `classifyFailure` on the same 64 KB tail of `.agent.log` vs `.dispatch.log` for the five live runs → 4 feed classes differ (`rate_limit`, `rate_limit`, `credits`, `rate_limit`), 1 matches (`killed`).
- Temp-tree probes: `done` / `commits=0` + 429 in `.dispatch.log` → plan-limit with `resets 2026-11-29 14:02 UTC+8`; 402 → top-up; 401 → sign-in; normal log → ignored; `done` + commits=1 + 429 → ignored. `done` / `commits=0` + 429 in `.agent.log` with a wrapper summary in `.dispatch.log` → **no run** (B1).
- Diff scope: `git diff --name-status 5f20fa3 262a0d0` → 3 files; `git diff --stat c407b50 262a0d0` → 2 files, +58/−9; `git diff --check` clean.
- Inspected `/usr/local/bin/agent-dispatch:138-139,172,204` to confirm `.dispatch.log` is the wrapper summary and `.agent.log` is the agent output.
- Karpathy/scope check: surgical two-file fix, no new dependency, no speculative API, tests cover the added branches. Rule 1 (think before coding) is the gap behind B1: the brief's `.dispatch.log` assumption was not checked against `agent-dispatch`'s actual output layout.

## Areas not verified

- No live dashboard POST on 7317/7417; the route test uses an ephemeral port on 127.0.0.1. The HTTPS/Tailscale Serve path (`x-forwarded-proto`, Host preservation) was not exercised.
- The real codebuddy `done` / `0 commits` 429 worktree was not present on this host; it was reconstructed from the dispatcher's layout and the routing-log evidence. The live runs were read from their current `.agent.log` / `.dispatch.log` files.
- The `npm test` run happened before any real dismissal, so `data/notices-state.json` did not exist. After a live dismissal the 600 file is expected to fail `test/readable.test.mjs` until the lead's exemption and `.gitignore` entry land.
- The feed/page-limit behavior beyond this host's 19 notices was not exercised; `unread` and `{ all: true }` are computed over the returned page (`src/notices.mjs:148-149,164`), so a host with more than 100 actionable notices could cap the badge and the "all" dismissal.
- No external network, live JEV/provider call, or real agent dispatch was used; the dispatcher log-layout evidence is from the installed `/usr/local/bin/agent-dispatch` and the current worktrees.

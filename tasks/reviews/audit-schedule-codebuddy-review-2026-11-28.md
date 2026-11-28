# Independent review — codex audit-schedule (T10c trigger)

- Branch: `agent/codex/audit-schedule`, base `a48c1f0`, head `f0e3bb2`
- Brief: `tasks/agent-codex-audit-schedule.md`; rules: AGENTS.md "Current direction" 10 + `.agents/skills/karpathy-guidelines/SKILL.md`
- Reviewer: codebuddy/hy3 — **Verdict: accept** (no blocking or should-fix findings; three notes)

## Scope and diff

`git diff --name-status a48c1f0 f0e3bb2` = 7 files, exactly the brief's Files list:

```
A  src/audit-schedule.mjs          (brief: "(new)")
M  src/cli.mjs
M  src/coordination.mjs
M  src/fleet-audit.mjs
M  src/server.mjs
A  test/audit-schedule.test.mjs    (brief: "(new)")
M  test/fleet-audit.test.mjs
```

No implementation file was touched by this review. Out-of-scope modules (`provider-credit.mjs`, `openrouter.mjs`, `assessment.mjs`, `capacity.mjs`, `capabilities.mjs`, fleet.json/env.sh/systemd) are unmodified.

**Gate-push escalation — both confirmed false positives:** the "scope" hit comes from the two `(new)` suffixes in the brief's own file list; the "test_skipped" hit comes from the word *only* in the test title `manual audit forwards the scan home and since window and refreshes only when requested`. Both full and focused runs report `skipped 0`.

## Verification counts

| Command | Result |
| --- | --- |
| `node --check` on the 5 changed `src/*.mjs` files | 5/5 pass |
| `node --test test/audit-schedule.test.mjs test/fleet-audit.test.mjs test/coordination.test.mjs` | 39 tests, 39 pass, 0 fail, 0 skipped |
| `npm test` | 1276 tests, 1276 pass, 0 fail, 0 skipped |
| `node src/cli.mjs audit agent2mind` / `--json` | both exit 0, output pasted below |
| `scanAllAsync()` timing probe (read-only) | 5135 ms; 16 projects, 12 with `fleet.lanes` |

CLI output (head, same credit cache state as main — cache absent here, so `credits not checked`):

```
# Fleet audit — agent2mind

Generated 2026-11-28T15:40:33.479Z · agent evidence 2026-11-28T15:39:18.918Z · credits not checked

Summary: 10 lanes · 6 ok · 1 stale · 3 not routable · flags changed 2026-11-28T10:37:13.691Z

| Lane | Pin | Live | Last run used | External | Credit | Verdict |
| --- | --- | --- | --- | --- | --- | --- |
| codex / core implementation | gpt-6.2-sol | gpt-6.1-sol | gpt-6.2-sol (agent-codex-audit-schedule) 2026-11-28 15:11 | matched (...) | — | ok |
| dsh / review & second opinion | deepseek-v4-pro | deepseek-v4-pro | — | matched (...) | unknown | ok |
| copilot / core implementation | mai-code-2 | fusion | mai-code-2 (agent-copilot-store-cache-fix) 2026-11-28 10:38 | none (...) | — | stale |
...
```

`--json` prints the same report with the intentional N4 addition (`"credit": { "status": "unknown", "provider": null }` on unmapped agents).

## Lead's six checks

1. **2.5 s warm-up / full scan** — confirmed; see N1. `startAuditSchedule` (`src/audit-schedule.mjs:210`) mirrors `startCoordinationSupervisor`; the tick is awaited off the HTTP request path, all child processes go through the 4-way queue in `src/scan.mjs:571`, timers are `unref()`d, so the 7417 request handlers are not blocked. Measured scan alone is ~5.1 s.
2. **No provider key read/logged** — confirmed. `src/audit-schedule.mjs` imports only `refreshProviderCredits`, `readProviderCredits`, `AGENT_BILLING`, `billingProvider`; no key/vault/env import, no key in report/inbox; the server log line prints only severity/project/detail.
3. **Top-up notices** — confirmed. `creditNotice` emits exactly the brief's strings with mapped display names; the test asserts `!/\d|USD/` on every detail and one post per transition (ok→empty high, staying empty none, empty→ok info).
4. **Modes** — confirmed. Test asserts report file, state file and inbox file are `0o600` and the report dir is `0o700`; `writePrivate` uses tmp+rename with `wx`/600 and mkdir 700.
5. **Failure isolation** — confirmed. Test makes `dispatchRuns` throw for `broken` and asserts the later `good`/`stale`/`blocked` projects are still audited and posted; credit refresh failure is likewise isolated.
6. **`NODE_TEST_CONTEXT` guard** — confirmed. `src/server.mjs:381` checks `A2M_FLEET_AUDIT`, `NODE_TEST_CONTEXT` and `NODE_ENV !== 'test'`, matching the existing geo guard at `:1463`. Empirically verified `node --test` sets `NODE_TEST_CONTEXT=child-v8` in test children (and thus in server children spawned by tests), so no test starts the schedule.

## Findings

### N1 — note — `src/audit-schedule.mjs:210` — startup warm-up does a full scan plus audits

The first tick fires 2.5 s after server start and runs `scanAllAsync()` (measured 5.1 s here: 16 projects, 12 with lanes), then one provider refresh and up to 12 project audits with report writes and inbox posts, before the first hourly interval. Concrete scenario: restarting the 7417 dashboard starts this burst while the UI is loading; requests still get served (no awaited work on the request path, child processes capped at 4), but expect a several-second wave of subprocesses and up to 12 `data/fleet-audit/*.md` writes right after boot. This is the shape the brief mandates, so no change recommended; operators can disable it with `A2M_FLEET_AUDIT=off`.

### N2 — note — `src/fleet-audit.mjs:248` — N4 changes `--json` bytes for unmapped agents

`creditOf` now returns `{ status: 'unknown', provider: null }` instead of `null` for agents with no billing provider. Concrete scenario: `node src/cli.mjs audit agent2mind --json` now shows that object for `codex`, `muse`, etc., where main omitted the field; Markdown still renders `—` (`src/fleet-audit.mjs:404`). So "CLI output identical to main" is true for Markdown and billed lanes but not byte-for-byte JSON. This is explicitly required by brief item 5 (r1 N4), so it is not a defect.

### N3 — note — `src/audit-schedule.mjs:151` — duplicate credit events if inbox writes fail persistently

`lastStatus` advances only when `appendCoordinationInbox` succeeds, while `recordCoordination` is attempted first and independently. Concrete scenario: an unwritable `AGENT2MIND_COORDINATION_INBOX` while the coordination log is writable → each 6-hour tick re-records the same `empty` transition as a new high `provider-credit` event in the log. This preserves "post once per state change" only when delivery succeeds; with best-effort delivery it becomes "post until delivered". Low impact and consistent with the authoritative-log design; not blocking.

## Karpathy-rule review (rule 10)

- **Think before coding / surface assumptions** — assumptions that need no new choice were stated in the brief; the implementation follows the prescribed structure rather than inventing policy (e.g. no re-pinning, no stale marking).
- **Simplicity first** — one new module with injectable deps, a small 5-line helper in `coordination.mjs`, and reuse of `auditFleet`/`auditMarkdown`/supervisor shape; no new dependencies or speculative configuration beyond the brief's flags.
- **Surgical changes** — cli's audit body moved, not rewritten; fleet-audit change is the four lines needed for N4; no unrelated cleanup.
- **Goal-driven execution / verify** — acceptance criteria are encoded as fixed-`now` fake-deps tests and all verification commands pass.

## Not verified

- No production server was started (ports 7317/7417 untouched); the end-to-end warm-up was not timed against a live dashboard — only `scanAllAsync()` in isolation and code inspection.
- No live provider call: the sandbox has no external network and the credit cache is absent here, so `refreshProviderCredits` with real keys was not exercised.
- CLI output was not re-run against a separate base worktree; parity rests on the line-by-line move plus the lead's identical-cache comparison.
- Real 6-hour/7-day timer behavior was not awaited; only simulated with fixed `now` in unit tests.
- No end-to-end check that the Orchestrator consumer actually reads/acts on the new inbox events.

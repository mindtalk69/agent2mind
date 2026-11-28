# Task: scheduled fleet audit and credit refresh with inbox reports (PRD T10c, trigger part)

Type: core

## Goal
`node src/cli.mjs audit <project> [--credits]` (T10a/T10b) runs only when someone types it, and the
credit cache it writes goes stale (unknown) after 24h. Run it from the dashboard process on a schedule
and report to the orchestrator inbox, so an empty account or a stale lane reaches the Orchestrator
without a manual audit. Stale marking and re-pinning stay an Orchestrator decision: this task only
reports.

Files:
- src/audit-schedule.mjs (new)
- src/coordination.mjs
- src/cli.mjs
- src/server.mjs
- src/fleet-audit.mjs
- test/audit-schedule.test.mjs (new)
- test/fleet-audit.test.mjs

## Scope
- In scope:
  1. Move the body of the `audit` command in `src/cli.mjs` (lines 185-224, everything between project
     resolution and building the report) into `export async function runFleetAudit({ projectRoot, scan,
     refreshCredits = false, deps })` in `src/audit-schedule.mjs`. It returns `{ ok, report, error }`
     (`error` instead of `process.exit`). Dependencies (readFleet, registry snapshot, capabilities file,
     dispatchRuns, refreshProviderCredits/readProviderCredits, now) are injectable through `deps` for tests;
     defaults are the ones cli.mjs uses today. `cli.mjs audit` then calls it and prints exactly what it
     prints today (same flags `--json`, `--since`, `--credits`).
  2. In `src/coordination.mjs` export `appendCoordinationInbox(event, { file = coordinationInboxPath() } = {})`:
     the same append that `writeInbox` in src/assessment.mjs:596 does (mkdir 700, append one JSON line,
     mode 600, swallow errors). Do not edit assessment.mjs (another task owns it).
  3. `src/audit-schedule.mjs` also exports:
     - `AUDIT_INTERVAL_MS = 7 * 24 * 3600e3`, `CREDIT_INTERVAL_MS = 6 * 3600e3`
     - state file `data/fleet-audit-state.json` (`P.dataFile`, write tmp + rename, mode 600):
       `{ lastAuditAt, lastCreditsAt, lastStatus: { <provider>: status } }`
     - `async function scheduleTick({ now, deps })`:
       a. if `lastCreditsAt` is missing or older than `CREDIT_INTERVAL_MS`: `refreshProviderCredits()`;
          for every provider whose status changed to `empty` or `low` (vs `lastStatus`), post one inbox
          event at once - severity `high` for empty, `medium` for low. The detail is plain words for the
          operator, with no balance number or currency (operator decision 2026-11-28):
          empty → `"<Provider> account is empty - needs a top-up. Paused lanes: <agents billed to it>"`,
          low → `"<Provider> account is running low - top up soon. Lanes: <agents billed to it>"`
          (`<Provider>` display names: `DeepSeek`, `OpenRouter`; unknown ids as-is). Balances stay in
          `data` / the report only. A provider going back to `ok` after empty/low posts one `info`
          event `"<Provider> account topped up - lanes back: <agents>"`.
       b. if `lastAuditAt` is missing or older than `AUDIT_INTERVAL_MS`: for each scanned project that
          has `docs/agents/fleet.json` with at least one lane, `runFleetAudit` (no second credit refresh),
          write `auditMarkdown(report)` to `data/fleet-audit/<project>-<YYYY-MM-DD>.md` (dir 700, file 600)
          and post one inbox event per project: severity `high` if any lane is `not-routable`, `medium` if
          any is `stale`, else `info`; detail = the report's summary line plus the report path.
       Inbox events: build with `normalizeCoordinationEvent` (`type: 'supervision.report'`,
       `actor: 'hermes'`, `to: 'claude'`, `status: 'fleet-audit'` or `'provider-credit'`, `project`,
       `severity`, `detail`, `data: { summary }`), record them with `recordCoordination` and append with
       `appendCoordinationInbox` so `readCoordinationInbox` (coordination.mjs:800) returns them.
       A failing project or provider never stops the others; return `{ credits, audits: [...], posted }`.
     - `startAuditSchedule({ checkEveryMs = 3600e3, onReport })`: same shape as
       `startCoordinationSupervisor` (coordination.mjs:773: interval + warm-up timeout, both `unref`,
       no overlapping ticks, `stop()`, `status()`).
  4. `src/server.mjs`: start it next to the coordination supervisor (line 376), unless
     `process.env.A2M_FLEET_AUDIT === 'off'`; log one line per report like the other supervisors.
  5. T10b review note r1 N4 (`src/fleet-audit.mjs`): a lane whose agent has no billing provider shows
     `credit: { status: 'unknown', provider: null }` instead of no field; Markdown cell stays `—`.
- Out of scope - do NOT touch: src/provider-credit.mjs, src/openrouter.mjs, src/assessment.mjs,
  src/capacity.mjs, src/capabilities.mjs (other tasks), fleet.json/env.sh, systemd units. The schedule
  never re-pins or marks lanes stale.

## Acceptance criteria
- [ ] Tests (fake deps, temp state dir, fixed `now`): first tick refreshes credits and audits; a second tick
      one hour later does neither; 7 h later refreshes credits only; 8 days later audits again; a provider
      going ok → empty posts one `high` event whose detail says "needs a top-up" and contains no digits, staying empty does not post again, empty → ok posts one `info` "topped up"; audit with a not-routable
      lane posts `high`, stale only `medium`, all ok `info`; report file and state file are mode 600; one
      project throwing does not stop the next; `readCoordinationInbox` returns the posted events.
- [ ] `node src/cli.mjs audit agent2mind` and `--json` print the same as before the move (paste the output).
- [ ] fleet-audit test for the N4 credit field.
- [ ] `npm test` green; `node --check` on changed files.

## How to verify
```bash
node --check src/audit-schedule.mjs && node --check src/coordination.mjs && node --check src/cli.mjs && node --check src/server.mjs && node --check src/fleet-audit.mjs
node --test test/audit-schedule.test.mjs test/fleet-audit.test.mjs test/coordination.test.mjs
node src/cli.mjs audit agent2mind
npm test
```

## Constraints
No new dependencies. Never read, log or print a provider key: call `refreshProviderCredits` /
`readProviderCredits` only. Tests must not touch the network or the real `data/` dir.
Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default. Reviewers: codebuddy + muse.

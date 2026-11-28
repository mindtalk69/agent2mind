# Task: fleet audit follow-ups from the T10a reviews (PRD T10a+)

Type: core

## Goal
T10a (`src/fleet-audit.mjs`, merged a5d83c4) flags codex `pin-used-drift` (block) from a run at 2026-11-28T09:40:43Z that used
gpt-6.1-sol - but the flags that enforce the pin only became effective at 10:37:13Z, when T31 regenerated
`~/.config/agent2mind/env.sh` (`agent-dispatch` sources it on every run). Both reviewers (codebuddy N1, muse N1) noted the report
reads as current drift. Fix that, plus two small cleanups (muse N2, N3).

Files:
- src/fleet-audit.mjs
- src/capacity.mjs
- src/cli.mjs
- test/fleet-audit.test.mjs

## Scope
- In scope:
  1. `auditFleet` takes `flagsChangedAt` (ISO or ms; the newest of: `fleet.updated` and the mtime of the env file
     `agent-dispatch` sources). A run whose `at` is older than `flagsChangedAt` cannot prove drift of the current pin: report it
     as `pin-used-drift` with severity `info` and detail `"... (run <at> predates the last flag change <flagsChangedAt>)"`.
     A run at or after `flagsChangedAt` that used another model stays `block`. Every `pin-used-drift` detail names the run time.
     The Markdown "Last run used" cell shows the run date-time (UTC, minute precision) next to the branch.
  2. `src/cli.mjs` audit: compute `flagsChangedAt` from `found.fleet.updated` and `fs.statSync(<env file>).mtimeMs` (`ENV_FILE`
     from `src/paths.mjs:10`; do not hard-code the home path);
     a missing file contributes nothing. Print it in the report summary line.
  3. muse N2: `cutoffMs` accepts only what callers pass (a number of days, or undefined → default); remove the other input shapes.
  4. muse N3: `laneFreshness` (src/capacity.mjs:318) additionally returns `codes` parallel to `reasons`
     (`live-unknown`, `pin-live-drift`, `verification-missing`, `verification-invalid`, `verification-old`) - additive, existing
     fields unchanged; `fleet-audit.mjs` maps by code instead of matching reason text. `verification-invalid` becomes its own
     audit finding code (warn), no longer folded into `verification-missing`.
- Out of scope - do NOT touch: the module-level `scanAll()` in cli.mjs (separate pre-existing issue), fleet.json/env.sh writes,
  credit checks (T10b), scheduling (T10c), other modules.

## Acceptance criteria
- [ ] Tests: run before `flagsChangedAt` with another model → `pin-used-drift` info, verdict not stale from it; run after → block,
      stale; detail contains the run time; Markdown cell shows the time; `laneFreshness` codes for each reason (existing
      capacity tests still pass unchanged); invalid/future `verifiedAt` → `verification-invalid`; `cutoffMs` default 14 days and
      numeric days.
- [ ] Report with the real output of `node src/cli.mjs audit agent2mind` (codex should no longer be stale from the 09:40Z run).
- [ ] `npm test` green; `node --check` on changed files.

## How to verify
```bash
node --check src/fleet-audit.mjs && node --check src/capacity.mjs && node --check src/cli.mjs
node --test test/fleet-audit.test.mjs
node src/cli.mjs audit agent2mind
npm test
```

## Constraints
No new dependencies; read-only audit (writes nothing). Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
Budget: project default. Reviewers: codebuddy + muse.

<!-- agent2mind: agent=dsh branch=agent/dsh/fleet-audit-followups base=030dd81 -->

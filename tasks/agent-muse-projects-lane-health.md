# Task: lane health on the Projects tab (PRD T10c follow-up)

Type: ui

## Goal
The fleet audit (`runFleetAudit` in `src/audit-schedule.mjs`) gives each project lane a verdict:
`ok`, `stale` (not re-verified, pin drift) or `not-routable` (not ready, disabled, empty account).
Today the operator sees it only in the CLI and in the weekly inbox report. Show it on the Projects tab:
one column per project with the lane counts, colored, with the reasons on hover.

Files:
- src/server.mjs
- public/app.js
- public/style.css
- src/projects-audit.mjs (new file)
- test/projects-audit.test.mjs (new file)

## Scope
- In scope:
  1. `src/server.mjs`: `GET /api/projects/audit` → `{ ok: true, at, projects: { <name>: { summary, lanes } } }`.
     For every scanned project with at least one lane in `fleet.lanes` (same filter as `scheduleTick` in
     `src/audit-schedule.mjs`), call `runFleetAudit({ projectRoot: project.dir, scan })` (no credit refresh:
     it reads the cache). `summary` = the report's `summary`; `lanes` = for each report lane
     `{ agent, lane, verdict, findings: findings.filter((f) => f.severity !== 'info').map(({ code, severity, detail }) => ({ code, severity, detail })) }`.
     A project whose audit fails gets `{ error }`. Cache the whole result in memory for 5 minutes;
     `?refresh=1` bypasses the cache. Put the handler next to the other `/api/projects/...` GET routes
     (around line 801) and keep the existing auth/same-origin handling those routes have.
     Put the pure helpers in a new `src/projects-audit.mjs`: `projectAuditSummary(report)` (report →
     `{ summary, lanes }` as above) and `laneHealthCell(summary)` (→ `{ text, cls }`, used by the test; app.js
     keeps its own copy of the same 5-line rule since public/ cannot import src/).
  2. `public/app.js` `renderProjects()` (line 1602): new column **Lanes** after the agents column.
     Cell: `6 ok · 1 stale · 3 blocked` (omit zero parts; "blocked" = not-routable), class
     `lane-health ok|warn|bad` (bad if any not-routable, warn if any stale, else ok). `title` tooltip lists
     every non-ok lane as `agent / lane: verdict — <finding details joined by '; '>`. Projects without lanes
     show `—`; while loading show `…`; on error show `audit failed` with the error in the tooltip.
     Fetch `/api/projects/audit` once after the projects table renders (and on the existing Rescan action
     with `?refresh=1`), store it on `S`, and re-render only the cells - never block the table on it.
  3. `public/style.css`: three small pill styles for `.lane-health.ok/.warn/.bad` using the existing
     color tokens (look at `.gap` and `.tag` for the pattern); works in light and dark themes.
- Out of scope - do NOT touch: src/audit-schedule.mjs, src/fleet-audit.mjs, fleet.json files, any
  re-verify or write action (display only), other tabs.

## Acceptance criteria
- [ ] Test (node:test): `projectAuditSummary` drops info findings and keeps code/severity/detail; a failed
      audit maps to `{ error }`; `laneHealthCell` gives `ok`/`warn`/`bad` and omits zero counts.
- [ ] `curl -s 127.0.0.1:<test port>/api/projects/audit` style check in the test or a manual run pasted in
      the report: agent2mind shows its 10 lanes with the same verdicts as `node src/cli.mjs audit agent2mind`.
- [ ] `npm test` green; `node --check` on changed JS.

## How to verify
```bash
node --check src/server.mjs && node --check public/app.js
node --test test/projects-audit.test.mjs
node src/cli.mjs audit agent2mind
npm test
```

## Constraints
No new dependencies. Do not start servers on 7317/7417 (use another port if you need one). Read-only:
no provider key, no credit refresh, no fleet.json write. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
Budget: project default. Reviewers: codebuddy + dsh.

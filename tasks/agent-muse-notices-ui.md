# Task: show operator notices - bell, Fleet badges, Architecture alerts (PRD T10d, part b)

Type: ui

## Goal
`GET /api/notices` (T10d part a, merged 2ac691d, `src/notices.mjs`) returns one feed of failures and top-ups for every
agent in plain words. Show it to the operator (decision 2026-11-28): a bell in the top bar with the unread count,
a badge on the affected agent in Fleet, and a red alert on the agent's node in Architecture.

API contract (do not change it):
- `GET /api/notices` → `{ ok, at, unread, notices: [{ id, at, kind, severity, title, agent, project, branch, moved, source }] }`
  - `kind`: `top-up` | `plan-limit` | `sign-in` | `failure` | `recovered` | `audit`; `severity`: `high` | `medium` | `info`
  - `moved`: `{ from, to }` or null (a task moved from one agent to another by Hermes auto-recovery)
- `POST /api/notices/dismiss` with `{ ids: [<12-hex>...] }` or `{ all: true }` → `{ ok, unread }` (same-origin; send
  `content-type: application/json` like the other POSTs in app.js).

Files:
- public/notices-view.js (new file)
- public/index.html
- public/app.js
- public/style.css
- test/notices-view.test.mjs (new file)

## Scope
- In scope:
  1. `public/notices-view.js`: classic script, same pattern as `public/capability-view.js` (IIFE, no DOM, no fetch),
     publishing `globalThis.A2M_NOTICES = { panelHtml, bellLabel, agentBadges, archAlerts }`, every string through the
     passed `esc`:
     - `bellLabel(unread)` → `''` for 0, the number up to 99, `'99+'` above.
     - `panelHtml(notices, { esc, now })` → list newest first: kind icon/label, title, `project · branch` dimmed, relative
       time (`5m ago`, `3h ago`, `2d ago`), a dismiss button `data-dismiss="<id>"` per item, a `data-dismiss-all` button;
       `audit` notices grouped at the end under a collapsed `<details>` "Weekly audits"; empty list → "Nothing needs you".
     - `agentBadges(notices)` → `{ <agent>: { kind, severity, title, count } }` from undismissed `high`/`medium` notices
       that name an agent (newest wins the title; count = how many).
     - `archAlerts(notices)` → `{ alerts: Set<agent>, moves: [{ from, to }] }` (alerts = agents with a high/medium
       notice; moves from `moved`, deduplicated).
     Load it in index.html before `/app.js` like the other view scripts.
  2. Top bar (index.html header, next to `#header-menu`): a bell button `#notices-btn` with `aria-label="Notices"` and a
     count badge; click toggles a popover panel rendered with `panelHtml`. Dismiss buttons POST and refresh. app.js
     fetches `/api/notices` on load, every 60 s while the page is visible, and from `archRefreshState()`.
  3. Fleet tab: where each agent row/card is rendered, add a small pill from `agentBadges` (class
     `notice-badge high|medium`, text = short kind label e.g. "needs top-up", "plan limit", "sign in", "failed";
     `title` = the notice title). No badge when the agent has none.
  4. Architecture: agents in `archAlerts().alerts` get a red alert ring on their node (add a CSS class on the existing
     node element; find where nodes are created in app.js / arch-*.js). For each `moves` entry where both nodes are on
     the map, draw a dashed line from → to using the map's existing link/edge drawing; if no reusable helper exists, add
     only the ring and say so in the report (do not build a new drawing layer).
  5. `style.css`: bell, badge, popover, `notice-badge`, alert ring - existing color tokens, light and dark themes.
- Out of scope - do NOT touch: src/ (the API is done), other tabs, Settings.

## Acceptance criteria
- [ ] `test/notices-view.test.mjs` (pattern: test/capability-view.test.mjs): `bellLabel` 0/5/120; `panelHtml` escapes a
      title with `<script>`, orders newest first, groups audits in `<details>`, has dismiss buttons with ids, empty text;
      `agentBadges` ignores info and agent-less notices and keeps the newest title with a count; `archAlerts` dedupes
      moves; index.html loads notices-view.js before app.js and has `#notices-btn`.
- [ ] Report: describe what you saw against a live feed (start a dashboard on a spare port with `A2M_FLEET_AUDIT=off`,
      never 7317/7417) - bell count, a Fleet badge, an Architecture ring - or say what you could not check.
- [ ] `npm test` green; `node --check` on changed JS.

## How to verify
```bash
node --check public/notices-view.js && node --check public/app.js
node --test test/notices-view.test.mjs
npm test
```

## Constraints
No new dependencies (no new CDN scripts). Every notice string is escaped. Tests that spawn `src/server.mjs` pass
`A2M_FLEET_AUDIT: 'off'`. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default.
Reviewers: codebuddy + dsh (if codebuddy is still rate limited: dsh + codex).

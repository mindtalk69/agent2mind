# Task: dismissed notices disappear (T10d part b, fix before review)

Type: ui

## Goal
Lead check of `agent/muse/notices-ui`: `/api/notices` returns every notice without saying which ones were dismissed
(`collectNotices` in src/notices.mjs only uses the dismiss store for `unread`). So after "Dismiss", the panel, the Fleet
badges and the Architecture rings keep showing it. The contract gap is the lead's; fix both sides.

Files:
- src/notices.mjs
- test/notices.test.mjs
- public/notices-view.js
- public/app.js
- test/notices-view.test.mjs

## Scope
- In scope:
  1. `collectNotices`: every returned notice gets `dismissed: true|false` (from the `dismissed` map). Nothing else in the
     API changes; `unread` stays as is.
  2. `notices-view.js`: `panelHtml` lists undismissed notices; dismissed ones go into a collapsed `<details>` "Dismissed"
     group at the end without dismiss buttons (keeps history visible); `agentBadges` and `archAlerts` ignore dismissed
     notices. "Dismiss all" only shows when an undismissed non-audit notice exists.
  3. app.js: nothing beyond what the view functions now return (check the bell uses `unread`, not a client count).
- Out of scope - do NOT touch: other files.

## Acceptance criteria
- [ ] Tests: `collectNotices` sets `dismissed` per notice; `panelHtml` puts a dismissed notice in the Dismissed group
      without a dismiss button; `agentBadges` / `archAlerts` skip dismissed notices.
- [ ] `npm test` green; `node --check` on changed JS.

## How to verify
```bash
node --check src/notices.mjs && node --check public/notices-view.js && node --check public/app.js
node --test test/notices.test.mjs test/notices-view.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + codex.

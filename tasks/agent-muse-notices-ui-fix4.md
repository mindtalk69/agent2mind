# Task: notices UI review fixes (T10d part b, round 4 - final)

Type: ui

## Goal
Round 3 (`agent/muse/notices-ui-fix3`) was rejected by dsh and codex. Their reports are on
`agent/dsh/review-notices-ui-fix3` and `agent/codex/review-notices-ui-fix3`
(tasks/reviews/notices-ui-fix3-*-review-2026-11-29.md) - read both. Fix exactly the items below; this is the last round
before the lead escalates, so keep the diff minimal.

Files:
- public/app.js
- public/style.css
- public/atomic-view.js
- public/neural-view.js
- test/notices-view.test.mjs
- test/atomic-view.test.mjs
- test/neural-view.test.mjs

## Scope
- In scope:
  1. Floor timing (codex B1, dsh B1-window): in `dismissNoticesRequest`, set `NOTICES_FLOOR = ++NOTICES_SEQ` right after
     `r.ok` is confirmed, before awaiting the body.
  2. Overflow ring CSS (codex B2, dsh B2b): add the selector so the Atomic `__idle` overflow button with `has-notice-alert`
     shows the same red ring as an alerted agent node (light + dark).
  3. Overflow label on live polls (codex B4, dsh B2b-live): when `paintNoticeRings` toggles the overflow marker, also update
     its `title` and `aria-label` with the alerted hidden ids (same wording renderOverflow uses).
  4. Neural role nodes (codex B5): `NEURAL_CTRL.syncAlerts` must update the cached def of every node the dashboard marks,
     including role nodes (e.g. hermes, jev), so a repaint keeps their ring.
  5. Tests (codex S1, S2): the single-letter id assertion must match the id exactly (not a substring of "for"); replace
     source-text/format-dependent checks with behavioural ones (call the exported functions / render helpers).
- Out of scope - do NOT touch: anything else.

## Acceptance criteria
- [ ] A test per item 2-5 that fails without the fix (say how you checked).
- [ ] Report maps codex B1 B2 B4 B5 S1 S2 and dsh B1-window B2b B2b-live to file:line.
- [ ] `npm test` green; `node --check` on changed JS.

## How to verify
```bash
node --check public/app.js && node --check public/atomic-view.js && node --check public/neural-view.js
node --test test/notices-view.test.mjs test/atomic-view.test.mjs test/neural-view.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + codex.

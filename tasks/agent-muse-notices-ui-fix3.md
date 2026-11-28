# Task: notices UI review fixes (T10d part b, round 3 - last)

Type: ui

## Goal
Round 2 (`agent/muse/notices-ui-fix2`): codex rejected (B1, B3 blocking), dsh accepted with should-fixes. All items below
come from those two reports (tasks/reviews/notices-ui-fix2-*-review-2026-11-29.md on their branches). Fix exactly these.

Files:
- public/app.js
- public/atomic-view.js
- public/neural-view.js
- public/notices-view.js
- test/notices-view.test.mjs
- test/atomic-view.test.mjs
- test/neural-view.test.mjs

## Scope
- In scope:
  1. codex B1: after a dismiss POST succeeds, no response from a request started before that POST may apply, even if the
     forced GET afterwards fails. Implement as a floor: on POST success set `NOTICES_FLOOR = ++NOTICES_SEQ`; a response
     applies only if `seq > NOTICES_APPLIED && seq > NOTICES_FLOOR` (extend `shouldApply(seq, applied, floor)` and test it,
     including "forced GET failed, older poll resolves later -> dropped").
  2. codex B3 / dsh N4: assign `NOTICES_INFLIGHT` before any code of the request runs (create the promise, register it,
     then start), so a synchronous throw cannot leave a settled promise registered; the next non-forced poll must start a
     new request. Test via the helper or a small fetch-stub test if app.js logic is not importable - otherwise explain in
     the report how you verified it.
  3. dsh B2 (Neural): `paintNoticeRings` must not be undone by Neural's `paintNode`, which reads the cached `n.def.alert`.
     Update the cached def (or call Neural's existing sync hook) so both paths agree; no direct class toggling that the next
     paint overwrites.
  4. dsh B2b / codex B2 (Atomic overflow): when an alerted agent is folded into the `__idle` overflow node (narrow panel,
     `maxVisibleFor`), mark that overflow node with the alert ring and include the alerted agent ids in its title.
  5. dsh N1 / codex N1: focus restore also covers the `<summary>` of the "Weekly audits" and "Dismissed" groups.
  6. dsh N3 / codex S1: remove the unused `hasNoticeAlert` helpers and exports from atomic-view.js and neural-view.js; their
     tests must assert the real marking (the class / attribute in the rendered node markup or the node data the view uses),
     so the tests fail if the marking is removed.
- Out of scope - do NOT touch: src/, other files, other behaviour.

## Acceptance criteria
- [ ] Tests for items 1, 4 and 6 (and 2 if testable); the item-6 tests fail when the marking is removed (state how you
      checked that - e.g. temporarily removing it).
- [ ] Report maps each review id (codex B1 B2 B3 N1 S1; dsh B2 B2b N1 N3 N4) to file:line of the fix.
- [ ] `npm test` green; `node --check` on changed JS.

## How to verify
```bash
node --check public/app.js && node --check public/notices-view.js && node --check public/atomic-view.js && node --check public/neural-view.js
node --test test/notices-view.test.mjs test/atomic-view.test.mjs test/neural-view.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + codex.

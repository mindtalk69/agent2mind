# Task: notices UI review fixes (T10d part b, round 2)

Type: ui

## Goal
Review of `agent/muse/notices-ui-fix`: codex rejected (B1, B2 blocking; N1, N2 should-fix), dsh accepted with S1 = codex B2
and N1 = codex B1. Fix all four on this branch.

Files:
- public/app.js
- public/notices-view.js
- public/style.css
- public/atomic-view.js
- public/neural-view.js
- test/notices-view.test.mjs

## Scope
- In scope:
  1. B1 stale response: a GET `/api/notices` that started before a dismiss must never overwrite the state fetched after it.
     Give each request a sequence number; apply a response only if it is newer than the last applied one (a forced fetch
     after dismiss gets a new number, so an older poll that resolves later is dropped).
  2. B2 ring in every Architecture view: the alert must show for the affected agent in Cards/Characters, Atomic and Neural.
     Find how `public/atomic-view.js` and `public/neural-view.js` render agent nodes and mark alerted agents there with the
     same visual language (red ring / outline); feed them the alert set the way they already receive agent data (do not
     add a new global if an existing hook exists). If a view has no per-agent node, say so in the report.
  3. N1 open popover: polling must not rebuild the open panel's DOM in a way that collapses an open `<details>` or drops
     focus - keep open groups open and restore focus to the same notice/control (or patch in place); a dismiss may rebuild.
  4. N2 prototype keys: `agentBadges` (and any id-keyed map) uses `Object.create(null)` or a `Map`, so an agent id like
     `constructor` or `__proto__` gets its own entry.
- Out of scope - do NOT touch: src/, other tabs.

## Acceptance criteria
- [ ] Tests: `agentBadges` with agent ids `constructor` and `__proto__`; a helper for the sequence rule (e.g.
      `shouldApply(seq, lastApplied)`) or equivalent unit test showing an older response is dropped; atomic/neural alert
      marking covered by a test in the style of test/atomic-view.test.mjs / test/neural-view.test.mjs if those views export
      pure render helpers.
- [ ] Report: which files render the ring per view (file:line).
- [ ] `npm test` green; `node --check` on changed JS.

## How to verify
```bash
node --check public/app.js && node --check public/notices-view.js && node --check public/atomic-view.js && node --check public/neural-view.js
node --test test/notices-view.test.mjs test/atomic-view.test.mjs test/neural-view.test.mjs
npm test
```

## Constraints
No new dependencies. Every notice string escaped. Tests that spawn `src/server.mjs` pass `A2M_FLEET_AUDIT: 'off'`.
Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + codex.

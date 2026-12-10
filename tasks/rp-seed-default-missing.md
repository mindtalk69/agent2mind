# Task: seed the default profile whenever it is missing (R5 step 2 follow-up)

Type: api

## Goal
`POST /api/roles/decision-profiles` and `POST /api/roles/reviewer-profiles` in `src/server.mjs`
(around lines 920 and 975) seed `default` only when the stored map is empty:
`if (!Object.keys(profiles).length && name !== 'default') profiles.default = {...}`.
A store that has named profiles but no `default` (hand-edited roles.json, or from before seeding)
keeps "default" unresolvable for projects without `policy.decision` / `policy.reviewer`.

Change both routes: when saving a profile whose name is not `default` and `profiles.default` is
absent, seed it (decision `{ provider: 'jev', fallback: ['mai-decision'] }`, reviewer
`{ mode: 'lanes' }` — use the exact seed values already in the code). Factor the two seeds into
one small helper in `src/server.mjs` if that is simpler. Deletes are unchanged.

Files:
- src/server.mjs
- test/profile-routes.test.mjs

## Context
- Pattern and harness: `test/profile-routes.test.mjs` (R5 step 2).

## Classification and review
- Capabilities: api. Complexity: routine. Incorrect-result impact: moderate (writes roles.json).
- Review: independent reviewer through Hermes. Base: main.

## Acceptance criteria
- [ ] Test: store `{ fast: {...} }` without default + save `other` → stored map has `default`
      with the seed, `fast` and `other`; same for reviewer.
- [ ] Test: saving `default` itself never adds a second seed; existing seed-on-empty tests pass.
- [ ] `npm test` green; `node --check src/server.mjs`; no file outside `Files:`.

## How to verify
```bash
node --check src/server.mjs
node --test test/profile-routes.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- Do not touch `data/*.json`. No new dependency.

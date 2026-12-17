# Task: flag stale role entries in Settings and show save warnings

Type: ui

## Goal
When a role's saved provider or fallback model has been dropped from the provider registry, the
Settings role editor should say so before the operator hits Save, and a save that passes with a
warning should show that warning. The server side is a separate task; this one codes against its
contract and a fixture.

Files:
- public/roles.js
- test/roles-ui.test.mjs

## Classification and review
- Required capabilities, tools, permissions and environment: node; follow how `test/roles-ui.test.mjs` already loads `public/roles.js`
- Skills to load: none
- Complexity and ambiguity: low
- Incorrect-result impact: low (display only)
- Review depth: routine
- Independent reviewer: separate session, any assigned review lane except the implementer
- Base: main at the commit that adds this brief; may run in parallel with `tasks/role-stale-entries-core.md` because it only needs the contract below
- Head or immutable artifact: fill at review handoff

## Scope
- In scope:
  - Contract (from the core task): GET `/api/roles` adds `stale`, an object keyed by role id; each value is a list of `{ kind: 'primary' | 'fallback', index?, provider, model, reason }` where `reason` is `provider-not-registered` or `model-not-registered`. A successful POST `/api/roles/save` response may carry `warnings`, a list of strings. Treat both as optional: absent means none.
  - `public/roles.js`: next to the primary model and each fallback entry that appears in `stale[roleId]`, render a warning chip "stale" (reuse the existing warning chip class used elsewhere in the role editor) whose `title` states the reason and that the entry is no longer in the provider registry. After a save, show any `warnings` in the existing save-status line. Every interpolated value goes through the file's existing escaping helper.
  - `test/roles-ui.test.mjs`: tests with a fixture `/api/roles` response containing a hermes fallback `openrouter:google/gemini-2.5-flash` in `stale`, asserting the chip appears on that entry and only that entry, is absent when `stale` is missing, and that a save response with `warnings` renders them.
- Out of scope - do NOT touch:
  - `src/`, `public/app.js`, data files, role save or validation behaviour

## Acceptance criteria
- [ ] A fixture with `stale.hermes` listing the fallback shows a stale chip on that fallback and no chip on the primary or on other roles
- [ ] A response with no `stale` key renders exactly as before
- [ ] `warnings` from a save response are shown in the save status; no warnings shows nothing extra
- [ ] Every interpolated value is escaped; no network call is added
- [ ] Existing tests and lint still pass

## How to verify
```bash
node --test test/roles-ui.test.mjs
node --check public/roles.js
npm test
```

## Review evidence
- Actual test results: fill at handoff
- Dependencies, assumptions and known limitations: until the core task merges the server sends no `stale`, so the chip does not appear in the live dashboard
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)

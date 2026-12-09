# Task: decision and reviewer profile endpoints (role-profiles R5 step 2)

Type: api

## Goal
Plan `role-profiles` rev 2, task R5, step 2. The approved R4 design
(`docs/design/2026-12-06-dashboard-refine.md` §2, §5 steps 2–4) adds Decision and Reviewer profile
sections to Settings. R1 (`src/decision-profile.mjs`) and R3 (`src/reviewer-profile.mjs`) store the
profiles in `roles.json` (`decisionProfiles`, `defaultDecisionProfile`, `reviewerProfiles`,
`defaultReviewerProfile`), but **there is no HTTP endpoint for them**. This step adds the endpoints the
UI steps will call. It changes no UI.

Add four routes to `src/server.mjs`, next to `/api/roles/orchestrator-profiles` (copy that route's
structure: name check, 400 with `errors[]`, 409 with `error` + `projects[]`, `RC.saveRoles`,
returned `backup`):

- `GET /api/roles/decision-profiles` →
  `{ ok, profiles, default, providers: DECISION_PROVIDERS, maxFallback: MAX_FALLBACK }`.
  `profiles` is `decisionProfiles(roles)` (the built-in `default` when none is stored); `default` is
  `roles.defaultDecisionProfile || 'default'`.
- `POST /api/roles/decision-profiles` with `{ name, profile }`; `profile: null` deletes.
- `GET /api/roles/reviewer-profiles` →
  `{ ok, profiles, default, modes: REVIEWER_MODES, invalid: roles.invalidReviewerProfiles || {} }`.
  `profiles` is the stored map, or `{ default: { mode: 'lanes' } }` when none is stored.
- `POST /api/roles/reviewer-profiles` with `{ name, profile }`; `profile: null` deletes.

Rules for both POST routes:
1. `name` must match `^[a-z0-9-]{1,32}$`, else 400.
2. The profile must pass `validateDecisionProfile` / `validateReviewerProfile`, else 400 with that
   function's `errors`.
3. **Keep `default` resolvable.** In R1/R3, once any profile is stored the built-in default is no
   longer used, so saving the first named profile would make every project without `policy.decision`
   (or `policy.reviewer`) fail with `unknown ... profile "default"`. When the stored map is empty or
   missing, seed it with the built-in `default` (decision: `{ provider: 'jev', fallback:
   ['mai-decision'] }`; reviewer: `{ mode: 'lanes' }`) before adding the new profile. `default` may be
   edited, never deleted (400).
4. Delete is refused with 409 when the profile is the configured default
   (`defaultDecisionProfile` / `defaultReviewerProfile`) or a project selects it
   (`strategy.projects[p].policy.decision` / `.policy.reviewer`), listing those projects, exactly as the
   orchestrator route does.
5. Save through `RC.saveRoles` (it backs up). Do not change `src/role-config.mjs`,
   `src/decision-profile.mjs` or `src/reviewer-profile.mjs`; export a constant from them only if one you
   need is not exported (say so in the report).

Files:
- src/server.mjs
- test/profile-routes.test.mjs

## Context
- Pattern to copy: the `/api/roles/orchestrator-profiles` GET and POST in `src/server.mjs` (around
  line 843), and the server harness in `test/roles-routes.test.mjs` (temp dir, roles/strategy files,
  token, free port). Use a new test file; do not edit `test/roles-routes.test.mjs`.
- Same auth as the other `/api/roles/*` routes (401 without the token).
- No secret in responses: `options.keyFile` is a path and may be returned; never read the file.

## Classification and review
- Capabilities: api. Complexity: moderate. Incorrect-result impact: moderate (roles.json writes;
  the default-seeding rule protects every project's routing).
- Review: independent reviewer through Hermes; orchestrator review before merge.
- Base: main.

## Acceptance criteria
- [ ] Both GET routes return the shapes above, with the built-in default when nothing is stored.
- [ ] Saving a first named decision profile stores both `default` (built-in values) and the new one;
      `resolveDecisionProfile({}, loadRoles())` still returns `ok: true, provider: 'jev'`. Same for
      reviewer (`resolveReviewerProfile({}, ...)` returns `ok: true, mode: 'lanes'`).
- [ ] Invalid name, invalid profile (unknown provider, fallback repeating the primary, more than 3
      fallbacks, non-http endpoint; reviewer: unknown mode, dedicated without model, agent `hermes`)
      → 400 with errors, and `roles.json` unchanged.
- [ ] Deleting `default` → 400; deleting the configured default or a profile a project selects →
      409 with `projects`; deleting an unused profile → 200.
- [ ] 401 without the token.
- [ ] `npm test` green; `node --check src/server.mjs`; no file outside `Files:` changes.

## How to verify
```bash
node --check src/server.mjs
node --test test/profile-routes.test.mjs test/roles-routes.test.mjs
npm test
git diff --stat main -- . ':!src/server.mjs' ':!test/profile-routes.test.mjs'   # must print nothing
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No UI change. No schema change. No new dependency. Do not touch `data/*.json`.

# Task: per-project decision/reviewer selection through Apply (role-profiles R5 step 6a)

Type: core

## Goal
Plan `role-profiles` rev 2, R5 step 6 (approved design §2 "Per-project picker": O/D/R selects →
`policy.orchestrator`, `policy.decision`, `policy.reviewer`, with pending Apply). R1/R3 resolve a
project's profile from `fleet.json` `policy.decision` / `policy.reviewer`, but **nothing can set
them through the dashboard, and Apply would drop them**:

- `src/strategy.mjs` fleet generation (around line 440–474) copies only `orchestrator` and
  `allowOwnerLane` from `strategy.projects[name].policy` into the generated fleet policy;
- `mergeParsedFleet` (around line 497–508) keeps only those two keys from the old `fleet.json`, so
  an existing `policy.decision` / `policy.reviewer` (set by hand) is **wiped on the next Apply**.

This step makes the backend carry both keys exactly like `orchestrator`. The UI (step 6b) comes
after.

1. **`src/strategy.mjs`:** treat `decision` and `reviewer` like `orchestrator` in both places:
   a non-empty string is written; `null` clears it (own `undefined`, omitted from JSON); absent
   keeps the old fleet value. Keep the existing `orchestrator`/`allowOwnerLane` behaviour byte for
   byte.
2. **`src/server.mjs`:** add `POST /api/projects/<name>/decision` and
   `POST /api/projects/<name>/reviewer`, each `{ profile: string | null }`, copying the
   `/api/projects/<name>/orchestrator` route (404 unknown project, 400 bad body, write
   `strategy.projects[name].policy.<key>`, `cache` reset, `{ ok, project, profile, applyRequired:
   true }`). Validation: `null` is always allowed; a string must resolve —
   `resolveDecisionProfile({ decision: profile }, RC.loadRoles()).ok` /
   `resolveReviewerProfile({ reviewer: profile }, RC.loadRoles()).ok` — else 400 with that error.
3. Saving never writes `fleet.json`; only Apply does (unchanged).

Files:
- src/strategy.mjs
- src/server.mjs
- test/project-role-policy.test.mjs

## Context
- Pattern to copy: the orchestrator handling in `src/strategy.mjs` and the
  `/api/projects/<name>/orchestrator` route; the server harness in `test/profile-routes.test.mjs`.
- Existing strategy/apply tests must keep passing unchanged.

## Classification and review
- Capabilities: core. Complexity: moderate. Incorrect-result impact: **high** (Apply writes every
  project's `fleet.json`; a wrong merge changes routing).
- Review: independent reviewer through Hermes; orchestrator line-by-line review before merge.
- Base: main.

## Acceptance criteria
- [ ] `mergeFleet`/fleet generation: strategy `decision: 'laya-first'` → written; `null` → removed;
      absent → old fleet value kept. Same for `reviewer`. Orchestrator cases unchanged.
- [ ] A fleet with a hand-set `policy.decision` keeps it through an Apply whose strategy does not
      mention it (regression test for the wipe).
- [ ] Both endpoints: 404 unknown project; 400 non-string non-null; 400 unknown profile name;
      200 stores in strategy and does not touch `fleet.json`; 401 without the token.
- [ ] `npm test` green; `node --check` on changed files; no file outside `Files:` changes.

## How to verify
```bash
node --check src/strategy.mjs && node --check src/server.mjs
node --test test/project-role-policy.test.mjs test/profile-routes.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 2.

## Constraints
- No UI change. No schema change beyond the two policy keys. No new dependency. Do not touch
  `data/*.json`.

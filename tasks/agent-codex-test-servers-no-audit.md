# Task: test-spawned dashboards must not run the fleet-audit schedule (T10c fix 2)

Type: tests

## Goal
`src/server.mjs` starts `startAuditSchedule` unless `A2M_FLEET_AUDIT === 'off'` (or NODE_TEST_CONTEXT /
NODE_ENV=test). Several tests spawn a real `src/server.mjs` child with their own env and without that flag.
On 2026-11-28 at 16:01 a worktree's `npm test` started such servers; their schedule found no state in the
worktree's `data/`, ran a full audit of 12 projects and posted 24 fleet-audit reports into the operator's
real inbox (`~/.config/agent2mind/coordination-inbox.jsonl`), and refreshed provider credits from a test.
The tests already pass `A2M_ASSESSMENTS: 'off'` for the same reason; do the same for the audit schedule.

Files:
- test/architecture-view.test.mjs
- test/geo.test.mjs
- test/roles-routes.test.mjs
- test/scan-async.test.mjs
- test/startup-responsive.test.mjs
- test/agent-sessions.test.mjs
- test/capacity.test.mjs
- test/test-server-env.test.mjs (new file)

## Scope
- In scope:
  1. Every place under `test/` that spawns `src/server.mjs` (use `grep -rn "server.mjs" test/`) passes
     `A2M_FLEET_AUDIT: 'off'` in the child env, next to `A2M_ASSESSMENTS: 'off'` where that exists.
     Files in the list that only mention `server.mjs` as a string (no spawn) need no change - leave them.
  2. New `test/test-server-env.test.mjs`: reads every `test/*.mjs`, finds each spawn/fork/exec call whose
     arguments include `src/server.mjs` (or `'server.mjs'` joined to `src`), and fails naming file:line when
     the env object of that call does not contain `A2M_FLEET_AUDIT`. Keep it simple (text scan of the call
     and the following ~15 lines is fine) but make it fail on today's main (prove it in the report: run it
     before step 1).
- Out of scope - do NOT touch: src/ (no server change), the other tests' assertions, the inbox file.

## Acceptance criteria
- [ ] New test fails before step 1 and passes after (paste both outputs).
- [ ] `npm test` green.
- [ ] After `npm test`, `wc -l ~/.config/agent2mind/coordination-inbox.jsonl` is unchanged (paste before/after).

## How to verify
```bash
node --test test/test-server-env.test.mjs
wc -l ~/.config/agent2mind/coordination-inbox.jsonl; npm test; wc -l ~/.config/agent2mind/coordination-inbox.jsonl
```

## Constraints
No new dependencies. Do not start servers on 7317/7417. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
Budget: project default. Reviewers: codebuddy + dsh.

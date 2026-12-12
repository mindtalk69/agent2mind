# Task: assessor tests stop reading the live roles.json (PRD T27b)

Type: tests · Impact: low · Depends on: ql-worker-isolation-cancel-fix2 merged (shares two test files)

## Problem
`createAssessor()` (`src/assessment.mjs` line 1145) defaults `readRoles` to
`readRolesForProject(...)`, which reads the operator's live `data/roles.json` and the strategy store.
Tests that build an assessor without injecting `readRoles` therefore change result when the
operator edits roles (this happened after T28). These files call `createAssessor(` without
`readRoles`:

test/assessment-decide-guards.test.mjs, test/assessment-override-agent.test.mjs,
test/assessment-override-carry.test.mjs, test/assessment-plan-recovery.test.mjs,
test/assessment-supervisor-events.test.mjs, test/assessment-supervisor.test.mjs,
test/assessor.test.mjs, test/brief-precheck.test.mjs, test/runtime-adapter.test.mjs,
test/security-mcp-submit.test.mjs

## Change
- New `test/helpers/pinned-roles.mjs` exports `pinnedRoles()`. It returns a fixed roles object
  with the shape `readRolesForProject` returns, and the policy values the tests expect today
  (copy them from today's `data/roles.json`, without any provider key or secret), plus
  `readPinnedRoles = () => pinnedRoles()`.
- Each file above passes `readRoles: readPinnedRoles` to every `createAssessor(` call that does not
  already inject one.
- Change no assertion. If a test fails once roles are pinned, it was depending on live config:
  report which one and why. Do not weaken it.
- Do not edit `src/` or `data/`.

Files: test/helpers/pinned-roles.mjs, test/assessment-decide-guards.test.mjs, test/assessment-override-agent.test.mjs, test/assessment-override-carry.test.mjs, test/assessment-plan-recovery.test.mjs, test/assessment-supervisor-events.test.mjs, test/assessment-supervisor.test.mjs, test/assessor.test.mjs, test/brief-precheck.test.mjs, test/runtime-adapter.test.mjs, test/security-mcp-submit.test.mjs

## How to verify
```bash
bad=$(for f in test/*.test.mjs; do grep -q -E 'createAssessor\(' "$f" && ! grep -q readRoles "$f" && echo "$f"; done); [ -z "$bad" ] || { echo "unpinned: $bad"; exit 1; }; npm test
```

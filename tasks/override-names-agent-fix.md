# Task: OV2b — update existing authorize callers in tests; keep `hermes state <id>` pure JSON

Type: core

## Goal
OV2 (`agent/codex/override-names-agent-run-2`, commit 02651ee) makes `agent` required for authorize. Its brief (my error)
required existing override tests to pass `agent` but did not list their files, so 17 tests now fail on main:
`an agent is required to authorize an override` and follow-on `Cannot read properties of undefined (reading 'state')`.
Also, `hermes state <id>` now prints a `proposed:` line before the JSON; scripts parse that output as JSON.
The proposal is already in the JSON (`steps.local.proposed`), so drop the prefix there.

Files:
- src/hermes-cli.mjs
- test/assessment-override-carry.test.mjs
- test/assessment-supervisor.test.mjs
- test/assessment.test.mjs
- test/reviewer-gate.test.mjs
- test/security-mcp-submit.test.mjs
- test/assessment-override-agent.test.mjs

## Scope
1. In each failing test, pass `agent` (and `model` where the test checks it) equal to the job's
   `steps.local.proposed` to every `decide({decision:'authorize'})` call. Do not weaken any assertion.
   Tests that check a *changed* proposal must keep expecting a refusal.
2. `hermes state <id>`: output exactly the JSON (as before OV2). Keep the `proposed:` label in list lines.
   Update or add a test that `hermes state <id>` output parses with `JSON.parse`.
3. No change to src/assessment.mjs or mcp/capabilities.mjs.

## Acceptance criteria
- [ ] `npm test` green on the branch rebased on main (currently 17 failures → 0).
- [ ] `node src/cli.mjs hermes state <id>` output is valid JSON (test).

## How to verify
```bash
node --check src/hermes-cli.mjs
npm test
```

## Constraints
- Base: `agent/codex/override-names-agent-run-2`. No changes outside Files. No new dependencies.

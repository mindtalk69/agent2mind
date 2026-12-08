# Task: R3 follow-up, fix 1: update the one assertion the brief's new error text supersedes

Type: core

## Goal
On `agent/codex/rp-r3-followup` (your commit 105f0cf), the quality gate's verify rung fails 1 test.

`test/reviewer-profile.test.mjs:52`, "role normalization preserves valid profiles and warns when
dropping invalid profiles":
- it expects `{ ok: false, error: 'unknown reviewer profile "invalid"' }`;
- it now gets `{ ok: false, error: 'invalid reviewer profile "invalid": dedicated agent must be ...' }`.

The new text is what the brief asked for: a selected but invalid profile names itself as invalid.
The orchestrator authorizes changing **that one expected `error` string** to the new message.
`ok: false` stays. Change nothing else in existing tests.

Files:
- test/reviewer-profile.test.mjs

## Context
- Skills to load: none.
- Base: `agent/codex/rp-r3-followup`.

## Classification and review
- Required capabilities: core. Complexity: trivial. Impact: routine.

## Acceptance criteria
- [ ] `git diff agent/codex/rp-r3-followup -- test/` changes exactly one line, the expected `error`.
- [ ] `npm test` gives 0 fail.

## How to verify
```bash
node --test test/reviewer-profile.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

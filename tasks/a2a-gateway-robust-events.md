# Task: GW1b — gateway event emit never fails a saved request; coordinators fall back safely

Type: core

## Goal
GW1 fix merged (c9f175a) with these accepted-review findings. Reports on branches
`agent/codebuddy/review-b3ab37cd02b7ffe8-codebuddy` and `agent/opencode/review-b3ab37cd02b7ffe8-opencode-run-2`.

Files:
- src/a2a-gateway.mjs
- test/a2a-gateway.test.mjs

## Classification and review
- Incorrect-result impact: moderate. Review: one independent reviewer.
- Base: main.

## Scope
1. **codebuddy S1:** `emit()` treats a recorder result that is not an object with `ok === true`, or a
   recorder that throws, as a failed notification (`notified:false`, `notifyError` set). SendMessage
   and CancelTask still answer normally once the proposal is saved; never -32603 after a save.
2. **opencode N3:** the stderr line in `emit()` is best-effort (a write error is swallowed).
3. **codebuddy N3 / opencode N1:** `policy.coordinators` that is missing, not an array, or empty
   → the default `['claude','hermes','jev']`. Only a nonempty array of strings replaces the default.
4. **codebuddy N1:** one proposal record per send/cancel: set `notified`/`notifyError` in the same save,
   not a second append.
5. **codebuddy N2:** `notified`/`notifyError` describe `objective.proposed` only; a later cancel-request
   event result goes in `cancelNotified`/`cancelNotifyError` instead of overwriting them.

## Acceptance criteria
- [ ] Tests: recorder returning `undefined`, `null`, and throwing → SUBMITTED, proposal `notified:false`.
- [ ] Test: one SendMessage → exactly one line in proposals.jsonl.
- [ ] Tests: `coordinators: 'claude'`, `[]`, missing → default exclusions; `['claude','hermes','jev','qwen']` → qwen excluded too.
- [ ] Test: failed proposed + successful cancel-request → `notified:false` stays; `cancelNotified:true`.
- [ ] Existing tests pass; `npm test` green.

## How to verify
```bash
node --check src/a2a-gateway.mjs
node --test test/a2a-gateway.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.

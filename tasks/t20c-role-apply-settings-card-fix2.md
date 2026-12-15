# Fix 2: T20c, an older Apply can overwrite a newer one; stuck testing spinner

Type: ui · Impact: moderate (but B3 can write the wrong model into an agent config) · Base: `agent/agy/t20c-role-apply-settings-card-fix`
Review that rejected round 1 of the fix: `tasks/reviews/review-t20c-role-apply-settings-card-fix-codex.verdict.json` (B3 blocking, S2 should-fix). Everything else it checked is fine; do not touch it.

Files: public/roles.js, test/roles-ui.test.mjs, tasks/reports/t20c.md

## B3 (blocking): editing the card must not release the Apply guard while a request is still in flight
Today `invalidateApply` (public/roles.js ~1639) clears the per-role request slot and re-enables Apply. Apply A can still be running on the server; the operator then tests model B and applies B; B writes first, A's late write then overwrites B in the agent config (reproduced with the real gate and writer: file went B -> A). The card keeps showing B's success because the sequence check discards A's response.
Required: while ANY Apply request for a role is in flight (including one whose response will be discarded as stale), Apply for that role stays disabled and a second Apply cannot be sent. Invalidation only hides the form and discards the *response*; the in-flight flag is released only by the owning request's own `finally`. Keep the existing stale-response and double-submit protections working.

## S2 (should-fix): Save of another role during Apply leaves a permanent testing spinner
Hold an orchestrator Apply pending, edit the Hermes model, click Save: the reload re-renders the cards, `renderPanels` retires the Apply request but preserves its `testing` entry in `testState`, so the new card paints a spinner; the delayed blocked response takes the stale return and nothing clears it. Required: when retiring Apply on re-render, clear the Apply's own pending status while preserving any independently running Test; and a stale Apply response must still clear its own pending state.

## Tests (each must fail on the current head)
1. Apply A pending, change model, test model B ok, Apply B: Apply stays disabled (or the second POST is not sent) until A settles; only one POST in flight per role at any time.
2. After A settles stale, Apply is enabled again and the card shows B's state, not A's.
3. Orchestrator Apply pending, Save of the Hermes card re-render, late blocked response: no card is left in `st-testing`; a genuinely running Test on another role keeps its spinner.
4. Existing 56 roles-ui tests unchanged and passing.

## How to verify
```
node --check public/roles.js
node --test test/roles-ui.test.mjs test/settings-assembly-ui.test.mjs
bash -lc 'npm test'
```
No `src/` change. Report in `tasks/reports/t20c.md`: what changed for B3 and S2, which new tests fail on the old head (mutate on a temp copy), what no browser could check.

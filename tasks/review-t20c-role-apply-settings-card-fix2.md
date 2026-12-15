# Review (read-only): T20c fix2, Apply ordering (B3) and stuck spinner (S2)

Range: `616a378..f40b9a4` is the whole T20c branch; the fix2 commit is the last one on `agent/agy/t20c-role-apply-settings-card-fix2`. Fix brief: `tasks/t20c-role-apply-settings-card-fix2.md`. Earlier rejection: `tasks/reviews/review-t20c-role-apply-settings-card-fix-codex.verdict.json` (B3 blocking: an older Apply can overwrite a newer one after the card was edited, found by the earlier review; S2: stuck testing spinner). Do NOT edit implementation files; write one verdict JSON under `tasks/reviews/` (same shape as earlier verdicts).

Files: tasks/reviews/

Check, with evidence (probe on a temp copy; do not modify the branch):
1. The fix2 commit changes only public/roles.js, test/roles-ui.test.mjs, tasks/reports/t20c.md; no src/ change.
2. B3 (request ordering): with the stub-DOM test harness, start Apply A and leave it pending, change the model, test model B, then Apply B. Confirm the two POSTs reach the server one after the other, in the order the operator clicked, so the last applied model is B. The implementation serialises requests per role (a later Apply waits for the in-flight one via `applyInFlight[id].promise`, then sends if not stale) instead of disabling the button; judge whether that keeps the order, including: A throws, A times out, three Applies in a row, Apply during a Save re-render, and the promise being released in every path (finally).
3. The Apply and override buttons are disabled while a request for the role is active and re-enabled in the owning request's finally, also after a re-render replaced the card.
4. S2: Save of another role during Apply leaves no card in st-testing after the Apply settles; an independently running Test keeps its spinner.
5. The three new tests fail on the previous head (`agent/agy/t20c-role-apply-settings-card-fix` public/roles.js; implementer and I saw 3 failures, 52 passes) and no earlier assertion was weakened.
6. Regression: the four-check display, override form eligibility, escaping and payload are unchanged.
Verify: node --check public/roles.js && node --test test/roles-ui.test.mjs test/settings-assembly-ui.test.mjs && bash -lc 'npm test' (orchestrator saw 64 targeted, 2789 total, 0 fail). No browser here: say what you could not check.

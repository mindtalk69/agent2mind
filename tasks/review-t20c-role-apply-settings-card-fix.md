# Review (read-only): T20c fix, stale override form and double submit

Range: `cf086c9..5247100` on `agent/agy/t20c-role-apply-settings-card-fix`. Fix brief: `tasks/t20c-role-apply-settings-card-fix.md`. Earlier rejection: `tasks/reviews/review-t20c-role-apply-settings-card-kilocode.verdict.json` (B1 stale response restores the form after provider/model changed, B2 no in-flight guard on override submit, S1 model input leaves the form open). Do NOT edit implementation files; write one verdict JSON under `tasks/reviews/` (same shape as the earlier verdicts: verdict, findings, checks, unverified).

Files: tasks/reviews/

Check, with evidence:
1. The fix diff touches only public/roles.js, test/roles-ui.test.mjs, tasks/reports/t20c.md; no src/ change, payload and escaping unchanged.
2. B1: provider and model are captured before fetch and compared on response; a blocked response for a changed config never shows the form; an older response is ignored once a newer apply for the same role started (per-role counter). Try apply -> change model -> response, and apply A -> apply B -> A responds.
3. B2: a per-role in-flight guard is set before fetch, released in finally (also on a thrown fetch), so two quick override submits send one request.
4. S1: the model input event hides an open override form.
5. The four new tests fail on the previous head (mutate on a temp copy of public/roles.js from `agent/agy/t20c-role-apply-settings-card-r2`; the implementer and I saw 4 failures, 48 passes) and no existing assertion was weakened.
6. Regression: form still appears only when assignment, minClass and liveTest passed and JEV failed.
Verify: node --check public/roles.js && node --test test/roles-ui.test.mjs test/settings-assembly-ui.test.mjs && bash -lc 'npm test' (orchestrator saw 2786 total, 0 fail). No browser here: say what you could not check.

# Review (read-only): T20c fix2 re-check after the server-side per-role queue merged

Range: `8c2991d..603b0f4` on `agent/agy/t20c-role-apply-settings-card-fix2` (three agy commits, rebased on current main). Earlier verdicts: `tasks/reviews/review-t20c-role-apply-settings-card-fix2-codex.verdict.json` (reject: browser timeout let a later Apply start while the server was still working on the earlier one) and `tasks/reviews/review-t20c-server-apply-order-agy.verdict.json` (accept: the server now runs same-role `/api/roles/apply` requests one after the other in arrival order, merged as `03b8782`).

Files: tasks/reviews/review-t20c-fix2-recheck-<agent>-review-2026-12-16.verdict.json

Question: with the server queue on main, is the Settings card from this branch safe and correct to merge?
1. The branch changes only `public/roles.js`, `public/style.css`, `test/roles-ui.test.mjs`, `tasks/reports/t20c.md`; `src/` and `src/role-apply.mjs` are unchanged.
2. Order: using the real `/api/roles/apply` route from `test/roles-routes.test.mjs` (queue included) and the stub-DOM harness, check that if the first request's reply never reaches the browser and a second Apply for the same role is sent, the server finishes them in click order, so the second one is the last write, and the card shows the result of the last request. Report what the card shows for the first, abandoned request.
3. The three earlier fix2 checks still hold: Apply and override buttons disabled while a request for the role is active and re-enabled in the owning request's finally (also after a re-render); a Save of another role during Apply leaves no card stuck in the testing state; an independently running Test keeps its spinner.
4. The new tests in `test/roles-ui.test.mjs` fail on the previous head and pass here; no earlier assertion was weakened (compare with `git diff main...agent/agy/t20c-role-apply-settings-card-fix2 -- test/roles-ui.test.mjs`).
5. Escaping, no inline handlers, no new dependency (read the diff of `public/roles.js` and `public/style.css`).
Run: `node --check public/roles.js && node --test test/roles-ui.test.mjs test/roles-routes.test.mjs` (expect 84 pass).
Verdict JSON: accept or reject, blocking findings with file:line and evidence, nonblocking findings, checks, unverified areas. Do not modify the branch.

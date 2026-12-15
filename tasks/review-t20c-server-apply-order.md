# Review (read-only): per-role request queue on /api/roles/apply

Range: `cdc12ee..00083de` on `agent/codex/t20c-server-apply-order` (one codex commit). Brief under review: `tasks/t20c-server-apply-order.md`. Background: `tasks/reviews/review-t20c-role-apply-settings-card-fix2-codex.verdict.json` (B3). Do NOT edit implementation files; write one verdict JSON under `tasks/reviews/` (same shape as earlier verdicts: verdict, findings, checks, unverified).

Files: tasks/reviews/

Goal of the change: two Apply requests for the same role must finish one after the other in arrival order, so the later request's result is the final state, even if the first request's client gave up.

Check, with evidence (use temp copies; do not modify the branch):
1. The commit touches only src/role-gate.mjs, src/server.mjs, test/roles-routes.test.mjs, tasks/reports/t20c-server-order.md. `git diff main -- src/role-apply.mjs public` is empty.
2. `createRoleApplyQueue().run(roleId, fn)` (src/role-gate.mjs): same-role calls run strictly in order; an error in one call does not block the next; different roles run independently; the map entry is removed when idle and never grows. Look for lost-wakeup or double-release bugs, and for a path where `previous` could reject.
3. src/server.mjs: the whole handler body (gate, read, write, response) runs inside the queue, so a later request's gate starts only after the earlier write finished. Check that a role id outside RC.ROLES or a body without a string roleId still reaches the same rejection as before (status and body unchanged), and that the response writing after a destroyed socket cannot leave the queue stuck.
4. Tests: bypassing the queue (replace the final line with `return await apply();`) makes tests 23 to 26 fail (orchestrator saw 4 failures, 25 passes); the existing 25 route tests are unchanged and passing.
5. Is there another path that writes the same role config outside this route (for example /api/roles/restore, the strategy assignment, the project-owner writers)? List them; do not fix them here, they are known T20d scope.
Verify: node --check src/server.mjs && node --check src/role-gate.mjs && node --test test/roles-routes.test.mjs && bash -lc 'npm test' (orchestrator saw 29 targeted, 2782 total, 0 fail). Say what you could not check.

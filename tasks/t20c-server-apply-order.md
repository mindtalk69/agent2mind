# Task: serialize /api/roles/apply per role on the server (closes T20c B3 at its root)

Type: core · Impact: high (this route decides writes to agent configs) · Base: main
Why: codex rejected T20c fix2 a second time (`tasks/reviews/review-t20c-role-apply-settings-card-fix2-codex.verdict.json`, B3). A client cannot guarantee order: when the browser's request for Apply A times out, the server is still inside A's JEV wait, the operator applies B, B writes, then A resumes and writes over B (reproduced against the real route and writer: file ends at A while the card shows B). The route must keep per-role order itself.

Files: src/server.mjs, src/role-gate.mjs, test/roles-routes.test.mjs, tasks/reports/t20c-server-order.md
Do NOT edit `src/role-apply.mjs` (existing module, must stay byte-identical to main) or any public/ file.

## What to build
1. In `src/role-gate.mjs` export `createRoleApplyQueue()` returning `{ run(roleId, fn) }`: a per-role promise chain. `run` appends `fn` after the previous call for the same roleId and resolves/rejects with `fn`'s outcome. A rejection or throw in one call never blocks the next one (always continue the chain in a finally). Different roleIds do not wait for each other. No unbounded growth: delete a role's tail entry once it is idle.
2. In `src/server.mjs`, create one queue next to `roleTests` and wrap the whole body of the `/api/roles/apply` handler after `body(req)` (gate, read, applyRole, roles-store fallback, response) in `queue.run(roleId, ...)` so a later request for the same role starts its gate only after the earlier one has fully finished writing. Order is arrival order at the server. The queue key is the role id from the body; if the body has no valid string roleId, skip the queue and let the gate reject it as today.
3. The client disconnecting must not cancel or skip the queued work: A still completes its write, and B runs after it, so the final state is B.

## Tests (each must fail without the queue)
In `test/roles-routes.test.mjs` (follow the existing harness and the way `gateRoleApply` tests inject JEV):
1. Two applies for one role, A held at a deferred JEV promise, B sent while A is held: B's gate does not start until A is released; writes happen A then B; the file ends at B.
2. Same as 1 but A's client socket is destroyed while A is held: A still writes, then B writes, file ends at B.
3. Applies for two different roles do not block each other (the second finishes while the first is still held).
4. A throws inside the queue: the next request for that role still runs.
5. Unit tests for `createRoleApplyQueue` (ordering, error does not poison the chain, idle entries are removed).
Keep every existing test in `test/roles-routes.test.mjs` and `test/role-gate*.test.mjs` passing unchanged.

## How to verify
```
node --check src/server.mjs && node --check src/role-gate.mjs
node --test test/roles-routes.test.mjs
bash -lc 'npm test'
git diff main -- src/role-apply.mjs   # must be empty
```
Report in `tasks/reports/t20c-server-order.md`: the change, which new tests fail with the queue removed (mutate on a temp copy), and any case you could not cover. Independent review follows; do not merge.

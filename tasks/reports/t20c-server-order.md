# T20c B3 server-side Apply ordering

`POST /api/roles/apply` queues each recognized role ID as soon as its request body is parsed. The queue covers the stored-role read, validation and JEV decision, file write or roles-store fallback, and response. Invalid role IDs still go through the gate for the existing rejection. The queue has no dependency on the response socket, so an Apply whose client disconnects still writes before the next Apply for that role starts its gate.

`createRoleApplyQueue()` propagates each callback's result or error to its caller. Its `finally` releases the next callback and removes the role's tail when it has no successor. Other role IDs can proceed while a role is waiting on JEV.

## Verification

- `node --check src/server.mjs && node --check src/role-gate.mjs` passed.
- `node --test test/roles-routes.test.mjs` passed all 29 tests. `node --test test/role-gate*.test.mjs` passed all 11 tests.
- `bash -lc 'npm test'` passed all 2,782 tests with zero failures and zero skips. The project defines no lint script.
- `git diff --check` passed. `git diff main -- src/role-apply.mjs` was empty. The working tree has no changes under `public/`.

## Temporary-copy mutation

Replacing the queue with a direct `fn()` call gave 22 passes and seven failures:

| New test | Failure with the queue bypassed |
| --- | --- |
| Same-role Apply order | B reached JEV while A was held. |
| Same-role Apply after disconnect | B reached JEV while disconnected A was held. |
| Independent role alongside a waiting Apply | The reviewer finished, but the waiting orchestrator Apply reached JEV early. |
| Recovery from a writer throw | B reached JEV before the held writer ran. |
| Queue ordering and return values | The second same-role callback started early. |
| Queue continuation after a throw and rejection | The third callback started before the second callback rejected. |
| Idle-tail cleanup | No idle entry was deleted. |

Using one shared queue key in the temporary copy also failed the independent-role test. The reviewer's request timed out while the orchestrator's JEV decision was held.

## Coverage

All requested route scenarios were exercised against the real dashboard and writer with loopback model discovery and JEV fixtures. The disconnect test destroys the client socket and observes A's model on disk before releasing B's JEV decision. The writer-error test makes the real Claude settings rename throw and verifies that B can still apply.

The independent-role test pairs the file-backed orchestrator with the store-backed reviewer. Simultaneous writes from two different store-backed roles were outside this check. They still share the existing `roles.json` read and save path.

# Review: a2a-gateway-e2e (GW5) — opencode

- **Task:** a2a-gateway-e2e
- **Reviewer:** opencode/opencode-go/glm-5.3-flash
- **Base:** 61896822bad06975c40ca80aad5aa781973248f2
- **Head:** 83110d51016c7f24bed975e5ff04f79ebc390108
- **Diff:** `git diff 61896822bad06975c40ca80aad5aa781973248f2 83110d51016c7f24bed975e5ff04f79ebc390108` — one new file, `test/a2a-gateway-e2e.test.mjs` (338 lines, +338/-0). No production file touched.

## Scope

The deliverable is the original file `test/a2a-gateway-e2e.test.mjs`: eight end-to-end scenarios driving the real A2A client (`src/runtimes/a2a.mjs`) against the real gateway (`src/a2a-gateway.mjs`) over a live loopback HTTP server, with real bearer-token authentication (`src/a2a-auth.mjs`) and Orchestrator approval (`src/a2a-approval.mjs`). Everything runs in temp directories.

## Verification performed

- `node --test test/a2a-gateway-e2e.test.mjs` → 8 tests, 8 pass, 0 fail (~399 ms).
- `npm test` → 1878 tests, 1878 pass, 0 fail (~49 s). Acceptance criteria "8 scenarios pass" and "npm test green" met.
- Diff contains only the new test file → "no production file changed" met.
- Read all four production modules the test composes (`a2a-gateway.mjs`, `a2a-auth.mjs`, `a2a-approval.mjs`, `runtimes/a2a.mjs`) and traced each scenario's assertions against the real contracts instead of trusting green output.

## Findings

### N1 — Replay/dedupe assertions are byte-exact and journal-checked, not just response-equality (note)

The dedupe test replays the exact JSON-RPC packet the adapter sent (same caller, same messageId, same bytes — `c.sent.at(-1)` re-serialized) and asserts three independent invariants: identical task response, zero appends to `proposals.jsonl`, and `gateway.proposals.list().length === 1`. This is stronger than the unit test's faked receipt layer and matches the real `store.receipt` path in `send()`. Verified against `a2a-gateway.mjs` lines 415–420 and `receive()`/`receipt()`: the assertion set matches the actual code path.

### N2 — Adapter `cancel` is never exercised through the composed client (note)

The reject/cancel scenario drives `CancelTask` via raw `g.rpc(...)` only. The adapter exposes a `cancel()` method (`runtimes/a2a.mjs` lines 315–325) that composes connection + tenant matching + `GetTask`-style parsing, and this e2e file is the natural place to prove that composition works against the real gateway. The raw-RPC path does satisfy the brief's "cancel" scenario and unit tests cover the adapter mapping, so this is a coverage observation, not a defect.

### N3 — Clarification note shape check is partly tautological on `at` (note)

`assert.deepEqual(proposal.notes, [{ at: proposal.notes[0].at, text: reply }])` copies the timestamp from the value under test, so `at` cannot fail; the assertion still validates note count, `text`, and the exact key set (extra keys would fail `deepEqual`). The meaningful invariants (one note, exact reply text, no package growth) are covered by separate assertions in the same test.

### N4 — ETag asserted as changing but the 304/If-None-Match revalidation is left to the unit layer (note)

The live-skills test asserts `after.etag !== before.etag` and new skill presence over the real HTTP boundary, which is the right composed check. The 304 conditional path is already exercised over a request/response boundary in `test/a2a-gateway.test.mjs` (lines 128–132, 675), so nothing is untested overall; the e2e simply does not repeat it.

## Positive checks (assertions verified against production code)

- **Discovery**: card skills are exactly `['alpha/api', 'alpha/core', 'beta/tests']` — confirms coordinator exclusion (`claude` lane with `review` capability produces no skill, matching `skillIds` default exclusions), `generalist: true` folds into `core`, and every lane agent/model string (`phantom-worker`, `phantom-model-9`, …) is absent from the raw card body.
- **Approval package**: the fake assessor receives exactly one package whose fields match `approveProposal`'s construction (`objective`, `files`, `channel: 'a2a'`, `source: {a2a, caller}`, `authorization.dispatch === true`) and which provably does **not** contain the caller's free text — the brief-only invariant.
- **State projection**: SUBMITTED→"approved; waiting for a worker", WORKING→"in progress", INPUT_REQUIRED→question text, REJECTED→reason, COMPLETED with a `result` artifact — each matches `statusFor()`/`taskView()` branches, and the adapter's state map (`submitted/working→running`, `input-required→question`, `completed→done`) matches `status()`.
- **Redaction**: the completed artifact assertion that no `/home/` path survives into the GetTask response exercises `publicText()`'s path redaction at the real boundary.
- **Scoping**: caller-scoped reads (same project, different caller → -32001 and empty ListTasks) and project-allowlist scoping (caller-c cannot see `alpha` in card or reads) both match `ownedProposal` and `projectFleets` filtering.
- **Live skills**: appending a lane to `fleet.json` changes the card on the next request without restart (no caching of fleets), with the new agent/model strings still hidden.
- **Isolation**: each scenario gets a fresh temp dir, own server on port 0, own authenticator and rate limiter (`perMinute: 1000` avoids 429 flakiness), and cleanup via `t.after` closes the server before removing the tree.

## Unverified areas

- The gateway's HTTP+JSON (non-JSON-RPC) binding is untouched here; unit tests in `a2a-adapter.test.mjs` cover it against a fake server, but no e2e drives it against this gateway (the gateway only implements JSON-RPC, so this is consistent).
- Concurrency behavior under the real `withDecisionLock` (e.g., cancel racing approval) is not exercised; covered at unit level in `a2a-gateway.test.mjs` line 533.
- Torn-journal and locked-store failure paths are out of e2e scope and remain covered only by unit tests.

## Verdict

Accept. All three acceptance criteria are met; findings are notes only. The test composes the real client, gateway, authenticator and approval flow over a live loopback boundary with meaningful, production-traced assertions, and adds no production changes.

# Independent Review: a2a-client-adapter

- **Task**: `a2a-client-adapter` (A3 — A2A client runtime adapter, outbound only, not wired to live lanes)
- **Reviewer**: `agy/gemini-4-hydrogen-high`
- **Implementation branch**: `agent/copilot/a2a-client-adapter`
- **Reviewed base**: `7c692dbb13479c92794df0e23e9fce4607103fb4`
- **Reviewed head**: `2d1950a1355342ac1e41f1550e28fd13582c082f`
- **Verdict**: `accept` (0 blocking findings, 3 should-fix findings, 2 notes)

## Summary

`src/runtimes/a2a.mjs` implements `createA2AAdapter({ endpoints, resolveToken, fetchImpl = fetch })` returning `{ id: 'a2a', dispatch, status, cancel }`, with an in-process `node:http` loopback test suite in `test/a2a-adapter.test.mjs`. Scope is strictly respected: only those two files are added, `package.json` is unchanged (no new dependencies), and the adapter is not registered or wired into any live dispatch path.

There are **no blocking findings**. All core A2A v1.0.0 wire names in `A2A_WIRE` (methods, state strings/terminal states, Agent Card path/fields, Message/Part/Artifact fields, auth header) match the specification, and all security invariants in `tasks/a2a-client-adapter.md` hold.

## A2A v1.0 Specification Check

Verified against the A2A Protocol v1.0.0 specification (`https://a2a-protocol.org/v1.0.0/specification/` and `github.com/a2aproject/A2A` `a2a.proto`):

- **Agent Card discovery & fields**: Uses `/.well-known/agent-card.json` and reads `supportedInterfaces[].url` and `supportedInterfaces[].protocolBinding` (`JSONRPC`, `HTTP+JSON`), matching the v1.0 `AgentCard` / `AgentInterface` schema (replaces pre-1.0 top-level `url` / `preferredTransport`).
- **JSON-RPC method names**: `SendMessage`, `GetTask`, `CancelTask` over JSON-RPC `2.0` (`id`, `method`, `params`) with `A2A-Version: 1.0`. Matches v1.0 §9.4 PascalCase method names.
- **HTTP+JSON paths**: `POST /message:send`, `GET /tasks/{id}`, `POST /tasks/{id}:cancel`. Matches v1.0 `a2a.proto` HTTP annotations (without the legacy `/v1` prefix).
- **Task states & terminal states**: Normalizes `TASK_STATE_*` enums (`TASK_STATE_SUBMITTED`, `TASK_STATE_WORKING`, `TASK_STATE_INPUT_REQUIRED`, `TASK_STATE_COMPLETED`, `TASK_STATE_FAILED`, `TASK_STATE_REJECTED`, `TASK_STATE_CANCELED`) as well as lowercase/hyphenated forms to the adapter contract states (`running`, `question`, `done`, `failed`, `cancelled`, `unknown`). All four v1.0 terminal states (`COMPLETED`, `FAILED`, `CANCELED`, `REJECTED`) map to terminal adapter states (`done`, `failed`, `cancelled`).
- **Message / Part / Artifact fields**: Outbound `SendMessage` uses `message.messageId`, `message.role: 'ROLE_USER'`, `message.parts: [{ text }]` (no legacy `kind` discriminator), `message.metadata: { taskId, jobId }`, and `configuration: { returnImmediately: true }`. Inbound extraction reads `payload.task ?? payload`, `a2aTask.id`, `status.state`, `status.timestamp`, `status.message.parts[].text`, and `artifacts`.
- **Auth header**: Sends `Authorization: Bearer <token>` when `tokenRef` resolves.

## Security & Karpathy Guidelines Check

- **Allowlist before any request**: `connection(lane)` runs `endpointFor(endpoints, lane && lane.a2a)` before `authorize` and before any `fetchImpl` call. Unknown endpoint names and disallowed URLs return `a2a_endpoint_not_allowed` with zero network calls.
- **HTTPS except loopback**: `safeUrl` allows only `https:`, or `http:` strictly for `127.0.0.1`, `::1`, or `localhost`, and rejects embedded credentials (`username`/`password`), query strings, and fragments. `request()` also passes `redirect: 'error'` to prevent off-origin or protocol-downgrade redirects.
- **Agent Card origin check**: `connection()` validates `service.url` with `safeUrl` and verifies `serviceUrl.origin === endpoint.origin` before invoking any RPC/REST operation.
- **Token redaction**: `authorize` and `request` catch blocks return static messages without raw error strings; `rpcResult` and `dispatch`/`status`/`cancel` pass outputs through `cleanString`/`cleanValue`, which apply `redactSecrets` from `src/strategy.mjs` plus literal token replacement (`…redacted…`), with error `detail` capped at 300 characters.
- **No listener outside tests**: `src/runtimes/a2a.mjs` imports only `node:crypto` and `../strategy.mjs`; no `node:http` server or listener exists outside `test/a2a-adapter.test.mjs`.
- **Karpathy guidelines**: Compact, single-module implementation (284 lines) with a single `A2A_WIRE` constant block for easy reconciliation with A1, zero speculative abstractions, surgical diff, and verified against clear success criteria.

## Findings

No `blocking` findings. Non-blocking findings:

### S1 — Use application/json for JSON-RPC and include application/json in Accept headers (should-fix)

In `src/runtimes/a2a.mjs` (`A2A_WIRE.contentType`, lines 10 and 91–99), `application/a2a+json` is sent as both `Content-Type` and `Accept` on every request, including JSON-RPC `POST` calls and `GET /.well-known/agent-card.json`. Per A2A v1.0.0 §9.1 (JSON-RPC Protocol Binding), JSON-RPC requests use `Content-Type: application/json`, whereas `application/a2a+json` applies to §11.1 (`HTTP+JSON`). Strict JSON-RPC servers or well-known discovery endpoints may return HTTP `415` or `406` unless JSON-RPC uses `application/json` and `Accept` includes `application/json`.

### S2 — Select the first compatible entry in supportedInterfaces instead of indexing [0] (should-fix)

In `src/runtimes/a2a.mjs` (lines 160–170), `connection()` inspects only `card.supportedInterfaces[0]`. In A2A v1.0, `supportedInterfaces` is a preference-ordered list that may declare `GRPC` first and `JSONRPC` or `HTTP+JSON` second. Scanning `supportedInterfaces` for the first interface with a supported `protocolBinding` (`JSONRPC` or `HTTP+JSON`) and matching origin avoids rejecting multi-transport Agent Cards.

### S3 — Add tests for the HTTP+JSON binding, JSON-RPC error payloads, and URL edge cases (should-fix)

`test/a2a-adapter.test.mjs` only exercises the `JSONRPC` binding (`src/runtimes/a2a.mjs:176-188`). The `HTTP+JSON` code path (`src/runtimes/a2a.mjs:190-208`), JSON-RPC `error` payload handling in `rpcResult` (`a2a_protocol` + redaction), missing `task.id` rejection, and `safeUrl` cases (`https:`, `http://[::1]`, `http://localhost`, userinfo/query/hash rejection, missing `lane.a2a`) are not tested.

### N1 — AgentInterface protocolVersion and tenant fields are ignored (note)

`src/runtimes/a2a.mjs` (lines 160–171) does not check `service.protocolVersion` (so a `0.3` interface in `supportedInterfaces` would be sent v1.0 wire payloads) and does not forward an optional `service.tenant` into HTTP+JSON paths (`/{tenant}/...`) or JSON-RPC params per `a2a.proto`.

### N2 — Minor edge behaviors in endpointFor, AUTH_REQUIRED, and direct Message replies (note)

In `src/runtimes/a2a.mjs` (line 51), `endpointFor()` calls `own(endpoints, name)` without requiring `typeof name === 'string' && name.length > 0`. Separately, `TASK_STATE_AUTH_REQUIRED` maps to `'unknown'` (matching the brief's "anything else → `unknown`"), and a synchronous `SendMessageResponse` carrying `{ message }` rather than `{ task }` returns `a2a_protocol` (expected for an adapter requiring an async task `ref`).

## Checks Performed

- `git diff 7c692dbb13479c92794df0e23e9fce4607103fb4 2d1950a1355342ac1e41f1550e28fd13582c082f` — inspected full diff (`src/runtimes/a2a.mjs`, `test/a2a-adapter.test.mjs`; 2 files, 521 insertions).
- `node --check src/runtimes/a2a.mjs` — passed (exit 0).
- `node --test test/a2a-adapter.test.mjs` — passed (6/6 tests passed, 0 failed).
- `npm test` — passed (1719/1719 tests passed, 0 failed, 0 skipped).
- `git diff --exit-code package.json` — passed (exit 0, no changes to `package.json`).

## Unverified Areas

- Live interoperability against an external A2A v1.0 server (not run; no live network/lane wiring in scope).
- Runtime execution of the `HTTP+JSON` binding branch (`src/runtimes/a2a.mjs:190-208`), which has no test coverage in `test/a2a-adapter.test.mjs`.
- Reconciliation against `docs/research/a2a-2026-12.md` (A1 artifact not yet present in this repository revision).

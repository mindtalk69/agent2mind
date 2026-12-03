# A3 — A2A client runtime adapter: independent review (codebuddy/hy3, 2026-12-03)

**Verdict: REJECT** — one blocking finding. Base `7c692dbb13479c92794df0e23e9fce4607103fb4`, head `2d1950a1355342ac1e41f1550e28fd13582c082f`. Reviewed exactly `git diff 7c692dbb13479c92794df0e23e9fce4607103fb4 2d1950a1355342ac1e41f1550e28fd13582c082f`: 2 new files, +521/−0 (`src/runtimes/a2a.mjs` +284, `test/a2a-adapter.test.mjs` +237), nothing else. Judged against `tasks/a2a-client-adapter.md`, `tasks/runtime-adapter-contract.md` § Spec, and the official A2A v1.0 specification/proto.

Assumptions stated up front (karpathy §1): `HEAD` in this worktree is the reviewed head and the tree was clean on entry; `src/runtime-adapter.mjs` (A2) and `docs/research/a2a-2026-12.md` (A1) were absent as the brief predicted, so I checked wire names directly against the v1.0 spec rather than deferring to A1. The fake server mirrors the implementation's wire names, so passing tests prove internal consistency, not wire correctness — I checked the wire strings separately. Only the two review files were written; no implementation file, server, merge or push.

## Findings

### B1 — HTTP+JSON `send` builds an invalid `message:` URL, so dispatch always fails on that binding (blocking)

`src/runtimes/a2a.mjs:191` passes `A2A_WIRE.paths.send` (`'message:send'`) as the *relative* argument to `new URL(relative, base)`. Because the first path segment contains a colon, the WHATWG URL parser treats `message:send` as an **absolute URL with scheme `message:`** and ignores the base entirely. Probe on this checkout:

- `new URL('message:send', 'http://127.0.0.1:1234/a2a/').href` → `message:send`, `.protocol` → `message:`, `.host` → `''` (whereas `new URL('./message:send', …)` → `http://127.0.0.1:1234/a2a/message:send`).
- `fetch` on that URL throws, so `request()`'s catch (`src/runtimes/a2a.mjs:136-137`) returns `failure('a2a_network', 'A2A request failed', …)`.

End-to-end probe with an in-process `node:http` server whose card advertises `protocolBinding: 'HTTP+JSON'` at `${server.url}/a2a`: `dispatch()` returned `{ ok:false, error:'a2a_network', detail:'A2A request failed' }` and the server saw **no** `message:send` request. The same probe's `status()` and `cancel()` worked (server observed `GET /a2a/tasks/remote-1` and `POST /a2a/tasks/remote-1:cancel`), because those relative paths begin with `tasks/`, so they are parsed as relative URLs.

This is not an unused branch: `connection()` explicitly accepts `HTTP+JSON` at `src/runtimes/a2a.mjs:168` as a supported binding, so the adapter promises that capability and then deterministically fails at its primary operation with a misleading network error. The A2A v1.0 method-mapping reference confirms `POST /message:send` is the correct REST path, so the intended URL is right — only the URL construction is wrong. Fix: prefix the path (`new URL('./message:send', base)`) or join it explicitly, and add one HTTP+JSON card test so CI covers it. The JSONRPC path (all shipped tests) is unaffected.

### S1 — Card interface selection hard-codes index 0, rejecting valid multi-interface cards (should-fix)

`src/runtimes/a2a.mjs:160-162` takes `card.supportedInterfaces[0]` unconditionally, then validates only that entry's origin and binding. `supportedInterfaces` is an array by design (A2A `AgentInterface`: the same agent may be exposed over several bindings). A card listing an unsupported binding first and a supported one second is a valid card, but is rejected before a usable interface is considered. Probe: a card with `[{ url: '${server.url}/grpc', protocolBinding: 'GRPC' }, { url: '${server.url}/rpc', protocolBinding: 'JSONRPC' }]` yields `{ ok:false, error:'a2a_protocol', detail:'A2A Agent Card declares an unsupported binding' }` with no RPC call made.

`should-fix`, not blocking: the single-interface JSONRPC case the brief tests works, and this spike is not wired to live lanes. Fix alongside N2: select the first interface whose `protocolBinding` is supported *and* whose origin matches the allowlist, rejecting only when none qualifies.

### N2 — `AgentInterface.tenant` is dropped, so multi-tenant agents would reject every request (note)

The proto declares `AgentInterface.tenant` (field 3) and states that when set, clients **MUST** include it in the `tenant` field of all request messages sent to that interface. `endpointFor()` (`src/runtimes/a2a.mjs:50-62`) and `connection()` discard it, and neither the JSONRPC params (`src/runtimes/a2a.mjs:180-185`) nor the HTTP+JSON bodies (`src/runtimes/a2a.mjs:194`, `:206`) carry `tenant`. A card advertising a tenant is therefore unusable. Noted rather than should-fix because it lies beyond the brief's explicit minimum and A1 (the evidence file meant to settle such calls) is absent; resolve it in the same interface-selection change as S1 when A1 is reconciled.

### N3 — Tests cover only the JSONRPC branch; several error paths are unexercised (note)

Every test card in `test/a2a-adapter.test.mjs` declares `protocolBinding: 'JSONRPC'`, so the entire HTTP+JSON branch (`src/runtimes/a2a.mjs:190-207`) is untested — this is how B1 passed CI. Also unexercised: the JSON-RPC error-envelope branch of `rpcResult()` (`:110-112` → `a2a_protocol`), token-resolution failure (`:117-125`), `AbortSignal.timeout` (`:134`), and an allowed `https:` endpoint. The existing `fetchImpl` injection makes these cheap to add with no external network.

## Acceptance-criteria coverage

| Criterion | Result |
| --- | --- |
| In-process `node:http` fake server on 127.0.0.1, no network | Met — `startServer()` (`test/a2a-adapter.test.mjs:10-16`) binds port 0 on 127.0.0.1. |
| send → working → completed w/ artifact; input-required; failed; cancel | Met for JSONRPC (tests 1–2). The HTTP+JSON binding's send is broken (B1). |
| Allowlist, non-loopback `http:`, Agent Card origin mismatch | Met — tests 3–4 assert rejection and, for the allowlist case, zero fetches. |
| Token in no returned field or thrown message | Met on the tested paths (tests 5–6); verified statically in `cleanText`/`cleanValue`/`failure`, `authorize()` and `request()` catch blocks. JSONRPC error text untested (N3). |
| No new dependency | Met — `git diff --exit-code package.json` is clean. |
| `npm test` green | Met — 1719 pass, 0 fail. |

Wire names were also checked against A2A v1.0 and are correct: JSONRPC methods `SendMessage`/`GetTask`/`CancelTask`; REST paths `/message:send`, `/tasks/{id}`, `/tasks/{id}:cancel`; card path `/.well-known/agent-card.json`; `protocolBinding` values `JSONRPC`/`GRPC`/`HTTP+JSON`; `TASK_STATE_*` names; and `return_immediately` rendered as lowerCamelCase `returnImmediately` (proto JSON mapping accepts it).

## Checks performed

- `git diff <base> <head>` (stat + full): exactly the two deliverable files, no out-of-scope changes.
- `node --check src/runtimes/a2a.mjs` → OK (Node v22.23.3; brief requires ≥20).
- `node --test test/a2a-adapter.test.mjs` → 6 tests, 6 pass, 0 fail.
- `npm test` → 1719 pass, 0 fail, 0 skipped.
- `git diff --exit-code package.json` → clean.
- Read `tasks/a2a-client-adapter.md`, `tasks/runtime-adapter-contract.md`, `tasks/a2a-spec-evidence.md`; confirmed `src/strategy.mjs:600-608` `redactSecrets` is the function imported.
- Fetched the A2A v1.0 spec pages and `specification/a2a.proto` for method names, REST paths, `AgentInterface`, `SendMessageConfiguration` and `TaskState`.
- Static trace of every token-bearing path (`headers`, `authorize`, `request`, `rpcResult`, `failure`, `cleanValue`) plus token-echo and HTTP/network-error tests.
- Three read-only runtime probes against temporary in-process servers: multi-interface card (S1), full HTTP+JSON dispatch/status/cancel (B1), and isolated `new URL` parsing (B1 root cause). All servers were closed by the probe; no external network.
- Karpathy §2–§4: review stayed within the two required files; no speculative rewrites were proposed beyond fixes traceable to concrete reproductions.

## Unverified areas

- No real A2A agent was contacted — the fake server is written to the implementation's own wire names; wire compliance was checked against the spec text instead.
- `docs/research/a2a-2026-12.md` (A1) did not exist at review time, so a later A1-vs-implementation reconciliation (especially interface selection and `tenant`) has not happened.
- No live-lane wiring or dispatcher integration: out of scope by the brief (`src/runtime-adapter.mjs` is absent).
- HTTPS allowlisted endpoints and the real 30-second `AbortSignal.timeout` behavior were not exercised (tests avoid external network and long waits).
- Token redaction on JSON-RPC protocol error bodies was reasoned from code, not observed in a test (N3).
- No other reviewer verdict for this task was present to cross-check against; this is codebuddy's independent assessment.

## Verdict rationale

The deliverable satisfies all six written acceptance criteria under `npm test`, uses the correct v1.0 wire names, and handles the allowlist/origin/token security checks on the tested paths. However, it advertises the spec-defined `HTTP+JSON` binding and that binding's `dispatch` is deterministically broken by a URL-parsing mistake, with a reproduced failure and no test covering it. That is a blocking correctness defect in the delivered adapter, so the verdict is **reject**; S1/N2/N3 are follow-ups in the same area.

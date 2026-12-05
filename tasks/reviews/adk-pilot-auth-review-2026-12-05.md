# Independent Security Review: ADK Pilot Reviewer Bearer Auth (`SR1`)

- **Task**: `adk-pilot-auth-review` (`SR1`)
- **Reviewer**: `agy/gemini-4-hydrogen-high`
- **Base / Head**: `3946c350e7726cbff1fd21237a6308bf7525dfee`
- **Target files reviewed (outside repo, read-only)**:
  - `/home/orca/adk-pilot/review_agent.py` (`BearerAuth` and `a2a_app` construction)
  - `/home/orca/adk-pilot/run-review-agent.sh`
- **Related repo files inspected**:
  - `src/runtimes/a2a.mjs`
  - `src/a2a-auth.mjs`
  - `src/provider-vault.mjs`
  - `src/runtime-adapter.mjs`
  - `src/review-verdict.mjs`
- **Verdict**: `accept` (0 blocking findings, 0 should-fix findings, 3 notes)

## Summary

The bearer-token authentication wrapper (`BearerAuth`) in `/home/orca/adk-pilot/review_agent.py` and the launcher `/home/orca/adk-pilot/run-review-agent.sh` satisfy all stated security requirements and fail closed. `BearerAuth` wraps the outer Starlette ASGI application returned by `google.adk.a2a.utils.agent_to_a2a.to_a2a(...)`, intercepting every incoming ASGI scope before Starlette routing or any ADK/A2A endpoint runs. Inspection of `to_a2a` (`google/adk/a2a/utils/agent_to_a2a.py`) and `_compat.attach_a2a_routes_to_app` (`google/adk/a2a/_compat.py`) confirms that `to_a2a` only attaches the agent-card `GET` route (`/.well-known/agent-card.json`) and JSON-RPC `POST` route (`/`) onto that single Starlette `app` during lifespan startup, with no side-channel listeners or routes that bypass `BearerAuth`.

There are **no blocking or should-fix findings**. Three minor hardening/behavior notes are recorded below.

## Design Intent Verification

| Design intent requirement | Status | Evidence (file & lines) |
|---|---|---|
| Every HTTP request, the agent card included, needs exactly one `Authorization: Bearer <token>` header; constant-time comparison (`hmac.compare_digest`) over bytes; missing, wrong, or duplicate headers return `401`. | **Confirmed** | `/home/orca/adk-pilot/review_agent.py:76,88-90,94-98,102`; `to_a2a` mounts both `/.well-known/agent-card.json` (`GET`) and `/` (`POST`) inside the wrapped `Starlette` app (`agent_to_a2a.py:269-293`, `_compat.py:971-999`). `BearerAuth.__call__` checks `len(auth) != 1 or not hmac.compare_digest(auth[0], self.expected)` over `bytes` (`b"Bearer " + token.encode()`) before `self.app`, covering all paths and methods (including `HEAD` and `OPTIONS`). |
| Any `Origin` header → `403` (no browser callers). Websockets are closed with `1008`. Lifespan passes through. | **Confirmed** | `/home/orca/adk-pilot/review_agent.py:79-87,94-98`. `scope["type"] == "lifespan"` passes through (`79-80`) so `to_a2a` can run `setup_a2a` in `_combined_lifespan`; `scope["type"] == "websocket"` sends `{"type": "websocket.close", "code": 1008}` and returns without calling `self.app` (`81-84`); any other non-`http` scope also returns without calling `self.app` (`81-84`); any `origin` header returns `403` before auth (`85-87`). |
| Fails closed: a missing or `< 32` character token stops startup. The token is popped from `os.environ` after it is read. | **Confirmed** | `/home/orca/adk-pilot/review_agent.py:72-74,101-103` and `/home/orca/adk-pilot/run-review-agent.sh:7-8,10`. `run-review-agent.sh` runs with `set -euo pipefail` and exits `3` if `readProviderKey("adk-pilot")` is empty (`7`); at module import, `review_agent.py:101-103` pops `ADK_PILOT_TOKEN` from `os.environ`, passes it to `BearerAuth(...)` (which raises `RuntimeError` if missing or `len(token) < 32` at `73-74` before uvicorn binds `127.0.0.1:8702`), and deletes `_token`. |
| Bind stays `127.0.0.1`. The agent2mind A2A client (`src/runtimes/a2a.mjs` `headers()`, ~172-183) sends the bearer on every call, the card included. | **Confirmed** | `/home/orca/adk-pilot/run-review-agent.sh:10` (`--host 127.0.0.1 --port 8702`), `/home/orca/adk-pilot/review_agent.py:102` (`to_a2a(..., host="127.0.0.1", port=8702)`), and `src/runtimes/a2a.mjs:172-184,325-334,341,373-376,431-462`. `headers()` sets `authorization: Bearer ${token}` when `token` is present, and every `request()` call (Agent Card `GET`, JSON-RPC `POST`, HTTP+JSON `send`/`get`/`cancel`) passes `headers(...)` with `redirect: 'error'`. |
| Known limit, accepted as in GW2 (`src/a2a-auth.mjs`): same-user local processes are not isolated and can read the vault file and `/proc/<pid>/environ`. | **Confirmed** | `src/a2a-auth.mjs:9-10`, `/home/orca/adk-pilot/run-review-agent.sh:7-8`, `/home/orca/adk-pilot/review_agent.py:101`. Vault key and scripts are local same-user files (`review_agent.py` mode `600`, `run-review-agent.sh` mode `700`), and `ADK_PILOT_TOKEN` is passed via process environment at `exec` (so `/proc/<pid>/environ` visibility to same-user processes remains a known, accepted boundary). |

## Findings

### N1 — Header matching assumes ASGI-normalized lowercase header names (note)

In `/home/orca/adk-pilot/review_agent.py:86,88` (recorded as `adk-pilot/review_agent.py` in the verdict JSON to satisfy the relative-path schema), `BearerAuth.__call__` compares `name == b"origin"` and `name == b"authorization"` directly without `.lower()`. Under the active runtime (`uvicorn` `0.55.0` using `h11_impl.py`, where HTTP headers are lowercased via `[(key.lower(), value) for key, value in event.headers]`, and `httptools` is not installed), as well as the ASGI HTTP specification, header names are guaranteed to be lowercase `bytes`, so there is no live bypass. Normalizing `name.lower()` would harden `BearerAuth` against non-conforming ASGI servers or test doubles that pass mixed-case header names.

### N2 — Pre-accept WebSocket close emits HTTP 403 on wire and 403 replies include WWW-Authenticate (note)

In `/home/orca/adk-pilot/review_agent.py:82-83`, `BearerAuth.__call__` sends `{"type": "websocket.close", "code": 1008}` before `websocket.accept`. In `uvicorn` (`websockets_sansio_impl.py:469-482`), a pre-accept `websocket.close` rejects the HTTP upgrade with `403 Forbidden` (without completing a WebSocket handshake or sending a `1008` frame); WebSocket access is still cleanly denied before reaching `self.app`. Separately, `BearerAuth._deny` (`/home/orca/adk-pilot/review_agent.py:94-97`) emits `(b"www-authenticate", b"Bearer")` on both `401` and `403` responses; `WWW-Authenticate` is only meaningful on `401` responses (harmless on `403`).

### N3 — Raw-byte `hmac.compare_digest` length side channel and unstripped token length check (note)

Unlike `src/a2a-auth.mjs:130-135` (which SHA-256 hashes presented and stored tokens to fixed 32-byte digests before `timingSafeEqual`), `/home/orca/adk-pilot/review_agent.py:76,89` calls `hmac.compare_digest(auth[0], self.expected)` directly over `bytes`. `hmac.compare_digest` short-circuits when input lengths differ, revealing only the length of `Bearer <token>` (negligible for a >=32-character random token). Additionally, `BearerAuth.__init__` (`/home/orca/adk-pilot/review_agent.py:73`) checks `len(token) < 32` without stripping whitespace; `run-review-agent.sh` avoids whitespace-only tokens because `readProviderKey` (`src/provider-vault.mjs:59`) trims whitespace and exits non-zero on empty values.

## Checks Performed

- Read and audited `/home/orca/adk-pilot/review_agent.py` (lines 1-103) and `/home/orca/adk-pilot/run-review-agent.sh` (lines 1-10) without reading `.key` files or printing/storing any secret values.
- Inspected `src/runtimes/a2a.mjs`, `src/a2a-auth.mjs`, `src/provider-vault.mjs`, `src/runtime-adapter.mjs`, and `src/review-verdict.mjs`.
- Inspected installed runtime code in `~/.venvs/adk-pilot`:
  - `google/adk/a2a/utils/agent_to_a2a.py` (`to_a2a`) and `google/adk/a2a/_compat.py` (`attach_a2a_routes_to_app`)
  - `a2a/server/routes/agent_card_routes.py` and `a2a/server/routes/jsonrpc_routes.py`
  - `uvicorn/protocols/http/h11_impl.py` (`H11Protocol.handle_events` header lowercasing and `RequestResponseCycle.send` `HEAD` body suppression) and `uvicorn/protocols/websockets/websockets_sansio_impl.py` (pre-accept `websocket.close` handling).
- Validated verdict JSON syntax and `validateVerdict` schema compliance (`src/review-verdict.mjs`).
- Verified no secret values appear in either deliverable file.

## Unverified Areas

- Live HTTP/WebSocket probing against a running `uvicorn` instance on `127.0.0.1:8702` (server was intentionally not started per review constraints; Orchestrator's 2026-12-05 live check results were not re-executed).
- Runtime contents of `/home/orca/adk-pilot/uvicorn.log*` and the vault `.key` files (excluded by review constraints).

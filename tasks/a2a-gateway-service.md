# Task: GW4 — A2A gateway service: own process and unit, audit per call, open-proposal cap, caller CLI

Type: core

## Goal
Run the merged gateway (GW1/GW1b/GW3b, `src/a2a-gateway.mjs`) with GW2 auth (`src/a2a-auth.mjs`) as its
own process, per contract `docs/a2a-gateway.md` §1, §2, §9 and plan `tasks/a2a-gateway-plan.md` (GW4).
The gateway must never run inside the dashboard process (a restart must not kill workers in the
dashboard's cgroup).

Files:
- bin/a2a-gateway.mjs
- src/a2a-gateway.mjs
- src/install-service.mjs
- bin/agent2mind.mjs
- test/a2a-gateway-service.test.mjs
- test/a2a-gateway.test.mjs
- test/install-service.test.mjs
- README.md
- docs/HANDOFF.md

## Classification and review
- Incorrect-result impact: high (exposes a network listener). Two independent reviewers.
- Base: main.

## Scope
1. **`bin/a2a-gateway.mjs` serve (default command):**
   - `A2M_A2A_GATEWAY` not exactly `on` → print one line (`a2a gateway off (A2M_A2A_GATEWAY != on)`) and exit 0; no listener.
   - Bind `A2M_A2A_HOST` (default `127.0.0.1`) : `A2M_A2A_PORT` (default `7318`). A host not in
     `LOOPBACK_HOSTS` (src/install-service.mjs) with zero enabled callers (`listCallers`) → exit 2 with a
     message; never listen.
   - `createGateway({ stateDir: STATE_DIR, authenticate: createAuthenticator({ stateDir: STATE_DIR }),
     audit: createAuditLog({}), baseUrl: 'http://<host>:<port>', version: <package.json version> })`;
     `http.createServer(gateway.handle)`; SIGTERM/SIGINT close the server and exit 0.
2. **`bin/a2a-gateway.mjs callers add <id> --projects <a,b|*>` / `callers remove <id>` / `callers list`:**
   wraps `addCaller`/`removeCaller`/`listCallers`. `add` prints the token once with a line saying it is
   not stored and cannot be shown again. `list` never prints hashes.
3. **Audit (GW2 review N2):** `createGateway` takes an optional `audit(entry)` (default no-op). `handle`
   calls it exactly once per request after the response is decided, with `{ caller, method, tenant,
   taskId, outcome }`: caller from auth (`'-'` when auth failed), method = JSON-RPC method or
   `GET card` / HTTP method + path for non-RPC, tenant and task id from params when present (taskId of the
   returned task for SendMessage), outcome = HTTP status for empty responses, `ok` or the JSON-RPC error
   code otherwise. An audit that throws never changes the response. Never pass request text or headers.
4. **Open-proposal cap (§9):** `createGateway` takes `maxOpenProposals = 20`. A new SendMessage (no
   `taskId`, not a dedupe repeat) from a caller that already has `maxOpenProposals` proposals in state
   `proposed` → HTTP 429, empty body, no receipt and no proposal written. Dedupe repeats and
   clarification notes are not counted against the cap.
5. **Unit:** `agent2mind install-service --a2a [--port 7318] [--host 127.0.0.1] [--dry-run]` writes user
   unit `agent2mind-a2a.service` running `node bin/a2a-gateway.mjs` with `A2M_A2A_GATEWAY=on`,
   `A2M_A2A_HOST`, `A2M_A2A_PORT`, `Restart=on-failure`. `uninstall-service --a2a` removes it. Follow the
   existing servicePlan/dry-run shape and tests in test/install-service.test.mjs.
6. **Docs:** README section "A2A gateway" (switch, unit, callers CLI, approval commands from §7, the
   loopback/remote rule, the same-user-not-isolated note); docs/HANDOFF.md line for the new unit/port.

## Acceptance criteria (each a test)
- [ ] Switch off → exit 0, no listener (spawn the bin with a free port, connect fails).
- [ ] Non-loopback host with no callers → exit 2, no listener.
- [ ] Switch on, loopback → GET card answers 200 with ETag; POST SendMessage → SUBMITTED.
- [ ] One audit line per request with only the six fields; a throwing audit leaves the response unchanged.
- [ ] 21st open proposal from one caller → 429 and no new receipt/proposal line; a dedupe repeat still answers.
- [ ] `callers add` prints a token once; the vault file holds only its hash; `callers list` has no hash.
- [ ] install-service `--a2a --dry-run` plan names `agent2mind-a2a.service` and `bin/a2a-gateway.mjs`.
- [ ] `npm test` green.

## How to verify
```bash
node --check bin/a2a-gateway.mjs && node --check src/a2a-gateway.mjs && node --check src/install-service.mjs
node --test test/a2a-gateway-service.test.mjs test/a2a-gateway.test.mjs test/install-service.test.mjs
npm test
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files. Do not edit src/a2a-auth.mjs (auth is Orchestrator-owned).
- Do not install or start the unit on this machine; tests use temp dirs and free ports only.

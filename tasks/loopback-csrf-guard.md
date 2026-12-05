# Task: same-origin guard for state-changing requests, and a Host check in no-token mode

Type: core

## Goal
With no `A2M_TOKEN` (loopback mode), any web page in a browser on the server can POST to the dashboard.
For example, a `text/plain` body is still parsed as JSON by `body()` at `src/server.mjs:306`, so a
cross-site form can trigger `POST /api/apply`. Today only `/api/notices/dismiss` checks `Origin`
(`src/server.mjs:553-554`).

DNS rebinding also gets past an Origin check, because the attacker's Origin then equals the Host.
After this task:
- every state-changing request with a cross-site origin is refused;
- in no-token mode, a request whose Host is not loopback or explicitly allowed is refused;
- `docs/REMOTE.md` describes the real headers.

Found by the open-agent2mind API inventory (2026-12-06).

Files:
- src/server.mjs
- test/server-origin-guard.test.mjs
- docs/REMOTE.md

## Classification and review
- Required capabilities, tools, permissions and environment: core; Node ≥20; no network.
- Complexity and ambiguity: low to moderate; the rules are fully specified below.
- Incorrect-result impact: high. A wrong guard either locks the operator, the CLI and agents out of
  the dashboard, or leaves Apply/Deploy open to cross-site requests.
- Review depth: high-impact. This is the auth boundary.
- Independent reviewer: a separate session chosen by Hermes, not the implementer. The orchestrator
  also reviews line by line.
- Base: main at the commit that adds this brief.
- Head or immutable artifact: fill at review handoff.

## Scope
- In scope:
  1. **Helper `crossSite(req, url)`** in `src/server.mjs`, next to `authorized()` (line 70). It returns
     true when either:
     - an `Origin` header is present and differs from the request's own origin, computed exactly as
       line 553 does today (`x-forwarded-proto: https` → `https://${url.host}`, else `url.origin`); or
     - there is no `Origin` header and `Sec-Fetch-Site` is present and is `cross-site` or `same-site`.

     A request with neither header (curl, the CLI, agents, MCP) is not cross-site.
  2. **Apply the helper to every method except GET, HEAD and OPTIONS,** in every mode, right after
     the `authorized()` check (around line 509). Respond
     `json(res, 403, { error: 'same origin required' })`. Remove the now-duplicate check inside
     `/api/notices/dismiss` (lines 553-554); behaviour there must stay identical.
  3. **Host check, only when `TOKEN` is empty.** Compare the hostname of the `Host` header (port
     stripped; `[::1]` counts as `::1`) against `LOOPBACK_HOSTS` (line 67) plus the comma-separated,
     trimmed, lower-cased names in the new env var `A2M_ALLOWED_HOSTS`. On no match, respond
     403 `text/plain` `host not allowed`. Run this before `authorized()`. Read the env var once at
     startup, next to `TOKEN`.
  4. **`docs/REMOTE.md`:**
     - fix line 117 to say `x-frame-options: SAMEORIGIN` (the Architecture tab embeds
       `/characters/*-loop.html`);
     - add one row or paragraph on the same-origin rule;
     - document `A2M_ALLOWED_HOSTS`, for a Tailscale Serve or reverse proxy in front of a no-token
       loopback instance.
  5. **New test `test/server-origin-guard.test.mjs`.** Spawn the server the way
     `test/notices.test.mjs:240-242` does: `HOST: '127.0.0.1'`, a free port, the `A2M_*: 'off'` flags,
     and `A2M_FLEET_AUDIT: 'off'` (required by `test/test-server-env.test.mjs`). Point
     `AGENT2MIND_STATE` at a temp dir.
     - **No token** (delete `A2M_TOKEN` from the env; `A2M_ALLOWED_HOSTS: 'dash.example'`):
       - POST `/api/notices/dismiss` with `Origin: http://evil.example` → 403;
       - the same with no Origin and `Sec-Fetch-Site: cross-site` → 403;
       - the same with no Origin and no Sec-Fetch-Site, body `{}` → 400 (it passed the guard);
       - the same with the matching same-origin `Origin` → 400;
       - GET `/api/version` with `Host: evil.example` → 403;
       - GET `/api/version` with `Host: dash.example:7317` → 200;
       - GET `/api/version` with the default host → 200.
     - **Token set:**
       - GET `/api/version` with Bearer → 200 (unchanged);
       - GET `/api/version` with `Host: evil.example` and Bearer → 200 (no Host check when a token
         is set);
       - POST `/api/notices/dismiss` with Bearer and a foreign Origin → 403.
- Out of scope - do NOT touch:
  - `authorized()` semantics, cookie handling, `x-frame-options` value, SSE routes, any other route
    body, `public/`, the A2A gateway on port 7318, `mcp/`.

## Acceptance criteria
- [ ] All the test cases above pass.
- [ ] `npm test` is green, with no test removed or skipped.
- [ ] `node --check src/server.mjs`.
- [ ] The dashboard still works same-origin: browsers send a same-origin `Origin` on fetch POSTs,
      and that must pass.
- [ ] No new dependency; diff limited to the three Files.

## How to verify
```bash
node --check src/server.mjs
node --test test/server-origin-guard.test.mjs
npm test
```

## Review evidence
- Actual test results: fill at handoff.
- Dependencies, assumptions and known limitations: browsers that send neither Origin nor
  Sec-Fetch-Site on a cross-site POST (very old ones) are not covered; the token mode remains the
  real boundary.
- Reviewers inspect the diff and surrounding context directly; report blocking findings, nonblocking
  suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: maxAttempts 1.
- Unknown cause with no commits: reassign (project default).
- On a token, payment, quota, rate-limit, network, timeout or unknown failure, Hermes moves the task to
  another idle eligible lane within this budget and reports it to the Orchestrator's inbox and
  tasks/ROUTING-LOG.md. Task failures, killed runs, partial work, high-impact tasks and an exhausted
  budget return to the Orchestrator.

## Constraints
- No new dependencies.
- Do not change public APIs or function signatures beyond adding `crossSite` and the env var above.
- Match existing style; no unrelated refactors, renames or reformatting.
- If something is ambiguous, choose the simplest option and note it at the end.

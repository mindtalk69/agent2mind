# Task: Content-Security-Policy frame rule for every dashboard response (T3c)

Plan: `command-deck-shell` r1.2, task T3c. Lane: core (server, security header). **Repo: this repo (agent2mind), dispatched from its own project.** You already work in
a fresh worktree on branch `agent/claude/t3-base` (it contains the unmerged tokens task T1); the main checkout has
uncommitted changes you must never touch or stage. Commit on your branch only; no push, merge or branch switch.
Binding contract (the Tauri side was built and reviewed against it): the eight window commands, the handshake and the drag
rules below come from `docs/superpowers/specs/2026-12-14-shell-ipc-contract.md` r1.2 in the other repo. You cannot read it; everything
you need is in this brief. Do not widen it.

## Goal
Every HTTP response of the agent2mind server carries `Content-Security-Policy: frame-src 'self'; frame-ancestors 'self'`. This is the mandatory mitigation for a
risk the operator accepted in the desktop shell: on Linux the shell cannot tell which embedded frame sent a window command, so the dashboard must not be able to embed
or be embedded by any other origin. The dashboard's own Architecture tab embeds same-origin `/characters/*-loop.html` frames, which `'self'` keeps working
(the server already sends `x-frame-options: SAMEORIGIN` for that reason). The policy must contain ONLY these two directives, so scripts, styles, images, fonts and
connections (CDN scripts, Google Fonts, map tiles, event streams) are unaffected.

## Context
- File to change: `src/server.mjs`. At the top of the request handler (line ~557) the server already sets `cache-control: no-store`, `x-frame-options: SAMEORIGIN` and
  `referrer-policy: no-referrer` with `res.setHeader`, before anything can call `writeHead`, so those headers reach every response including 401 and 403.
- The server is a script (no exports; it listens at module level). Env vars (`PORT`, `HOST`, `A2M_TOKEN`, see the top of `src/server.mjs`); on loopback with no `A2M_TOKEN`, requests are allowed.
- Pattern for small pure modules and their tests: any `src/*.mjs` helper with a `test/*.test.mjs` beside it (for example `src/build-info.mjs`).

## Scope
- In scope: new `src/security-headers.mjs`, edit `src/server.mjs` (replace the two header lines `x-frame-options` and `referrer-policy` with one call; leave `cache-control` where it is),
  new `test/security-headers.test.mjs`.
- Out of scope, do NOT touch: `public/*`, any other `src/*`, `data/*`, `AGENTS.md`, `CLAUDE.md`, the Tauri shell.

## Design
`src/security-headers.mjs` exports:
- `FRAME_POLICY` = `"frame-src 'self'; frame-ancestors 'self'"` (a constant, exactly this string).
- `SECURITY_HEADERS` = a frozen object `{ 'x-frame-options': 'SAMEORIGIN', 'referrer-policy': 'no-referrer', 'content-security-policy': FRAME_POLICY }`.
- `applySecurityHeaders(res)`: calls `res.setHeader(name, value)` for every entry. It must be the first thing the handler does after `cache-control`, so every code path gets the headers.

## Acceptance criteria
- [ ] `SECURITY_HEADERS` has exactly those three entries; `FRAME_POLICY` equals the exact string; the policy contains only `frame-src` and `frame-ancestors` (a test parses the directive names).
- [ ] `applySecurityHeaders` sets all three through `setHeader` on a fake response.
- [ ] `src/server.mjs` imports and calls `applySecurityHeaders(res)` exactly once, before the `try {` of the handler, and no longer contains the literals `x-frame-options` or `referrer-policy`
      (a source-level test asserts, inside the request handler body only, i.e. the text after `http.createServer(async (req, res) => {` up to its closing, that the call comes after the `cache-control` line and before the handler's `try {` and before every `res.writeHead` that appears inside the handler; do NOT compare against `res.writeHead` calls outside the handler (the `json` helper near line 328 has one and is defined earlier in the file), and that the literals `x-frame-options` and `referrer-policy` no longer appear in `src/server.mjs`).
- [ ] Evidence run (not a test): start the real server on a free loopback port without `A2M_TOKEN`, request `/`, `/api/state` (or any JSON route) and a missing path, and paste the three response header sets
      into your report, showing the CSP and the other two headers on each. Then stop the server you started.
- [ ] `node --test` passes.

## How to verify
```bash
cd <your worktree>
node --test test/security-headers.test.mjs
node --test
```

## Constraints
- No new dependencies. Do not add any CSP directive other than the two named; do not use `Content-Security-Policy-Report-Only`.
- No `git push`, no merge, no branch switch. Stop the server process you start, and only that one. If anything conflicts with the files you read, stop and say so instead of guessing.

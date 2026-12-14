# Task: T3 fix round 4 (server security headers and theme test): S4, S5 from the independent review

Plan: command-deck shell r1.2, task T3c. Branch base: `agent/claude/t3-integration` (code head d4eda65). Earlier brief for the same files: `tasks/agent-security-headers.md`. A different worker fixes `public/titlebar.js` and `public/titlebar.css` at the same time; do not touch `public/` or `test/titlebar*.test.mjs`.
Files: src/security-headers.mjs, src/server.mjs, test/security-headers.test.mjs, test/theme.test.mjs

## Why
An independent review of the integrated head found two problems in your files.

### S4: the frame policy does not reach successful project-icon responses
`src/server.mjs` near line 1186: the successful `/api/projects/icon` response calls `res.writeHead(200, {... 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox" })`. Node's `writeHead` headers override a previously `setHeader`-set header of the same name, so that response carries only the icon policy, not `frame-src 'self'; frame-ancestors 'self'`. The icon policy is stricter (`default-src 'none'` already forbids child frames), so this is not a weakening, but the contract is "every response carries the frame policy" and the existing source-placement test cannot see this.
Required: keep the icon's own restrictive policy AND deliver the shared frame policy, as two separate enforced policies so they intersect (do not merge them into one string and do not widen `default-src 'none'`). Node sends an array header value as multiple header lines. Add a small helper in `src/security-headers.mjs` (for example `withFramePolicy(existing)` returning `[existing, FRAME_POLICY]`) and use it at the icon route. Then check every other `res.writeHead(` and `res.setHeader(` call in `src/*.mjs` that sets `content-security-policy`, `x-frame-options` or `referrer-policy` itself, and list in your report what you found (change nothing else unless one of them drops the frame policy; if one does, fix it the same way and say so).
Test: an HTTP-level assertion that a SUCCESSFUL icon response carries both policies and the existing `x-content-type-options`. Use the existing helpers (`test/helpers/server.mjs`); see how other tests reach `/api/projects/icon`. If the existing harness cannot produce a project with an icon without editing files outside your list, instead (a) unit-test the helper against a fake `res`, and (b) keep a source assertion that the icon route's `writeHead` goes through the helper, and say plainly in your report that the HTTP assertion was not possible and why.

### S5: theme.test.mjs was loosened without need
`test/theme.test.mjs` reads `tokens.css` together with `style.css` (that part is necessary and stays), but the three original assertions were rewritten looser. All three original forms still pass against the combined input. Restore them exactly:
```js
assert.match(css, /\.agent-panel,\.coord-panel\{\s*\n?\s*--identity-accent:/);
assert.match(css, /\.coord-panel\.hermes\{--identity-accent:var\(--hermes-fg\)\}/);
assert.match(css, /\.coord-panel\.jev\{--identity-accent:var\(--jev-fg\)\}/);
```
Run them; if one genuinely fails against the combined CSS, stop and report which and why instead of loosening it.

## Acceptance
1. Test for S4 as above passes and FAILS against the d4eda65 version of `src/server.mjs` (state how you checked).
2. `test/theme.test.mjs` differs from the version at the base `faf6bbc` only in the `css` input (tokens.css + style.css); the three assertions are byte-identical to the originals.
3. `src/security-headers.mjs` still exports `FRAME_POLICY`, `SECURITY_HEADERS`, `applySecurityHeaders` unchanged in behaviour; the policy string is still exactly `frame-src 'self'; frame-ancestors 'self'`.
4. Evidence run: start the real server on a free port with `PORT`, `HOST=127.0.0.1` and a throwaway state dir if the harness allows, and print the response headers for `/`, a JSON route, a missing path and (if possible) a successful icon; stop the server you started. If a successful icon cannot be produced, say so.
5. No other file edited.

## How to verify
```bash
node --test test/security-headers.test.mjs test/theme.test.mjs
node --test
```

## Constraints
Only the four files above. No new dependencies. No push, merge, rebase or branch switch. One commit.

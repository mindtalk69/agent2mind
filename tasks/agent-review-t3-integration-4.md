# Task: independent FOURTH review of the T3 integration after fix round 4 (tokens T1, title bar T3a/T3b, frame CSP T3c)

Plan: `command-deck-shell` r1.2 (docs/superpowers/plans/2026-12-14-command-deck-shell.md in the open-agent2mind repo; you cannot read it, everything you need is here).
Implementation briefs, in this repo: `tasks/agent-tokens-css.md`, `tasks/agent-titlebar-js.md` (contains the DOM contract and the shell API), `tasks/agent-titlebar-js-fix-tests.md`, `tasks/agent-titlebar-css.md`, `tasks/agent-security-headers.md`. Read them first and judge the diff against them.
Files: tasks/reviews/t3-integration-review4-2026-12-14.verdict.json

## Goal
An independent review of `git diff faf6bbcbba7251a34c478ad2b7b45e642981243c 307a1e8a8f2c77fcde392d2dafb15350ec966720` in `/home/orca/projects/agent2mind` (branch `agent/claude/t3-integration`; base is where the branch left main). Write the verdict to the one file above. Do not edit any other file.

## What the change is for
The Tauri desktop shell loads this dashboard (served by the Node server) in a webview. The dashboard now draws its own title bar there and calls eight window commands exposed by the shell, only inside the shell (`window.__OA2M__.shell === true`); in a normal browser tab nothing may change. The shell has a known accepted risk on Linux: an embedded frame can be authorized as the dashboard, so the dashboard must not be embeddable or embed other origins, which is what the Content-Security-Policy header is for. A mistake in `public/titlebar.js` can take a window's controls away from a user; a mistake in the header weakens an accepted risk.


## Fourth review: what changed since your last review
Your last review rejected head d4eda65 with B1 (blocking) and S1 to S5 (should-fix). The orchestrator merged two fix branches; the code head to review is now `307a1e8a8f2c77fcde392d2dafb15350ec966720` (branch `agent/claude/t3-integration-r2`, base `faf6bbcbba7251a34c478ad2b7b45e642981243c`). Judge `git diff faf6bbcbba7251a34c478ad2b7b45e642981243c 307a1e8a8f2c77fcde392d2dafb15350ec966720` fresh, then mark each earlier finding resolved, partly resolved or not resolved with file and line, and say whether the fix created a new problem.
- B1, titlebar.js: one serialized `handshake()` for initial load and persisted pageshow (a `handshakeQueued` follow-up after a successful pending one), terminal `failHandshake()` on false or rejection, ignored once `dead`. Try to break it: a pageshow during the pending handshake, a rejection, a second pageshow after failure, `dead` set while `handshakePending` is true, any path where `chromeReady` is called after failure, any path where the OS title bar can be removed while no custom bar is drawn.
- S1: all listeners now go through one tracked list including trigger and menu listeners; `showError`, `applyState`, `stateNow` and `settleState` return once `dead`.
- S2/S3, titlebar.css: flex shrink and truncation at narrow widths; `.modal` and `.modal-panel` offsets inside the offsets block. You cannot run a browser; reason from the CSS and say what you could not confirm.
- S4: `src/security-headers.mjs` `withFramePolicy` and its use at the icon route (two separate policies as a header array); an HTTP test now covers a successful icon response.
- S5: `test/theme.test.mjs` restored to the three original regex assertions, with the combined tokens.css + style.css input.
Known and accepted, as before: nothing was run in a browser or the shell; CI is unavailable; `gate-push` escalated this head on its `tests` criterion again (0.42, no reason logged; its offline scope, deleted-test and skip checks passed). Tell the operator what you think that escalation is about.
The orchestrator ran the full suite at this head: 2792 tests, 0 failing; and confirmed the six new B1/S1 regression tests fail against d4eda65's titlebar.js.

## Where to look hardest
1. `public/titlebar.js`: it may call `window.__TAURI__.core.invoke` with exactly eight names (`oa2m_window_minimize`, `oa2m_window_toggle_maximize`, `oa2m_window_close`, `oa2m_window_start_drag`, `oa2m_window_state`, `oa2m_change_server`, `oa2m_forget_saved`, `oa2m_chrome_ready`) and nothing else. Check: no other name can ever reach `invoke`; no rejected-call text reaches the DOM or the console; no dynamic text reaches `innerHTML`; the handshake failure path (a failed `oa2m_chrome_ready`) removes the bar, restores every moved node, removes all listeners and observers and never calls `chromeReady` again (the OS title bar must never be removed while no custom bar is drawn); `pageshow` handling; the two-step token forget; the native-title-bar opt-out and its way back (the `Use custom title bar` item added to `#header-menu .overflow-pop`); drag handling (primary button, not on interactive elements, `data-tauri-drag-region` absent everywhere in `public/`).
2. `public/titlebar.css`: every rule is scoped under `html[data-oa2m-chrome="on"]` so nothing changes without the attribute; the `!important` offsets for `.inspector`, `.map-card.is-fallback-full` and `.inspector-scrim` do not hide content; check for any other sticky or fixed element in `style.css` and `compact-panel.css` that would sit under the 40px bar. Check the script and the stylesheet agree on every class and attribute (the orchestrator compared class names and found them consistent; verify the attributes and states yourself).
3. `src/security-headers.mjs` and `src/server.mjs`: `Content-Security-Policy: frame-src 'self'; frame-ancestors 'self'` must reach every response of the dashboard server, including 401, 403, 404, redirects, event streams and static files. `src/server.mjs` has at least one route that sets its own `content-security-policy` (the icon route near line 1186: `default-src 'none'; style-src 'unsafe-inline'; sandbox`); judge whether that overrides the frame policy in a way that matters. Say whether any other HTTP listener in this repo serves dashboard content and is not covered.
4. T1 tokens (`public/tokens.css`, `public/style.css`, three existing tests): the move must lose nothing. The three existing tests `test/arch-fx.test.mjs`, `test/architecture-view.test.mjs`, `test/theme.test.mjs` were edited (9 lines) to read `tokens.css` together with `style.css`, and two regexes in `test/theme.test.mjs` were loosened (`\s*\n?\s*--identity-accent:` became `[^}]*--identity-accent:`, and the two `.coord-panel.hermes` / `.coord-panel.jev` patterns no longer require the declaration to be the only one in its block). Decide whether that weakens what those tests protect, and whether it needed to change. `gate-push` escalated this branch on the `tests` criterion (score 0.48, no reason given); its offline checks (scope, deleted tests, skips) passed. Tell the operator what you think the escalation was about.
5. Tests that exist for the new code (`test/titlebar.test.mjs`, 21 tests; `test/titlebar-css.test.mjs`, 7; `test/security-headers.test.mjs`, 3): do they protect the behaviours above, or only mirror the implementation? The orchestrator confirmed that 9 of the 21 title bar tests fail against the first version of the script, which `goose` wrote and which lacked the fixes.

## Known and accepted, do not report as findings
- Nothing was run in a browser or in the shell, on any OS. CI is unavailable (account billing). State what you could and could not verify.
- The maximize button only changes its label, not its icon, and the `Use custom title bar` button has no class so it will not match the other buttons in that menu. Cosmetic, for a later pass.
- The command palette trigger is not drawn on purpose (a later task fills `.oa2m-tb-center`).

## Report format
`tasks/reviews/t3-integration-review4-2026-12-14.verdict.json`: `verdict` (accept | accept-with-should-fix | reject), `reviewer`, `task`, `base`, `head`, `findings` (each with `id`, `severity` blocking | should-fix | nit, `file`, `line`, `problem`, `fix`), `checks` (commands run and results), `unverified`, `notes`. Separate blocking findings from suggestions and list what you could not verify.

## How to verify
```bash
cd <your worktree of the branch>
node --test
```
Run `node --test` in your worktree of the branch (the orchestrator saw 2782 tests, 0 failing, at the head below). Do not run anything in the main checkout of agent2mind, it has unrelated uncommitted changes. Pin your review to head `307a1e8a8f2c77fcde392d2dafb15350ec966720`.

## Constraints
No edits except the verdict file; no push, merge, rebase or branch switch; no new dependencies.

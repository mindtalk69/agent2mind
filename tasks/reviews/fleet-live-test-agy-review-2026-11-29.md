# Review: Fleet live Test button (`agent/muse/fleet-live-test`)

- **Verdict:** accept
- **Reviewer:** agy/Gemini 4 Hydrogen (High)
- **Task:** `fleet-live-test` (`tasks/agent-muse-fleet-live-test.md`)
- **Base / Head:** `ae42d1b` .. `2d12b87`
- **Scope:** Read-only code review against brief requirements, lead notes, and `.agents/skills/karpathy-guidelines/SKILL.md`.

## Summary

The implementation cleanly satisfies all four parts of `tasks/agent-muse-fleet-live-test.md` and respects all scope constraints (`src/`, `public/index.html`, `public/style.css`, and unrelated tabs are untouched; no new dependencies). The diff in `public/app.js` (+27/-9) is minimal, surgical, and readable, accompanied by a focused 14-test suite in `test/fleet-live-test.test.mjs` that exercises the extracted real helpers from `public/app.js` plus the source wiring.

## Checklist against brief & lead notes

1. **Fleet card `a` carries `runTemplate` from scan (`public/app.js:694, 757, 10400-10402`):**
   - `renderFleet()` iterates directly over `S.scan.agents.map((a) => ...)`, where each `a` is the raw scan object produced by `scanAgents()` (`src/scan.mjs:557-583`) with `runTemplate: template` (`src/scan.mjs:549, 563`). It is not a merged or derived card object (`strategy` and `health` are looked up separately into `s` and `h`).
   - `canLiveTest(a)` checks `!!(a && Array.isArray(a.runTemplate) && a.runTemplate.length)`, so the card renders the `Test` button (`data-verify-live="${esc(a.id)}"`, `btn ghost mini`, expected `title`) only when `runTemplate` is a non-empty array.
2. **Branch agents vs. run-template agents (`src/headless.mjs`, `src/agents.mjs:72`):**
   - None of the built-in dispatcher-branch agents have `HEADLESS[id].run` or `headless.run` in `DEFAULT_AGENTS`, so `runTemplate` is `null` for them and they receive neither the Fleet card `Test` button nor the modal `Live test` button.
3. **Confirmation before any live POST (`public/app.js:10443`):**
   - `openVerify(id, { live = false } = {})` runs `confirm(...)` with the exact required string (`Send one short prompt ("Reply with exactly: OK") to ${id} with its current model? This uses a little of its quota.`) before incrementing `VERIFY_GEN`, mutating `VERIFY_AGENT`, showing `verifyLoading(live)`, or calling `fetch`. Cancelling returns immediately and leaves the modal and backend untouched.
4. **Live POST body, loading state, `VERIFY_GEN` guard, and `load(true)` (`public/app.js:10433-10466`):**
   - `openVerify` is refactored rather than duplicated (`{ live = false } = {}`).
   - Request uses `POST /api/agents/${encodeURIComponent(id)}/verify`, `content-type: application/json`, and body `'{"live":true}'` when `live` is true (or `'{}'` when false).
   - `verifyLoading(live)` shows `"Sending one prompt... (up to 2 minutes)"` for live runs and preserves `"Running static checks…"` / `"no prompt is sent"` for static runs.
   - `if (gen !== VERIFY_GEN) return;` is preserved on both the `try` (before error throw / `verifyModal(d)`) and `catch` paths.
   - `load(true)` is called only when `live` is true and `d.checks` contains `{ id: 'live', status: 'pass' }`.
   - Clicking `Re-run checks` (`data-verify-retry`) calls `openVerify(...)` without `{ live: true }`, keeping static re-runs unchanged.
5. **Output snippet escaping and modal footer (`public/app.js:10392-10396, 10430`):**
   - `verifyCheckRow(c)` renders `<pre class="verify-cmd">${esc(c.output)}</pre>` directly under `<span>${esc(c.detail)}</span>` when `c.output != null && String(c.output) !== ''`, escaping HTML via `esc()`.
   - `verifyModal(d)` footer displays `"one prompt was sent; the result is recorded for dispatch"` when `isLiveVerifyResult(d)` is true and `"read-only verification; no files were written"` for static checks.
   - Modal `Live test` button uses `hasRunTemplate(d.agent)` (looking up `d.agent` in `S.scan.agents`) and escapes `d.agent` with `esc(...)`.
6. **Karpathy guidelines check:**
   - Think before coding / Simplicity first: small, single-purpose helpers (`canLiveTest`, `hasRunTemplate`, `isLiveVerifyResult`) and parameterized `openVerify` / `verifyLoading` instead of duplicated modal/fetch code.
   - Surgical changes: strictly limited to `public/app.js` and `test/fleet-live-test.test.mjs`; zero unrelated edits.
   - Goal-driven execution: all acceptance criteria mapped to assertions in `test/fleet-live-test.test.mjs`.

## Findings

### N1 (note) — Body timestamp line still mentions static checks on a live result
- **File:** `public/app.js:10428`
- **Detail:** Inside `verifyModal(d)`, the `.src` line above `.docs-foot` still reads `Checked ${esc(new Date(d.checkedAt).toLocaleString())}. Static checks do not send a prompt; run a tiny live task before calling a model verified.` even when `isLiveVerifyResult(d)` is true (while the footer on line `10430` switches to `one prompt was sent; the result is recorded for dispatch`). This matches the brief, which only asked to update the modal footer text, so leaving line `10428` unchanged is consistent with surgical changes.
- **Scenario:** Operator clicks `Test` / `Live test`, confirms, and receives a live result: the footer says `"one prompt was sent; the result is recorded for dispatch"`, while the timestamp line immediately above it still says `"Static checks do not send a prompt..."`.

### N2 (note) — Minor pre-existing surface edges outside task scope (`src/scan.mjs`, `public/style.css`)
- **File:** `public/app.js:757`
- **Detail:** Two minor edges live in out-of-scope files left untouched per the brief: (1) `.card-actions` (`public/style.css:910`) has `display:flex;justify-content:flex-end` with no `gap`, so `Verify` and `Test` sit flush when both render; (2) `src/scan.mjs:549,563` exposes `runTemplate` from `agent.headless?.run || HEADLESS[agent.id]?.run` without clearing it if a custom-registered agent later gets a built-in dispatcher branch (unlike `src/strategy.mjs:312`, which checks `!branches.has(a.id)`). Neither affects built-in agents or violates the brief.
- **Scenario:** On a card with a non-empty `runTemplate`, `Verify` and `Test` render side-by-side in `.card-actions` without flex gap; if a custom agent had `headless.run` and a dispatcher branch were later added for it, `scan.mjs` would still emit `runTemplate` so `canLiveTest(a)` would return `true`.

## Checks performed

- `git log --stat ae42d1b..2d12b87` and `git diff ae42d1b 2d12b87` — verified only `public/app.js` (+27/-9) and `test/fleet-live-test.test.mjs` (+279/-0) changed.
- `node --check public/app.js` — exited 0.
- `node --test test/fleet-live-test.test.mjs` — 14/14 passed (`0` failed, `0` skipped).
- `npm test` — 1512/1512 passed (`0` failed, `0` skipped).

## Areas not verified

- Live browser rendering / layout of `.card-actions` and `.docs-foot` in a running dashboard instance (no server started; did not click Live test against a real agent, per task constraint).
- End-to-end HTTP call to `POST /api/agents/<id>/verify` with a real agent CLI (verified only that the request URL, headers, and `{"live":true}` body match `src/server.mjs:1211-1240` and that `test/fleet-live-test.test.mjs` stubs `fetch` / `confirm` / DOM).

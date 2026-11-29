# Task: Fleet live Test button (T32 UI) - run the live headless test from the dashboard

Type: ui

## Goal
T32 (merged) lets an agent without a dispatcher branch run through the generic template (`A2M_RUN_<ID>`), and it
counts as dispatchable only after a passing live test. The API exists:
`POST /api/agents/<id>/verify` with body `{ "live": true }` → the same JSON as Verify, plus a check with
`id: 'live'` (`status` pass/fail, `detail`, optional `output`), and the result is recorded server-side
(`recordHeadlessTest`). Without `live` the call is unchanged (static checks, no prompt). Today the operator can only
trigger it with curl. Add it to the dashboard.

1. **Verify modal** (`public/app.js`, `verifyModal()` ~line 10396 and `openVerify()` ~line 10426): next to
   "Re-run checks" add a **"Live test"** button (`data-verify-live="<id>"`) - only when the agent has a run template
   (the scanned agent's `runTemplate` is a non-empty array; it is in the same scan data the Fleet card at ~line 757
   renders from). Clicking it:
   - asks once with `confirm()`: "Send one short prompt (\"Reply with exactly: OK\") to <id> with its current model?
     This uses a little of its quota." - cancel does nothing;
   - shows a loading state like `verifyLoading()` but saying "Sending one prompt... (up to 2 minutes)";
   - POSTs `{ "live": true }` with `content-type: application/json` (same fetch pattern as `openVerify`), keeps the
     `VERIFY_GEN` stale-response guard, then renders the result with `verifyModal(d)`;
   - after a pass, refreshes the fleet data (`load(true)` ~line 547) so the card shows the new dispatchable state.
   Refactor `openVerify(id)` into `openVerify(id, { live = false } = {})` rather than duplicating it.
2. **Fleet card** (~line 757 `card-actions`): agents with a run template get a second small button **"Test"**
   (`data-verify-live`, `title="Run the live headless test (sends one short prompt)"`) next to Verify, which opens
   the modal and runs the same flow. Agents with a built-in dispatcher branch (no run template) get no Test button.
3. The live check row must show the `output` snippet (escaped) under its detail when present, so a failure is
   readable (e.g. "Azure resource name or endpoint is missing").
4. Static text in the modal footer still says "no files were written" for static checks; for a live run say
   "one prompt was sent; the result is recorded for dispatch".

Files:
- public/app.js
- test/fleet-live-test.test.mjs (new file)

## Scope
- Out of scope - do NOT touch: src/ (the API is done), public/index.html, public/style.css (reuse existing classes:
  `btn ghost mini`, `spinner`, `verify-check`), other tabs.

## Acceptance criteria
- [ ] test/fleet-live-test.test.mjs (pattern: test/verify.test.mjs or test/notices-view.test.mjs - read public/app.js
      as text and/or extract pure helpers): the Fleet card renders a Test button only when `runTemplate` is a
      non-empty array; the live request body is exactly `{"live":true}`; the live footer text; the output snippet is
      escaped (`<script>` in output does not appear raw); `openVerify` keeps the stale-response guard.
- [ ] Report: if possible start a dashboard on a spare port (`A2M_FLEET_AUDIT=off`, never 7317/7417) and describe
      the button; do NOT click Live test against a real agent in the report run (it sends a real prompt) - say so.
- [ ] `node --check public/app.js`; `npm test` green.

## How to verify
```bash
node --check public/app.js
node --test test/fleet-live-test.test.mjs
npm test
```

## Constraints
No new dependencies. Every string into innerHTML goes through `esc`. Follow
`.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default. Reviewers: agy + dsh.

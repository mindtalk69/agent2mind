# Fix: T20c Settings card — stale override form and double submit

Branch base: `agent/agy/t20c-role-apply-settings-card-r2` (your own commit). Independent review
(kilocode, `tasks/reviews/review-t20c-role-apply-settings-card-kilocode.verdict.json`) rejected it
with two blocking findings. Scope, escaping, the four-check list and the other tests were verified
and must not change.

Files: public/roles.js, test/roles-ui.test.mjs, tasks/reports/t20c.md

## Blocking
- **B1 (`applyRole`, ~1631-1700):** the request is built from `cfg(id)` at send time, but when the
  response arrives the override form is shown for whatever provider/model the card holds *now*. If
  the operator changed provider or model while the request was in flight, a stale blocked response
  restores the override form for a different configuration. Capture `{provider, model}` (and a
  per-role request counter) before the `fetch`. On every outcome (ok, blocked, error) re-read the
  card; if the config differs from the captured one or a newer request for this role started, do NOT
  call `setApplyOverrideForm(id, true)` and do not paint that response's checks over the newer state.
- **B2 (submit handler ~1984-1995):** nothing stops a second submit of the override form while the
  first is in flight (Enter key, double click, or a slow response). Add a per-role in-flight guard
  checked at the top of `applyRole` (return early if one is running for that role) and release it in
  `finally`. A duplicate submit must send exactly one request.

## Should fix
- **S1 (~1894):** free-text model edits leave the old override form visible until the input emits
  `change`. Hide the form on the `input` event for `[data-f="model"]` too, the same way the `change`
  path does.

## Tests (test/roles-ui.test.mjs)
Each must FAIL on the current branch head and pass after the fix; say so in the report:
1. Blocked response arrives after the model was changed: form stays hidden.
2. Blocked response arrives after a newer apply started for the same role: older response ignored.
3. Two submits of the override form before the first resolves: `fetch` called once.
4. Typing in the model input (input event only) hides an open override form.

## How to verify
```
node --check public/roles.js && node --test test/roles-ui.test.mjs test/settings-assembly-ui.test.mjs && bash -lc 'npm test'
```
Report the new test count and which tests fail on the old head. No change to `src/`, no new
dependency, no change to the request payload, escaping, or the four-check rendering.

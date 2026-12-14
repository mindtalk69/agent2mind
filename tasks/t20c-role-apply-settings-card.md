# Task: Settings shows why Apply was blocked and lets the operator apply under a recorded override (PRD T20, UI part)

Type: ui · Impact: moderate (UI only; the server enforces every check) · PRD: docs/prd/2026-11-27-autonomous-loop.md T20
Depends on: T20b merged (`/api/roles/apply` runs the four-check gate; `/api/roles/test` stamps `at`). Independent review required before merge.

## Server contract (already merged, do not change `src/`)
- `POST /api/roles/test` -> the test result plus `at`. The server remembers it per role for 10 minutes; Apply uses that, **never** a test sent by the page.
- `POST /api/roles/apply` body `{ roleId, provider, model, override?: { reason } }`.
  - blocked: HTTP 400 `{ ok:false, blocked:true, error, errors:[...], checks:{ assignment, minClass, liveTest, jev } }` (each check a boolean).
  - allowed: `{ ok:true, roleId, provider, model, before, checks, override?, warnings? }`; `override = { by:'operator', reason, at }` when one was used; `warnings:['override not recorded']` if the audit write failed.
- An override covers **only** the JEV check. It is accepted by the server only when `checks.assignment`, `checks.minClass` and `checks.liveTest` already pass.

## Change (`public/roles.js`, `public/style.css` only)
1. **Blocked Apply explains itself.** In `applyRole` (line ~1561), when the response is `blocked` with `checks`, show one line per check in the role's status area: passed (check) or failed (cross) with its meaning:
   assignment (runtime fit, provider and model valid), minimum class (orchestrator needs a top-tier Claude model), live test (a successful Test of this exact role, provider and model in the last 10 minutes), JEV confirmation.
   Keep the existing one-line `error` text for non-gate failures (no `checks`). All text through `esc()`.
2. **Override path.** When the **only** failed check is `jev`, also show an inline form in that role's panel: a labelled text input "Reason for applying without JEV confirmation" (required, `maxlength` 500) and a button "Apply with override". Submitting sends the same request plus `override: { reason }`. Success status: `Applied under override` and the reason, plus `(was <before>)`; if `warnings` is present show it as a visible note. If any of the other three checks fail, **no override form is shown** (it would be refused).
3. **Caveat card.** In the roles gate area (near `renderGate`, line ~1312) add a short card, always visible: "Apply runs four checks: runtime fit, minimum class, a live Test in the last 10 minutes, and JEV confirmation. JEV unavailable or escalating can be overridden with a reason, which is recorded. Other role changes (Save, Restore, strategy assignment, project owners) are not checked yet." (T20d tracks that last sentence; keep it.)
4. **Accessibility and safety.** Form label tied to its input, status area `aria-live="polite"`, visible focus, the button disabled while the request runs, no inline event handlers, no unescaped HTML, nothing stored in `localStorage`, the reason is not logged to the console. Reuse existing classes (`role-status`, `st-bad`, `st-ok`) and add only what you need in `public/style.css`, in the dark and light variants the file already has.
5. After a blocked Apply, `testState[id]` stays `bad` as today so the table view clears its spinner; after success it clears as today.

Files: public/roles.js, public/style.css, test/roles-ui.test.mjs

## Tests (`test/roles-ui.test.mjs`, same stub-DOM `vm` style; extend the fixture `api` stub)
- blocked with all four checks failing: four failed lines, no override form.
- blocked with only `jev` failed: three passed, one failed, form shown; submitting with an empty reason does nothing; with a reason the second request carries `override: { reason }` and the success text says "under override" with the reason.
- blocked with `liveTest` failed and `jev` failed: no form.
- `warnings` response is rendered.
- a blocked response without `checks` keeps the old one-line text.
- text from the server containing `<img onerror>` is escaped.
- the caveat card is present once.
No network, no real server.

## How to verify
```
node --check public/roles.js
node --test test/roles-ui.test.mjs test/settings-assembly-ui.test.mjs
bash -lc 'npm test'
```
Report: `tasks/reports/t20c.md` with what you added and anything you could not exercise (no browser here: say so).

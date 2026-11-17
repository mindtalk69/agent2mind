# Review — capability evidence in the Details drawer (060cf41)

- Change under review: `git diff 259d346 060cf41` on `agent/agy/capability-drawer` (`public/capability-view.js`, `public/app.js`, `public/index.html`, `public/style.css`).
- Spec: `tasks/agent-agy-capability-drawer.md`; it is absent from this worktree, so it was read from the main checkout at `/home/orca/projects/agent2mind/tasks/agent-agy-capability-drawer.md`.
- Acceptance test: `test/capability-view.test.mjs`. Data producer (read only): `src/capability-registry.mjs`.
- Verdict: **no high-severity findings**. Two medium findings (fetch throttling and stale card markers) should be fixed before merge; the rest are non-blocking.
- Scoped diff check: `git diff --name-only 259d346 060cf41` lists exactly the four files above; no out-of-scope source changes.

## Unescaped data reaching innerHTML (XSS), including attributes

none.

All catalog strings go through the passed `esc` (or the module's `defaultEsc` fallback): `configuredModel`, `observedModel`, `modelMatch`, `availability`, `evidenceFreshness`, `testedOutcomes`, `missingTools`, `limitations`, `userNote`, and `version`, including values placed in `title` and `data-*` attributes (`public/capability-view.js:59-100`). `markerFor` escapes its only dynamic attribute (`public/capability-view.js:39`). The two application insertion points interpolate library-generated markup, not raw data (`public/app.js:1897-1899`, `2768-2773`). An adversarial probe with `<img onerror>`/`<script>` in every description field produced no raw tags.

## Anything that implies "verified" or merges availability/evidence/tested into one signal

none.

No rendered "verified" wording; the only occurrence is the source comment (`public/capability-view.js:13`). The drawer renders availability, evidence freshness, and tested outcomes as separate rows (`public/capability-view.js:94-105`). Availability itself is the producer's already-merged `ready && dispatchable && enabled` value, but it is the contract's availability field, not a UI verdict that combines it with evidence or tested outcomes.

## Project isolation: a profile from another project shown for the selected project

none.

`workerFor` requires an exact `w.project === projectName` match and a non-empty project (`public/capability-view.js:27-32`); the app passes the selected `archProject()` object (or `null` in the Fleet overview) at both call sites (`public/app.js:1892-1895`, `2763-2766`). There is no fallback to the first worker. The acceptance test covers two projects with the same worker id (`test/capability-view.test.mjs:26-32`).

## Fetch behaviour

- **medium** `public/app.js:255,281` — the 60 s guard is skipped whenever `refresh` is true, and `load(true)` is called from 25 sites in the app, not only the Refresh control; the profiles endpoint can therefore be requested repeatedly within 60 s (and overlapping requests are not deduplicated). Fix: enforce the window for every call (e.g. return the cached body when `now - CAP_LAST_FETCH < 60000` even for a forced refresh), keep any deliberate bypass for the actual Refresh control only, and share one in-flight promise.
- **medium** `public/app.js:271-277` — after a successful background refetch only `renderArchInspector()` runs; the worker cards are not re-rendered, so `archAgentCard` drift markers (`public/app.js:1892-1899`) keep the snapshot from the last full `render()` and can disagree with the drawer indefinitely (or never appear if the first fetch failed and a later poll succeeded). Fix: when `snapshot.version` changes, re-render the map/cards as well (e.g. `renderArchitecture()`), not just the inspector.
- **low** `public/app.js:281` — on an explicit Refresh the profiles are fetched before `/api/state?refresh=1`, and the server starts the registry refresh inside that later request in the background (`src/server.mjs:424-427`), so the fetched profiles are necessarily the pre-refresh snapshot. Fix: await the registry refresh (`POST /api/capabilities/profiles/refresh`) or re-fetch profiles once the state refresh reports a new registry version.
- **low** `public/app.js:271-277` — the interval re-renders the inspector every 60 s even when the snapshot version is unchanged, replacing the drawer DOM and losing scroll position and focus (the setter only restores `data-sec` open state, `public/app.js:3172-3177`). Fix: compare `snapshot.version` before/after the fetch and only re-render when it changed (and optionally only when the drawer is open).
- **low** `public/app.js:279-285` — `load()` awaits `fetchCapabilities()` before `/api/state` and `render()`, with no timeout or abort; a slow or hung profiles request delays or blocks the whole map, so a failed fetch can still break the initial render. Fix: fetch state/render first and load capabilities in parallel, or wrap the request in `AbortSignal.timeout(...)` so it cannot gate `render()`.
- **low** `public/app.js:271-277` — a persistent failure is retried every 60 s forever with no backoff or stop, and each open dashboard tab adds one request per minute. Fix: track consecutive failures and apply a capped backoff (or stop after N), resetting on a manual refresh or tab visibility.
- **none** for a failed fetch breaking the map in the normal rejection/non-OK case: `fetchCapabilities` catches and keeps `CAP_PROFILES`, and `load()` wraps it in `try/catch`, so a failed request does not stop `/api/state` from rendering (the hang case above is the exception).

## Hard-coded colours that break the light theme presets

none.

All new rules use existing custom properties (`--status-waiting-*`, `--surface-soft`, `--line-soft`, `--faint`, `--dim`, `--mono`); no literal hex, `rgb()`, or named colours were added (`public/style.css:1294-1299`, `1425-1436`). The light override only adjusts size/padding (`public/style.css:1893`), and the status tokens are defined in the light base and inherited by the presets.

## Spec items not implemented

No item is missing outright. Two acceptance behaviours are only partially met: the "at most once per 60 s" fetch (first Fetch finding) and the card marker reflecting a refreshed snapshot (second Fetch finding). Everything else in the spec is present: the pure module/API, `<script>` before `app.js`, the "not observed" text, the `data-capability="none"` empty state with the project prompt, the 4-limit bound, the version badge, the drift-only marker, and the variable-based compact styles.

## Other findings

- **low** `public/capability-view.js:100` — the matching-model class checks `modelMatch === 'matches'`, but the producer emits `'same'` (`src/capability-registry.mjs:139`), so a genuinely matching model never gets the `ok` class; the text is still correct. Fix: check `'same'` (or `['same', 'matches'].includes(modelMatch)`).
- **low** `public/capability-view.js:46-53` — when a project is selected but `capSnap` is null (no stored snapshot yet, or the registry is off with nothing stored), the empty state says "No capability evidence profile for this worker in this project", which is not true; there is no snapshot at all. Fix: pass an unavailable flag from `public/app.js:2768-2772` (the response already carries `enabled`/`status`) and show "Capability registry has no snapshot yet" distinct from "no profile for this worker".

## Checks performed / not verified

- `node --test test/capability-view.test.mjs` — 7/7 pass, 0 fail.
- `node --test` — full suite 662/662 pass, 0 fail (output kept at `/tmp/a2m-node-test.log`).
- `node --check public/capability-view.js public/app.js` — pass.
- `git diff 259d346 060cf41 --check` — clean.
- Not verified: real browser rendering/visual behaviour across dark/light and the five presets; live `/api/capabilities/profiles` timing and refresh sequencing against a running registry; the 60 s throttle, last-good-body, and card-refresh paths — none of these are exercised by the acceptance test, which only checks the URL string and the presence of the module calls (`test/capability-view.test.mjs:73-80`).

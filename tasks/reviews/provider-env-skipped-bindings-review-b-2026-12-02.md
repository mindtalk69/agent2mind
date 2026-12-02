# Independent review b — DSH1c: Apply reports a skipped provider binding (opencode)

- task: provider-env-skipped-bindings
- base: 69ed6ac, head: f8d752b (`agent/opencode/provider-env-skipped-bindings`)
- brief: `tasks/provider-env-skipped-bindings.md`
- reviewer: independent; no other review report for this revision was read
- verdict: **accept** (no blocking findings)

## Scope inspected

- `git diff 69ed6ac f8d752b` (3 files: `src/provider-registry.mjs`,
  `src/strategy.mjs`, `test/provider-apply.test.mjs`)
- Surrounding code at f8d752b: `providerById`, `providerModelFor`, `keyRef`,
  `providerEnv` + all adapter throw sites (`src/provider-adapters.mjs`),
  `kindMeta` (`src/provider-kinds.mjs`), `envFileContent`, `buildPlan`,
  `redactPlan`/`redactSecrets`, `applyPlan` (`src/strategy.mjs`)
- Every `buildPlan` consumer: CLI `plan`/`apply` (`src/cli.mjs:94,105`),
  server routes (`src/server.mjs:247,737,754,873,985,1020,1423`),
  dashboard preview `renderPlan` (`public/app.js:9905`), `src/plan.mjs`
  (unrelated workplan store — different "plan" object, no `buildPlan` use)

## Lead question 1 — can `skipped[].error` or `warnings` leak a secret?

No leak found. Evidence, traced through every throw site inside the
per-binding `try` in `providerEnvExportInfo`
(`src/provider-registry.mjs:545-589` at f8d752b):

- `providerById` never throws (returns `null`; unknown ids `continue` silently).
  `providerModelFor` is pure lookup, no throw. `keyRef`/`providerKeyFile` only
  `path.join` a path — no read, no throw with contents.
- `providerEnv` receives `args = { keyFile: keyMarker, model, agentId }` — the
  per-call random marker, never the real vault path and never `keyValue`
  (that parameter is never passed here). Adapters only embed
  `$(cat "<marker>" 2>/dev/null)` references; they never read key material, so
  a live key cannot reach an error message through this path. Verified by grep:
  no `readFileSync`/`process.env` secret reads in the `providerEnv` path.
- Adapter/registry throw messages echo only operator config: kind id
  (`unknown provider kind "X"`, `src/provider-kinds.mjs:336`), endpoint/model
  strings from `providers.json`. Those strings are already visible in the
  dashboard providers API and (when rendered) in the plan, so a warning echoes
  nothing beyond what the plan already shows. The real vault path never enters
  any throwing call, and the plan already prints those paths in env.sh exports.
- `skipError` (`src/provider-registry.mjs:485`) coerces with
  `err && err.message ? String(err.message) : String(err)`, so thrown strings,
  `null`/`undefined`, and non-string `message` values are all covered, and
  redaction runs on the coerced string before the first-line split and the
  200-char cap — a truncated message can never cut a redacted marker in half
  and leave part of it. `keyMarker` is scoped per binding id iteration and is
  `''` when the throw happened before the marker was assigned (nothing secret
  handed out yet), which is the correct scope.

## Lead question 2 — one render; is `envFileContent` unchanged, is the outer fallback safe?

Yes to both.

- `envFileContent(s, { providerInfo } = {})`
  (`src/strategy.mjs:300,334`): every other caller (tests, and any future
  `envFileContent(s)` call) takes the default and executes the exact old path
  `providerInfo || providerEnvExportInfo(s)`. No other `src/` caller exists
  (`git grep` at f8d752b: only `src/strategy.mjs:647`). Output for a passed-in
  `providerInfo` is byte-identical to a fresh render from the same inputs: the
  per-call `randomUUID` markers never reach the output (`envLine` maps marker
  back to `keyFile`), and `TS()` is still evaluated once inside
  `envFileContent`. `info.skipped` is ignored there, as specced.
- Outer fallback (`src/strategy.mjs:645-647`): a total
  `providerEnvExportInfo` failure (only possible for a malformed `strategy`
  shape, since per-binding throws are caught inside) sets `providerInfo = null`
  and `envFileContent` re-renders and swallows internally — byte-for-byte the
  old behavior, at the cost of one redundant render on a path that was already
  total failure. Per-binding skips are still reported in that path only if the
  re-render succeeds; if both fail, warnings are empty and env.sh falls back
  exactly as before. Safe.

## Lead question 3 — does any plan consumer break or mis-render on `warnings`?

No breakage. `warnings` follows the exact precedent of the pre-existing
optional `pending` key (same conditional-spread idiom, `src/strategy.mjs:788-789`
at f8d752b):

- `applyPlan` reads only `plan.changes`/`plan.pending`; the extra key is
  ignored, including via the `{ ...plan, changes, pending: [] }` respread at
  `src/server.mjs:875`.
- CLI `plan` prints only `changes`; CLI `apply` prints the apply result, not
  the plan. Dashboard `renderPlan` (`public/app.js:9905`) reads only
  `changes`/`syncs`/`privileged`. No code iterates plan keys or compares plan
  objects (`withoutEnvStamp` compares env content; `src/plan.mjs:1332` logs a
  different workplan object).
- Consequence (note N2 below, not blocking): the warning is currently only
  present in the plan JSON (`/api/plan` spreads `{...plan}`; `redactPlan`
  preserves it via `...plan`; `/api/apply` returns `plan: redactPlan(plan)`).
  Neither the dashboard preview nor the CLI surfaces it, so an operator who
  never inspects raw plan JSON still won't see the skip. The brief only
  requires the key on the plan object ("No other change"), so this is spec
  conformance with a visibility follow-up, not a rejection.

## Lead question 4 — do the new tests fail on 69ed6ac for the right reason?

Yes. Copied the f8d752b `test/provider-apply.test.mjs` onto a clean 69ed6ac
checkout and ran it: exactly the 3 new tests fail, all 17 pre-existing tests
pass — no harness skew:

- tests 16–17 fail with `TypeError: Cannot read properties of undefined
  (reading 'length')` on `info.skipped` (field does not exist on base);
- test 18 fails with `AssertionError: one warning for the skipped binding`
  (`plan.warnings` undefined on base).

## Checks performed (all observed, f8d752b in a scratch checkout)

- `node --test test/provider-apply.test.mjs test/provider-adapters.test.mjs
  test/provider-registry.test.mjs` → **62/62 pass** (matches lead run).
- `npm test` → **1626/1626 pass, 0 fail**.
- `node --check` on `src/provider-registry.mjs`, `src/strategy.mjs`,
  `test/provider-apply.test.mjs` → OK.
- Base replay described above → 3 fail / 17 pass for the right reasons.
- Read every throw site reachable from the per-binding `try` and every
  `buildPlan` consumer listed under "Scope inspected".

## Findings

### N1 (note) — `redactPlan` does not cover `warnings` (defense in depth only)
- file: `src/strategy.mjs:610`
- Scenario: `/api/plan` and `/api/apply` send `warnings` to the browser via the
  `...plan` spread without passing through `redactSecrets`. Today this is safe
  (Q1: source redaction is complete and adapters never see live keys), but a
  future warning source that echoes operator config verbatim would bypass the
  browser-facing redaction layer. Suggested follow-up: map `warnings` through
  `redactSecrets` in `redactPlan`. Non-blocking: no live leak demonstrated.

### N2 (note) — warnings are in the plan JSON but rendered nowhere
- files: `public/app.js:9905`, `src/cli.mjs:94`
- Scenario: bind a throwing provider (e.g. unknown kind) alongside a valid
  binding, Preview/Apply from the dashboard or run `node src/cli.mjs plan`:
  the plan JSON carries `warnings`, but `renderPlan` and the CLI print only
  changes, so the operator sees no skip notice unless they inspect raw JSON.
  Suggested follow-up: render `plan.warnings` in the preview (and print in
  CLI `plan`). Non-blocking: the brief requires only the plan key and
  explicitly "No other change".

## Unverified

- `gate-push` accept claimed by the lead was not re-run here: staging it needs
  brief/state writes outside the two report files and the scoring step needs
  network, both excluded by this task's constraints.
- No live server round-trip (`/api/plan` against a throwing strategy) was run —
  no servers on 7317/7417 per constraints; the route path was verified by
  reading only (`redactPlan` spread preserves the key).
- No other review report for this revision was read, per instructions.

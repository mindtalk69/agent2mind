# Independent review — provider-env-skipped-bindings (2026-12-02)

- task: provider-env-skipped-bindings
- base: 69ed6acc941a31e59c2e84aa3642cbd12c57f2d1
- head: f8d752b8fed4d38adc59f261a6c59b05e9d95ad7
- reviewer: codebuddy/hy3
- scope: read-only review of `git diff 69ed6acc941a31e59c2e84aa3642cbd12c57f2d1 f8d752b8fed4d38adc59f261a6c59b05e9d95ad7`; only this report and its `.verdict.json` were written
- verdict: **accept** — no blocking findings; two non-blocking findings (one should-fix, one note)

## Diff under review

Three files, +152/−13:

- `src/provider-registry.mjs:471-492`: adds `PROBE_ENDPOINT` as a named constant (the literal previously inline at the probe call) and a `skipError(err, { keyMarker })` helper: `String(err.message || err)`, replace the per-call key marker and probe URL with `[redacted]`, keep the first line, trim, cap at 200 characters. The comment states the report must never carry a key, marker, key-file contents or probe URL.
- `src/provider-registry.mjs:530-594`: `providerEnvExportInfo` now declares `const skipped = []`, hoists `keyMarker` out of the `try`, replaces the empty `catch {}` with `skipped.push({ agent: entry.id, provider: id, error: skipError(err, { keyMarker }) })`, and returns `skipped` alongside the unchanged `lines`/`owned`/`defaultOnly`. The per-binding local commit (lines/owned/default committed only after configured render **and** probe succeed) is untouched.
- `src/strategy.mjs:300,334`: `envFileContent(s, { providerInfo } = {})` accepts a precomputed info object; `providerInfo || providerEnvExportInfo(s)` keeps every pre-existing caller's behavior.
- `src/strategy.mjs:640-656,788`: `buildPlan` renders provider info once up front (inside `try`, `null` on total failure), passes that same object to `envFileContent`, maps `skipped` to `provider binding <agent> -> <provider> skipped: <error>; its env.sh exports were not written`, and adds `warnings` to the returned plan only when non-empty.
- `test/provider-apply.test.mjs:409-500`: three new tests — a throwing binding reported in `skipped` while a valid dsh binding still renders, first-line/200-char/marker+URL redaction via a throwing `probeEnv`, and `buildPlan` warning presence/absence plus redaction of a probe URL echoed as a provider kind.

## Acceptance criteria mapping

| Criterion | Result |
|---|---|
| `skipped` has one entry with agent and provider ids for a throwing binding; dsh lines still render | pass — new test `providerEnvExportInfo reports a skipped binding and still renders the others` asserts `skipped.length === 1`, `agent === 'goose'`, `provider === 'broken-main'`, no `BROKEN_` exports, and `DEEPSEEK_API_KEY` line + ownership |
| `buildPlan` warns for that strategy, no `warnings` key for a clean strategy | pass — new test `buildPlan warns about skipped provider bindings and stays silent otherwise` asserts exactly one warning matching the required template and `clean.warnings === undefined` |
| Key marker / probe URL redacted in `skipped` and `warnings` | pass — the `probeEnv` test asserts both `[redacted]` occurrences, absence of `a2m-key-`/`a2m-owned-names-probe`, first-line-only and length 200; the `buildPlan` test echoes the probe URL through `kindMeta` and asserts it is absent from the warning |
| Existing provider/apply tests pass; `node --check`; `npm test` green | pass — 62/62 targeted tests, all three `node --check` calls clean, full suite 1626/1626 |

The three new tests all fail against the reviewed base with the head test file copied in (59 pass / 3 fail — exactly the three new tests), so they genuinely exercise the new behavior rather than passing vacuously. The single-render requirement is met: `buildPlan` computes `providerInfo` once and hands it to `envFileContent`; the `providerEnvExports({ agents: [a] })` loop at `src/strategy.mjs:718` is a separate, pre-existing dotfile render that already skipped throwing bindings before this diff.

## Checks performed

- `git diff 69ed6acc941a31e59c2e84aa3642cbd12c57f2d1 f8d752b8fed4d38adc59f261a6c59b05e9d95ad7` read in full plus `--stat`; surrounding code read in `src/provider-registry.mjs` (export helpers, `envLine`), `src/strategy.mjs` (`envFileContent`, `buildPlan`, `applyPlan`, `redactSecrets`/`redactPlan`), `src/provider-adapters.mjs` (`providerEnv`), `src/provider-kinds.mjs` (`kindMeta`, `canonicalEndpoint`), `src/server.mjs` (`/api/state`, `/api/plan`, `/api/apply`), `public/app.js` (`renderPlan`, preview/apply handlers), `src/cli.mjs` (plan command), `tasks/provider-env-skipped-bindings.md`, `docs/review-verdict.md`, and the karpathy-guidelines skill.
- `node --check src/provider-registry.mjs && node --check src/strategy.mjs && node --check test/provider-apply.test.mjs` → all pass.
- `node --test test/provider-apply.test.mjs test/provider-adapters.test.mjs test/provider-registry.test.mjs` → 62 tests, 62 pass, 0 fail.
- Base reproduction: `git archive` of the reviewed base into `/tmp`, head test files copied in, same targeted command → 59 pass / 3 fail; the three failures are exactly the new tests. Scratch directory removed.
- `npm test` → 1626 tests, 1626 pass, 0 fail (47 s).
- Read-only probe of the redaction layer: `redactPlan({ changes: [], warnings: ['... sk-abcdefgh1234 ... DEEPSEEK_API_KEY=abcdefghijklmnop'] })` returned the warning unchanged, whereas `redactSecrets()` on the same string masked both tokens. This is the evidence for S1.
- `package.json` has no `lint` script, so no linter was available. `git status --short` is empty after all checks (no repo files touched by the review).

Karpathy-guidelines check: the stated verification commands were run rather than reasoned about; the "fails on main" claim was made falsifiable with a base-scratch reproduction; findings are kept to what the diff introduces, with out-of-scope UI work recorded as a note rather than a blocking demand.

## Findings

### S1 — `redactPlan` leaves the new `warnings` field unredacted (should-fix)

`redactPlan` (`src/strategy.mjs:610`) spreads the plan and rewrites only `changes[].before`/`after`. The newly added `warnings` (`src/strategy.mjs:788`) is the first plan field that carries arbitrary text thrown by a provider adapter/probe, and it goes to the browser unchanged through `/api/state` (`src/server.mjs:250`), `/api/plan` (`src/server.mjs:737`) and `/api/apply` (`src/server.mjs:760`), all of which call `redactPlan`. `skipError` strips exactly two strings (the per-call marker and `PROBE_ENDPOINT`); it does not run the existing `redactSecrets` rules for `sk-…` tokens or `*_KEY=…` assignments, despite the comment at `src/provider-registry.mjs:481` promising that no key reaches the report. A thrown message that includes a key-like token in another form therefore bypasses the project's "never echo a live secret" defense (`src/strategy.mjs:598`). The probe above confirms the gap. Smallest fix within the touched file: map `plan.warnings` through `redactSecrets` in `redactPlan` (or apply `redactSecrets` to `skipError`'s output). Not blocking: the spec's explicit marker/URL cases are handled and production adapters currently throw only static messages.

### N1 — Plan warnings have no renderer in the dashboard or CLI (note)

`renderPlan` (`public/app.js:9905`) renders only `plan.changes` and `plan.syncs`; when both are empty it reports "Nothing to change" even if `plan.warnings` is non-empty. The Apply button's toast (`public/app.js:10828`) reports `out.written.length` and ignores `plan.warnings`, and `agent2mind plan` (`src/cli.mjs:94`) prints only changes. The warnings are present in the API JSON but no user-facing Preview/Apply surface shows them, so a skipped binding is still invisible to an operator using the normal UI — the user-visible goal behind DSH1c. Rendering them requires `public/app.js` (and optionally `src/cli.mjs`), which the task's "No other change"/file list explicitly excludes, so this is recorded as an integration note rather than a defect of the reviewed diff.

## Unverified areas

- No browser run of Preview/Apply: N1 is based on static reading of `public/app.js`, `src/cli.mjs` and the server response shapes, not an observed UI session.
- No live provider or real adapter throw was exercised; all skipped-binding cases use injected `probeEnv` throws or an invalid `kind` in a temp providers file.
- `redactPlan` with multiple warnings, warnings containing non-`Error` thrown values, and warnings whose error text includes a case-variant or URL-normalized probe endpoint were not probed.
- The dotfile render path (`src/strategy.mjs:718`) was reviewed but not instrumented to confirm it never writes an export for a binding the env.sh render skipped; the full suite passed with the new tests present.
- No linter execution (`package.json` defines no lint script).

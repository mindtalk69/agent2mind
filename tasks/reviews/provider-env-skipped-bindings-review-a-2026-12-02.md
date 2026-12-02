# Independent review A — DSH1c provider skipped-binding warnings

- **Verdict: REJECT**
- **Base:** `69ed6ac`
- **Head:** `f8d752b`
- **Brief:** `tasks/provider-env-skipped-bindings.md`
- **Reviewer:** `kimi/kimi-code/k3.1-pro`

The implementation adds the requested `skipped` entries, derives warnings and env.sh from one render, and passes all existing and added tests. It does not satisfy the brief's absolute secret-safety requirement: provider-controlled error text can put a key into both `skipped[].error` and the browser-facing plan warnings. That is blocking despite the green suite.

## Findings

### B1 (blocking) — Key text survives `skipped[].error` and `redactPlan(...).warnings`

**Locations:** `src/provider-registry.mjs:485-491`, `src/provider-kinds.mjs:333-337`, `src/strategy.mjs:610-619`, `src/strategy.mjs:655-656`

`skipError` replaces only the exact per-call key marker and exact probe endpoint. All other error text is returned, and `redactPlan` spreads `warnings` unchanged while redacting only `changes[].before/after`.

Concrete reproduced scenario using only the default production `providerEnv` path:

1. A hand-edited registry has a provider whose invalid `kind` is the sentinel key `sk-live-review-sentinel-0123456789abcdef`. Invalid kinds are already part of this change's supported failure scenarios and tests.
2. `kindMeta` throws `unknown provider kind "<kind>" ...`, embedding that value.
3. `skipError` leaves the key intact; its 200-character cap does not remove it.
4. `buildPlan` embeds the text in `warnings[0]`, and `S.redactPlan(plan).warnings[0]` still contains the complete key. `/api/state`, `/api/plan`, and `/api/apply` use that browser copy.

The probe printed `rawLeaks: true` and `browserLeaks: true`. A second probe with the supported `probeEnv` option throwing `new Error(`credential failed: ${secret}`)` also returned the complete secret in `skipped[0].error`.

This violates spec 1's “It must never contain a key” and the guarantee at `src/strategy.mjs:598-599` that live secrets are not echoed through the plan APIs. The current redaction test covers only the two specially handled strings, so it cannot catch this. Add coverage for key-shaped/default-adapter error text and ensure the browser-facing warnings pass an effective secret-redaction boundary (or do not expose untrusted raw error text).

### N1 (should-fix) — Non-string thrown messages can lose the message or abort the whole render

**Location:** `src/provider-registry.mjs:486`

The truthiness check and unguarded `String(...)` do not robustly handle JavaScript's non-`Error` thrown values:

- Throwing `{ message: 0 }` or `{ message: false }` produced `error: "[object Object]"`, not `"0"` or `"false"`.
- Throwing `Object.create(null)` made `String(err)` throw `TypeError: Cannot convert object to primitive value`. That exception escaped the per-binding `catch`; a later valid dsh binding did not render. In `buildPlan`, the outer catch then suppressed the failure and the fallback rendered without provider exports or warnings.

The second case breaks the per-binding isolation and unchanged-lines guarantee. Coerce defensively inside the catch and distinguish a present non-string `message` from an absent message; add a regression showing that a later valid binding still renders.

### N2 (note) — Warnings are JSON-only; normal dashboard and CLI output do not show them

**Locations:** `public/app.js:9905-9926`, `public/app.js:10805-10832`, `src/cli.mjs:93-108`

The optional key does not break consumers: `redactPlan` preserves it, `/api/plan` returns it at top level, `/api/apply` returns it under `plan.warnings`, and `applyPlan` ignores it safely. No plan-key iterator or whole-plan equality consumer was found.

However, `renderPlan` reads only `changes`, `syncs`, and `privileged`; CLI `plan` prints only change counts and CLI `apply` prints only the apply result. If a skipped binding produces no file drift, the dashboard says “Nothing to change” even while `plan.warnings` is nonempty. Apply responses likewise produce no warning toast. Thus only raw API/JSON clients can observe the new warning.

This is recorded as a note rather than a blocking scope violation because spec 3 says “No other change” and the acceptance criteria require only the plan key. It remains an operational follow-up to the goal of making skips visible to an operator.

## Lead questions

1. **Secrets:** Exact key-marker and probe-URL occurrences are replaced before truncation, and their new tests pass. `providerById` only reads/normalizes the registry, `keyRef` constructs a reference without reading a key, and the default `providerEnv` receives the marker rather than a real key or vault path. I found no new vault-path disclosure on those normal paths. The absolute key guarantee nevertheless fails as described in B1. Non-string handling also fails as described in N1.
2. **One render:** `buildPlan` passes its single successful `providerEnvExportInfo(s)` result into `envFileContent`; the latter uses that result instead of rendering again. A runtime probe confirmed byte-identical env.sh after timestamp normalization between the default call and the reused-info call. Existing callers retain the old default path, and all provider/env tests pass. The outer fallback preserves the old no-provider-export behavior for an ordinary total failure, although N1 shows why the new catch itself must not throw.
3. **Plan consumers:** No crash or mis-render from the optional key was found. It is serialized and preserved by `redactPlan`, but is not rendered by the dashboard or printed by the CLI (N2).
4. **Base regression:** Yes. With only the head version of `test/provider-apply.test.mjs` overlaid on `69ed6ac`, the focused set had **59 pass / 3 fail**. Both `providerEnvExportInfo` tests failed because `info.skipped` was undefined; the `buildPlan` test failed its “one warning for the skipped binding” assertion. The other 59 tests passed.

## Checks performed

- Inspected `git diff 69ed6ac f8d752b`: exactly `src/provider-registry.mjs`, `src/strategy.mjs`, and `test/provider-apply.test.mjs` changed.
- `node --check` on all three changed files: **passed**.
- Brief's focused command on an exact temporary archive of `f8d752b`: **62/62 passed, 0 failed**.
- `npm test` on that same head archive: **1626/1626 passed, 0 failed**.
- Focused tests with the new provider-apply test on base `69ed6ac`: **59 passed, 3 failed for the intended missing-feature reasons**.
- Runtime probes confirmed one skipped entry plus one warning, no `warnings` key for a clean strategy, identical reused-info env.sh, and preservation of `warnings` by `redactPlan`.
- Traced CLI plan/apply, server state/plan/apply and provider-apply routes, `applyPlan`, `redactPlan`, and dashboard `renderPlan`.
- Used only synthetic temporary providers, keys, homes, and state directories. No implementation or test file was edited.

## Not verified

- The lead reports gate-push accept; I did not rerun gate-push in this read-only review.
- I did not inspect real `~/.config/agent2mind/`, real vault/key files, or `~/.dsh/`, and did not test with real credentials.
- I did not start a server, manually exercise a browser, or use external network access. Dashboard behavior above is from direct consumer tracing and the full test suite, not a live UI session.

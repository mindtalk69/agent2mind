# JEV registry provider

Settings → Decision profiles accepts a JEV registry provider and a model. The table shows both saved values. If a saved provider disappears from the registry, the form retains that selection when the profile is edited.

For a registry-backed JEV check, the assessor accepts providers of kind `jev` or `sumopod` and uses the provider’s `/systemone` endpoint and vault credential. Explicit Endpoint and Key file values override the registry values. Missing, disabled, unsupported, or keyless providers produce an unavailable outcome and let the configured fallback run. TypeSafe (direct) uses the hosted endpoint and its own credential. Both paths default to `jev-latest` and support a model pin. JEV records the model in its result and coordination events.

**Privacy.** Selecting SumoPod moves JEV requests from TypeSafe to SumoPod. Those requests include real task briefs, candidate details, and routing evidence. An explicit Endpoint sets the destination for registry-backed requests. Verification used synthetic fixtures and stubbed requests. Profile activation stays with the operator in Settings.

## Regression proof

Copied the updated tests into a temporary `git archive` of `main` at `8d2c1e3` and ran the nine new tests against its original implementation. All nine failed on the expected assertions.

| Suite | Failures on `main` |
| --- | --- |
| `test/decision-profile.test.mjs` | Invalid JEV provider IDs and model names pass validation. |
| `test/jev.test.mjs` | Explicit model requests still send `jev-latest`. |
| `test/assessor-fallback.test.mjs` | The SumoPod profile calls TypeSafe. Unavailable registry providers do not activate the configured fallback. Endpoint and key file overrides are ignored. A direct profile ignores the pinned model. |
| `test/decision-profiles-ui.test.mjs` | The JEV fields are missing. Invalid JEV inputs are submitted. Editing cannot preserve a provider that has left the registry. |

## Verification

- `node --check` passed for `src/jev.mjs`, `src/assessor.mjs`, `src/decision-profile.mjs`, and `public/roles.js`.
- The five requested test files passed, 75 of 75.
- `npm test` passed, 2,784 of 2,784.
- `git diff --check` passed.

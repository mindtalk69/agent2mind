# Task: P4c-2 — Manage Provider Form Validates Before Display; Cards & List Show Validated Providers Only

Type: ui

## Goal
Refine the Providers tab (`public/app.js`, `public/index.html`, `test/architecture-view.test.mjs`) on top of `agent/codex/p4c-providers-catalog-validation-and-auth-modes` to match the operator's exact workflow preference:
> "I prefer manager provider as form that validated, so the list or card display after it validated"

1. **Manage providers (`#provider-form`) is a validation-gated registration form**:
   - Submitting `#provider-form` ALWAYS validates first (`validate: true, key: data.key`). A provider cannot be saved/added in an unvalidated state from the form, and the `"Key test failed. Save unverified anyway?"` bypass prompt on `#provider-form` submit is removed — if validation fails, keep the form open and display the actionable error in `providerFormError(...)` so the user fixes the key/CLI/browser/endpoint and validates before the provider is added.
   - Inside `providerModalHtml()` (the **Manage providers** modal), include the clickable provider-kind picker strip with real brand logos (`[data-register-kind="<kind>"]`) right at the top of the **1 · Validate & register provider** section so the user can pick any provider logo inside the Manage Providers form, choose the registration method (`API Key`, `Command Shell / CLI`, `Browser Portal`, `Endpoint`), validate, and register.
   - Any existing unvalidated provider (`p.validationStatus !== 'accepted'`) remains accessible inside `providerModalHtml()` (`providerCardsHtml(state)`) so the operator can validate or remove it from **Manage providers**.
2. **Providers tab Cards (`#providers-catalog`) and List (`#providers-list`) display ONLY validated providers (`p.validationStatus === 'accepted'`)**:
   - In `renderProviderCatalog()`:
     - Filter `const validated = setup.providers.filter((p) => p.validationStatus === 'accepted');`
     - Filter `const pending = setup.providers.filter((p) => p.validationStatus !== 'accepted');`
     - Set `$('#providers-status').textContent` to:
       `${validated.length} validated provider(s)${pending.length ? ` · ${pending.length} awaiting validation in Manage providers` : ''} · ${setup.summary.changes} pending file changes · ${setup.summary.findings.length} findings`
     - Render `#providers-catalog` (Cards view) and `#providers-list` (List view) using ONLY `validated` (`p.validationStatus === 'accepted'`)!
     - When `validated.length === 0`, `#providers-catalog` and `#providers-list` show a clean empty state: `<p>No validated providers yet. Open Manage providers to validate and register a provider.</p>`.
     - Do not render unvalidated template cards on the main Providers tab (`#providers-directory` is either empty/hidden on the main tab or moved into the Manage providers form header as the kind selector with logos).
3. **Update `test/architecture-view.test.mjs`**:
   - Update the `renderProviderCatalog()` test in `test/architecture-view.test.mjs` to verify that:
     - Only providers with `validationStatus === 'accepted'` appear in `#providers-catalog` (Cards) and `#providers-list` (List), while unvalidated (`'registered'` or `'needs-setup'`) providers are excluded from `#providers-catalog` and `#providers-list` and reported in `#providers-status` as awaiting validation in Manage providers.
     - `#provider-form` submit enforces `validate: true` and `providerModalHtml()` renders the provider kind selector with brand logos (`data-register-kind`).

Files:
- public/index.html
- public/app.js
- test/architecture-view.test.mjs

## How to verify
```bash
node --test test/architecture-view.test.mjs test/provider-form.test.mjs test/provider-registry.test.mjs test/providers-go-sumopod.test.mjs
npm test
node --check public/app.js
```

# Review: P4c — Providers Tab: Cards & List Views with Logos, Multi-Method Registration & Validation

Type: review
Target task: P4c-providers-catalog-validation-and-auth-modes
Implementer: codex (`gpt-5.4`, `cce911d` + `44c3d87`, `agent/codex/p4c-validated-only-cards`)
Reviewer: agy (`gemini-4-argon`, independent model family)

## Scope to inspect
- [tasks/p4c-providers-catalog-validation-and-auth-modes.md](file:///home/orca/projects/agent2mind/tasks/p4c-providers-catalog-validation-and-auth-modes.md)
- [tasks/p4c-validated-only-cards.md](file:///home/orca/projects/agent2mind/tasks/p4c-validated-only-cards.md)
- `src/provider-kinds.mjs`
- `src/provider-vault.mjs`
- `src/provider-registry.mjs`
- `src/server.mjs`
- `public/icons/providers/*.svg`
- `public/catalog.js`
- `public/index.html`
- `public/app.js`
- `public/style.css`
- `test/architecture-view.test.mjs`
- `test/provider-registry.test.mjs`

## Checklist
1. **Real provider logos**: `public/icons/providers/*.svg` contain real vector paths (not single-letter `<text>` placeholders) and `public/catalog.js` maps all supported provider kinds while keeping the `.catalog-letter` fallback.
2. **Cards, List & Routing views**: `#tab-providers` renders Cards view, List view, and Routing matrix, displaying only validated providers (`validationStatus === 'accepted'`) in the Cards and List views while keeping the logo kind selector and pending provider management inside **Manage providers**.
3. **All registration options supported**: `api-key`, `cli` (command shell), `browser` (portal launch + key/endpoint), and `endpoint` (gateway/local) are selectable in the registration form and validated via `POST /api/providers/validate` / `validateProviderRegistration`.
4. **Validation-gated registration**: Submitting `#provider-form` always enforces `validate: true` without an unverified bypass prompt.
5. **Security & key isolation**: `POST /api/providers/validate` sits behind the server's authorization gate, never echoes secrets or keys, and strips untrusted client `validation` fields unless server-side validation succeeds.
6. **Backward compatibility**: `test/provider-form.test.mjs`, `test/providers-go-sumopod.test.mjs`, `test/provider-registry.test.mjs`, and `test/architecture-view.test.mjs` all pass.

## Review Outcome
- **Verdict**: `accept`
- **Blocking findings**: 0
- **Nonblocking findings**: 0
- **Verification**:
  - `node --check src/provider-kinds.mjs src/provider-vault.mjs src/provider-registry.mjs src/server.mjs public/app.js public/catalog.js`: pass
  - `node --test test/provider-form.test.mjs test/providers-go-sumopod.test.mjs test/provider-registry.test.mjs test/architecture-view.test.mjs`: `87/87` pass (`0` fail)

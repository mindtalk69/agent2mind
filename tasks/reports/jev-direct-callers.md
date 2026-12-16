# N4 direct JEV caller routing

All five direct callers reload the roles document when they check a decision. `profileJevOptions` resolves the configured default with `resolveDecisionProfile` and shares the assessor’s exported `jevOptions` builder. It uses JEV options when the profile includes JEV as primary or fallback. A missing profile or absent JEV options preserves the hosted defaults.

A configured but unusable provider returns `{ ok: false, error, detail }` before hosted key lookup or fetch. The MCP tools, dashboard routes, and role gate keep their existing failure response shapes. The JEV client uses `redactKey` on responses, transport errors, and coordination events. `report_capability` also redacts its echoed evidence fields.

| Changed caller | Regression test that fails without the change |
| --- | --- |
| MCP `jev_check_decision` | `jev_check_decision uses the configured endpoint, model and vault key` |
| MCP `report_capability` | `report_capability uses the configured endpoint, model and vault key` |
| Dashboard lane assignment | `lane assignment uses the configured JEV provider` |
| Dashboard provider bind | `provider bind uses the configured JEV provider` |
| Default check for role Apply | `role Apply uses the configured JEV provider` |

On the unchanged code, both MCP tests captured a request to hosted TypeSafe with `jev-latest`. The dashboard tests captured no request to the configured provider. The configuration-failure test also reproduced the hosted fallback. The regression for a profile without options passed before and after the change. The focused tests exercise unknown, disabled, wrong-kind, and missing-key providers, plus a transport error that echoes the fixture key.

## Verification

- `node --check src/server.mjs && node --check mcp/capabilities.mjs` passed.
- `node --test test/jev.test.mjs test/mcp.test.mjs test/roles-routes.test.mjs` passed all 54 tests.
- `bash -lc 'npm test'` passed all 2,816 tests.
- `git diff --check` passed.

The JEV tests use stubbed fetch or loopback HTTP fixtures with synthetic keys. A live JEV call was outside the verification scope. Independent review remains with the separate reviewer session.

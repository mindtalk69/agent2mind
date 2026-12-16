# Review (read-only): JEV direct callers follow the decision profile

Range: `8add1aa..129cd3b` on `agent/codex/jev-direct-callers-profile`. Brief: `tasks/jev-direct-callers-profile.md`. Do NOT edit implementation files; write one verdict JSON under `tasks/reviews/`.

Files: tasks/reviews/

Check, with evidence (restore main's version of one file on a temp copy and show which test fails):
1. Every call site passes profile options: `jev_check_decision` and `report_capability` (mcp/capabilities.mjs), the lane-assignment and provider-bind checks (src/server.mjs), the role gate default check (src/role-gate.mjs). Grep for any other `checkDecision(` caller that still passes none.
2. `profileJevOptions` (src/assessor.mjs): no profile, a profile without JEV options, or JEV only as a fallback entry behaves as before (old endpoint, jev-latest); a SumoPod profile gives <provider endpoint>/systemone with the vault key and jev-1.14.0. Judge the rule that JEV listed only as a FALLBACK also applies the profile's options.
3. An unavailable provider (unknown id, disabled, wrong kind, missing key) returns `unavailable` with no request sent and no hosted-key lookup (see the new early return in src/jev.mjs).
4. The key never appears in MCP output, results, events or errors (the new `redactKey` wrapping).
5. Roles are loaded per call, so a change in Settings applies without a restart.
6. Scope: only the files in the brief; no unrelated edits, no weakened or removed tests.

Verify: `node --check src/server.mjs && node --check mcp/capabilities.mjs && node --test test/jev.test.mjs test/mcp.test.mjs test/roles-routes.test.mjs && bash -lc 'npm test'` (orchestrator saw 54 targeted pass, 2838 total, 0 fail; with main's sources 10 targeted tests fail). Say what you could not check (no live SumoPod call: stubbed fetch only).

# Review task: JEV via a registry provider (SumoPod jev-1.14.0): independent review (no edits)

Type: review (read-only) · Impact: high (decision path for high-impact assignments) · Author: codex · Reviewer must not be codex
Files: tasks/reviews/review-jev-provider-registry-<agent>-review-2026-12-15.verdict.json
Range: `git diff main...agent/codex/jev-provider-registry` (head 1971c91). Brief that defined the work: `tasks/jev-provider-registry.md`. Report: `tasks/reports/jev-provider.md`.

## Review the diff, do not trust the report
1. **No silent TypeSafe fallback.** With `options.provider` set, an unknown provider, a disabled one, a kind other than jev or sumopod, a bad endpoint or a missing or unreadable key must give outcome `unavailable` and never call `api.typesafe.ai`. Trace `jevOptions` and `assessJevRoute` in `src/assessor.mjs`.
2. **Defaults unchanged.** A profile with no `options`, and the legacy no-profile path, must call `checkDecision(input)` exactly as on main (hosted endpoint, own key, `jev-latest`). Compare `assessWithoutProfile` before and after.
3. **Key hygiene.** The vault key (or key file content) must not appear in any returned object, coordination record, error detail or log line, including the `model` field and failure paths. Look for any place the key or a header reaches `detail`.
4. **Shared options.** `options.endpoint` and `options.keyFile` are read by both `jevOptions` and `layaOptions`. State what happens for a profile like `{ provider: "jev", fallback: ["mai-decision","laya-local"], options: { provider: "sumopod", model: "jev-1.14.0" } }`: does `laya-local` get a sensible endpoint and key, and does `jev` get overridden when someone sets endpoint for Laya? Say whether this is blocking or a follow-up.
5. **Validation.** `validateDecisionProfile` provider and model patterns; reject non-strings, long values, path or URL-like values.
6. **Settings UI** (`public/roles.js`): the JEV provider select and JEV model input are labelled, values escaped, no inline handlers, client checks mirror the server, an unregistered saved provider is preserved when editing, no new dependency.
7. **Tests.** Run `node --test test/jev.test.mjs test/assessor-fallback.test.mjs test/assessor.test.mjs test/decision-profile.test.mjs test/decision-profiles-ui.test.mjs` (expect 75 pass). The orchestrator ran the nine new tests against main's sources and exactly those nine failed; spot-check two of them (the model default, the no-TypeSafe-on-missing-key case) by mutating a temp copy.
8. **Scope.** Only the files in the brief changed; nothing in `data/`, `src/role-apply.mjs`, `docs/agents/fleet.json`.

## Output
Verdict JSON (same shape as earlier verdicts): verdict accept or reject, blocking findings with file:line and evidence, nonblocking findings, checks performed, unverified areas. Real SumoPod or TypeSafe calls are out of scope and must not be made.

# Review: T20b role-apply gate wiring (security)

Independent review only. Do not edit implementation files. Context: `tasks/t20b-role-apply-wiring.md` (spec) and `tasks/t20b-role-apply-wiring-fix.md`.
This gate decides whether the Settings tab may write a role's model into agent configs (incident 2026-11-27: `gpt-6.1-sol` written into the orchestrator's
`~/.claude/settings.json`). T20a (`validateRoleApply`, pure) merged without an independent review; this review covers both T20a's function as wired and T20b.

## Range
- base: `4cbc36a` (merge base with main), head: `8720573` (branch `agent/codex/t20b-role-apply-wiring-fix`; later commits only add task briefs).
- Files: `src/role-gate.mjs` (new, 92 lines), `src/server.mjs` (`/api/roles/test` and `/api/roles/apply`), `test/role-gate.test.mjs`, `test/roles-routes.test.mjs`, `tasks/reports/t20b.md`.
- `src/role-apply.mjs` must be byte-identical to main (`git diff main -- src/role-apply.mjs` empty). An earlier attempt overwrote it.

## Check (any way to write a role config without the gate is blocking)
1. **No bypass of the four checks.** Trace `/api/roles/apply`: assignment, minimum class (orchestrator), a fresh live test for the same role/provider/model, JEV accept or a recorded override.
   Can a request skip a check by body fields (`test`, `liveTest`, `jev`, `override.by`, `roleId` types, arrays, prototype keys like `__proto__`/`constructor`)? Can a stale or other-role/other-model test pass? Does an override ever cover checks 1-3?
2. **Live-test evidence is server-owned.** `remember` is called only from `/api/roles/test` with a server-stamped `at`. Is a test result for an *unknown* `roleId` stored? Can two roles share an entry? Replay of one test for several applies inside the 10-minute window: acceptable or a finding?
3. **JEV mapping.** `resultJev` maps verdict accept/escalate and everything else to `unavailable`, a throw to `error`. Is any JEV failure mode treated as accept? Does the response ever expose the raw JEV result or key material?
4. **Override record.** `role-apply-overrides.jsonl`: mode 0600 even if the file pre-exists with looser mode, append-only, no key material, `by` fixed to `operator`, record written only for an applied change. Unbounded `reason` length or control characters: finding or nit? A write failure only adds a warning.
5. **Other write paths.** List every other route/function that can write a role or agent config (`RA.applyRole`, `RA.applyProjectOwner`, `writeClaudeRole`, strategy assign/apply, `src/strategy-store.mjs`, project orchestrator profile routes). Which are now gated, which are not? Ungated paths are findings for follow-up unless this task claimed them: say which.
6. **Tests.** The moved success-path assertions (report lists two) must be as strong as before: compare the removed route tests to their in-process replacements. The route suite keeps every blocked-path assertion. Re-run these mutations on a temp copy and confirm each fails tests: accept `body.test`; take `override.by` from the body; call JEV before checks 1-3 pass. (The orchestrator did and saw failures 1, 3 and 4 tests.)
7. No new runtime dependency, no env var or flag that bypasses a check, no `.skip`/`.only`.

## Verify (run, report exact output; run npm test in the background and poll, never hold one shell call past 50 s)
`node --check src/role-gate.mjs && node --check src/server.mjs && git diff main --quiet -- src/role-apply.mjs && node --test test/role-gate.test.mjs test/role-apply-gate.test.mjs test/roles-routes.test.mjs && bash -lc 'npm test'`. Expected: 39 targeted, 2775 total, 0 fail.

## Deliverable
`tasks/reviews/review-t20b-role-apply-wiring-<reviewer>-review-<date>.verdict.json`: verdict accept|reject, findings (id, severity blocking|should-fix|nit, file, line, summary, details), checks, unverified.

Files: tasks/reviews/

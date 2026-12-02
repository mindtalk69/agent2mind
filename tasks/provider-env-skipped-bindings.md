# Task: Apply reports a provider binding it skipped instead of dropping it silently (DSH1c)

Type: api

## Goal
After DSH1b, `providerEnvExportInfo` (`src/provider-registry.mjs`) builds each enabled binding inside its own
`try { ... } catch {}`: a binding whose `providerEnv` render or placeholder probe throws contributes no lines and owns no
names. That is the safe direction (its operator lines are preserved), but the error is swallowed: Apply writes env.sh
without the binding's key/endpoint exports and nobody is told. Review note: codebuddy N1 on DSH1b round 3
(`agent/codebuddy/review-3d012a978b6682fc-codebuddy`). Make the skip visible in the Apply plan.

Files:
- src/provider-registry.mjs
- src/strategy.mjs
- test/provider-apply.test.mjs

## Spec
1. `providerEnvExportInfo` also returns `skipped: [{ agent, provider, error }]`, one entry per binding that threw
   (`agent` = strategy agent id, `provider` = provider id, `error` = the error message, first line, at most 200
   characters). It must never contain a key, key marker, key file contents or the probe URL; if the message contains
   the marker or probe URL, replace that text with `[redacted]`. Lines/owned/defaultOnly behavior is unchanged.
2. `buildPlan` (`src/strategy.mjs`, return ~726) adds `warnings: [...]` only when there are skipped bindings, one
   string each: `provider binding <agent> -> <provider> skipped: <error>; its env.sh exports were not written`.
   Compute it from the same `providerEnvExportInfo(s)` result `envFileContent` uses (do not render twice with different
   inputs). `envFileContent`'s output is unchanged.
3. No other change.

## Acceptance criteria
- [ ] Test (fails on main): a strategy with a throwing binding (use the existing `probeEnv` option or an adapter that
      throws) and a valid dsh binding: `providerEnvExportInfo(...).skipped` has one entry with the agent and provider
      ids; the dsh lines still render.
- [ ] Test (fails on main): `buildPlan` for that strategy has `warnings` naming the skipped binding; a strategy with no
      throwing binding has no `warnings` key.
- [ ] Test: an error message containing the key marker or probe URL is redacted in `skipped` and `warnings`.
- [ ] Every existing provider/apply test passes; `node --check` on changed files; `npm test` green.

## How to verify
```bash
node --test test/provider-apply.test.mjs test/provider-adapters.test.mjs test/provider-registry.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read or edit `~/.config/agent2mind/` (providers, env.sh, vault) or
  `~/.dsh/`; tests use temp dirs. Depends on DSH1b being merged to main (base: main after that merge).
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

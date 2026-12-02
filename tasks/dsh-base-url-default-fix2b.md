# Task: DSH1b fix round 2, continuation after a killed run (DSH1b-fix2b)

Type: api

## Goal
Branch `agent/opencode/dsh-base-url-default-fix-rc4e2ae1c31dbd3b3` (head 054ab1a). Re-reviews:
`tasks/reviews/dsh-base-url-default-r2-review-a-2026-12-01.md` (kimi, **reject**) and `...-r2-review-b-...` (muse,
accept with notes). The invariant this task protects: **Apply may remove a preserved `export` line only when it writes
that variable itself, or when the line is the stale kind-default endpoint.** Two violations remain:

- **kimi B1:** the placeholder probe in `providerEnvOwnedNames` (`src/provider-registry.mjs` ~546) makes an
  override-only endpoint variable owned even when nothing writes it, e.g. a Tencent/codebuddy binding with no endpoint
  drops an operator's `export CODEBUDDY_BASE_URL="https://custom"` and writes no replacement.
- **kimi B2:** `envFileContent` removes owned names from the preserved block first, then calls
  `providerEnvExports` inside `try { } catch {}` (`src/strategy.mjs` ~341). If any binding throws there, no provider
  line is written at all, so e.g. a valid `DEEPSEEK_API_KEY` line is deleted with no replacement.
- **kimi B3 / muse B1 (should-fix):** `sameEndpoint` compares only origin + pathname, so a default-host endpoint that
  differs only by query is treated as the default.

Files:
- src/provider-adapters.mjs
- src/provider-registry.mjs
- src/strategy.mjs
- test/provider-adapters.test.mjs
- test/provider-apply.test.mjs

## Continuation
The first fix-round-2 run was killed by a service restart (2026-12-01 22:39:34+07), not by a task failure. Its
uncommitted work was saved as WIP commit 8024567 on `agent/opencode/dsh-base-url-default-fix2-rc4e2ae1c31dbd3b3`, which
is this task's base (5 files, +217/-69). The full spec and acceptance criteria are in
`tasks/dsh-base-url-default-fix2.md`; read it first. Continue from the WIP: check what it already covers against every
spec item and acceptance criterion there, finish the rest, and replace the WIP commit message's claim with a normal
commit. Do not start over unless the WIP is wrong; say so in your summary if you drop any of it.

## Spec
1. **One pass, same providers.** Make `providerEnvExports` skip a binding that throws (per-provider `try/catch`),
   instead of failing as a whole. Owned names come only from bindings that rendered successfully in that same
   per-provider rule: a provider skipped for an error owns nothing, so its lines are preserved. Prefer one function
   that returns both `{ lines, owned, defaultOnly }` and use it for both purposes in `envFileContent`. Keep
   `providerEnvExports` exported with its current return shape for other callers.
2. **Owned = written now.** `owned` holds exactly the names `providerEnv` returned for the binding as configured.
   Remove the placeholder probe from `owned`.
3. **Stale default endpoint.** For a binding whose adapter writes its endpoint variable only for a non-default
   endpoint (find the name with the probe if you keep it, but record it only in `defaultOnly` as `name → kind default
   URL`), `envFileContent` removes a preserved line for that name **only when the line's value is that kind default**
   (compare with `sameEndpoint`; strip the surrounding quotes). Any other value is preserved unchanged.
4. `sameEndpoint`: compare the normalized `URL.href` with trailing slashes removed (host case and default port
   normalized by `URL`), so a query or fragment difference counts as different. Unparseable input falls back to the
   trimmed string comparison as now.

## Acceptance criteria
- [ ] Test (fails on 054ab1a): a codebuddy→tencent binding with no endpoint and an existing
      `export CODEBUDDY_BASE_URL="https://custom.example/v1"` keeps that line after rendering.
- [ ] Test (fails on 054ab1a): two enabled bindings, the first whose `providerEnv` throws, the second dsh→deepseek; the
      rendered env.sh still has the dsh `DEEPSEEK_API_KEY` vault-reference line; a preserved line for a name only the
      throwing binding would write is kept.
- [ ] Test: a preserved `export DEEPSEEK_BASE_URL="https://api.deepseek.com/"` (and `https://API.DEEPSEEK.COM`) is removed
      for a dsh→deepseek binding with the default endpoint; `export DEEPSEEK_BASE_URL="https://proxy.example/v1"` with the
      same binding is kept.
- [ ] Test (fails on 054ab1a): `https://api.deepseek.com/?x=1` is not treated as the default.
- [ ] Earlier DSH1b tests still pass (azure-cli key line kept; qwen `SUMOPOD_*`/`DEEPSEEK_*` lines kept; unrelated
      `FOO` kept); no secret value in rendered text; `npm test` green.

## How to verify
```bash
node --test test/provider-adapters.test.mjs test/provider-apply.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read or modify `~/.config/agent2mind/*` or `~/.dsh/`; tests use temp
  dirs and sentinel values. Secrets/config work: two independent reviewers (re-review by kimi and muse).
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

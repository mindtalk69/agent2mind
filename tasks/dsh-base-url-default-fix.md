# Task: DSH1b fix round: own only the names an adapter writes; case-insensitive default (DSH1b-fix)

Type: api

## Goal
Branch `agent/opencode/dsh-base-url-default` (head 72e03e1, base 509c52d). Two independent reviews:
`tasks/reviews/dsh-base-url-default-review-a-2026-12-01.md` (kimi, reject) and
`...-review-b-2026-12-01.md` (muse, accept with should-fix). Both found the same defects:

1. **Ownership too wide** (kimi B1, muse B1/B2). `envFileContent` (`src/strategy.mjs` ~301-321) marks each bound
   provider's kind `envKey`/`endpointKey` as managed, but adapters do not always write those names: a qwen binding
   writes `OPENAI_*` (so a preserved `SUMOPOD_BASE_URL` / `DEEPSEEK_*` line is deleted without a replacement), and an
   `auth.mode: 'azure-cli'` binding writes no key (registry ~503 passes `keyFile: ''`), so a preserved
   `AZURE_*_API_KEY` line is deleted. Operator-added secrets lines must never disappear this way.
2. **Case-sensitive default check** (kimi B2, muse B3). `src/provider-adapters.mjs` ~429 compares the canonical endpoint
   with a raw default string; `https://API.DEEPSEEK.COM` (or `:443`) still exports `DEEPSEEK_BASE_URL`.
3. **Blanket catch** (kimi B3, muse B4). One provider that throws stops the whole ownership loop silently.

Files:
- src/provider-adapters.mjs
- src/provider-registry.mjs
- src/strategy.mjs
- test/provider-adapters.test.mjs
- test/provider-apply.test.mjs

## Spec
1. In `src/provider-registry.mjs`, next to `providerEnvExports`, add `providerEnvOwnedNames(strategy, opts)` returning
   the set of variable names the bound adapters **can write** for each enabled binding: the names `providerEnv`
   returns for the binding as configured, plus the names it returns for the same binding with an endpoint override
   set to a non-default placeholder (so the adapter's own endpoint variable is included even when the current endpoint
   is the default). Use the same binding iteration, `keyFile` rule (empty for `azure-cli`) and `agentId` as
   `providerEnvExports`. A provider that throws is skipped on its own (`try/catch` per provider), not the whole loop.
2. In `envFileContent`, replace the new kind-level loop with `providerEnvOwnedNames(s)`; drop the blanket `try/catch`.
   Everything else in `envFileContent` stays as on the branch.
3. In the dsh branch of `providerEnv`, compare `canonicalEndpoint(kind, endpoint)` with
   `canonicalEndpoint(kind, default)` (both canonicalized; host case and default port normalized by `URL` if
   `canonicalEndpoint` does not already do it; do not change `canonicalEndpoint` for other kinds).
4. Out of scope (note only, no change): a disabled but still-bound dsh agent keeping an old line (kimi B4).

## Acceptance criteria
- [ ] Test (fails on 72e03e1): an existing env.sh with `export SUMOPOD_BASE_URL="x"` and a qwen→sumopod (or
      qwen→deepseek) binding keeps that line after rendering; the `OPENAI_*` names qwen writes are still regenerated.
- [ ] Test (fails on 72e03e1): an `azure-cli` provider binding keeps a preserved `export AZURE_OPENAI_API_KEY="x"`
      line (use the azure kind's real `envKey` name).
- [ ] Test (fails on 72e03e1): `https://API.DEEPSEEK.COM` and `https://api.deepseek.com:443/` export no
      `DEEPSEEK_BASE_URL`; `https://proxy.example/v1` still does.
- [ ] Test: a stale `export DEEPSEEK_BASE_URL="https://api.deepseek.com"` is still removed for a dsh→deepseek binding
      with the default endpoint, and an unrelated `export FOO="bar"` is kept (existing branch tests keep passing).
- [ ] Test: a provider whose `providerEnv` throws does not stop the dsh binding's ownership from applying.
- [ ] No secret value in any rendered text (sentinel key asserted absent); `npm test` green.

## How to verify
```bash
node --test test/provider-adapters.test.mjs test/provider-apply.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read or modify `~/.config/agent2mind/*` or `~/.dsh/`; tests use temp
  dirs and sentinel values. Secrets/config work: two independent reviewers.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

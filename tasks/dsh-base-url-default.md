# Task: never export the default DeepSeek base URL for dsh, and drop a cleared endpoint line (DSH1b)

Type: api

## Goal
After DSH1 (merge 45cbaaa) the operator bound dsh to `deepseek` and applied (2026-12-01). `env.sh` got
`export DEEPSEEK_BASE_URL="https://api.deepseek.com"`, because the provider record's `endpoint` holds the kind's default
(the Settings form prefills `endpointDefault`, and clearing the field did not persist). With that variable set, every dsh
request fails `HTTP_404: Not Found`; with it unset, the same run succeeds (orchestrator check 2026-12-01). dsh's own
DeepSeek route has a built-in endpoint that the bare host override breaks. grok's DSH1 review N2 also found that a line
Apply wrote earlier stays in env.sh after the endpoint is cleared (`src/strategy.mjs` ~296, preserved exports).

Files:
- src/provider-adapters.mjs
- src/strategy.mjs
- test/provider-adapters.test.mjs
- test/provider-apply.test.mjs

## Spec
1. In the dsh branch of `providerEnv` (`src/provider-adapters.mjs` ~416), export `DEEPSEEK_BASE_URL` only when the
   provider endpoint, canonicalized, differs from the kind's `endpointDefault`/`baseUrl` (`src/provider-kinds.mjs`
   deepseek). The default value, with or without a trailing slash, exports nothing.
2. When Apply renders env.sh and an adapter's owned endpoint variable (here `DEEPSEEK_BASE_URL` for a dsh→deepseek
   binding) is no longer produced, remove a previously written line for that variable instead of preserving it. Limit
   this to variables the bound adapter owns (its kind's `envKey`/`endpointKey`); every other preserved export stays
   exactly as today.
3. No change to the key line (`$(cat <keyFile>)`), other adapters' output, the vault or file modes; env.sh writes stay
   backed up as today.

## Acceptance criteria
- [ ] Test (fails on main): dsh→deepseek with `endpoint: 'https://api.deepseek.com'` (and `.../`) renders no
      `DEEPSEEK_BASE_URL`; a custom endpoint `https://proxy.example/v1` renders it.
- [ ] Test (fails on main): an existing env.sh containing `export DEEPSEEK_BASE_URL="https://api.deepseek.com"` loses that
      line after Apply of a dsh→deepseek binding with the default endpoint; an unrelated preserved export
      (e.g. `export FOO="bar"`) is kept.
- [ ] No secret value in any rendered text (sentinel key asserted absent); existing provider tests pass; `npm test` green.

## How to verify
```bash
node --test test/provider-adapters.test.mjs test/provider-apply.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read or modify `~/.config/agent2mind/*` or `~/.dsh/`; tests use temp
  dirs and sentinel values.
- Secrets/config: two reviewers.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

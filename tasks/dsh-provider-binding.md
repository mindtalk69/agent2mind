# Task: bind dsh to the DeepSeek provider so dispatched runs get DEEPSEEK_API_KEY (DSH1)

Type: api

## Goal
Every dsh dispatch fails with `MISSING_CREDENTIAL: llm-deepseek: no API key for provider route "deepseek-official"
... export DEEPSEEK_API_KEY in the launching environment` (e.g. branch `agent/dsh/review-rg1-second-refee5a0ec7716877`,
2026-12-01). `dsh --profile headless` ships with its credentials store disabled (`dsh --profile headless --dump-config`:
`@deepseek-ai/dsh-credentials-local` `disabled: true`), so it reads the key only from the environment. agent2mind holds
the key as provider `deepseek` (kind `deepseek`, `envKey: 'DEEPSEEK_API_KEY'`, `endpointKey: 'DEEPSEEK_BASE_URL'` in
`src/provider-kinds.mjs`), but dsh has no adapter in `src/provider-adapters.mjs`, so it cannot be bound and
`env.sh` never exports the key (`provider list`: `deepseek ... agents —`).

Files:
- src/provider-adapters.mjs
- src/provider-apply.mjs
- test/provider-adapters.test.mjs
- test/provider-apply.test.mjs

## Spec
1. Add a `dsh` adapter, env-only like `codebuddy` (`src/provider-adapters.mjs` ~64): `supports: ['native', 'deepseek']`,
   `writes: 'env only (DEEPSEEK_API_KEY, DEEPSEEK_BASE_URL when set)'`, a note that native means dsh's own credentials
   store. Reuse the existing env-only write path; touch `src/provider-apply.mjs` only if that path is not generic over
   the kind's `envKey`/`endpointKey`.
2. Binding `dsh` to a `deepseek` provider makes the generated `env.sh` export `DEEPSEEK_API_KEY` read from the vault key
   file (same `$(cat .../providers/<id>.key)` form as the other provider lines; the key value never appears in env.sh,
   plan output, logs or test snapshots) and `DEEPSEEK_BASE_URL` only when the provider has an endpoint set.
3. Binding `dsh` to any other kind is refused with the existing `canBind` message shape. `native` writes nothing.
4. No change to other adapters, the vault, key storage or file modes.

## Acceptance criteria
- [ ] Test: `canBind('dsh', <deepseek provider>)` ok; `canBind('dsh', <openrouter provider>)` refused; native ok.
- [ ] Test: applying a dsh→deepseek binding renders an env.sh line exporting `DEEPSEEK_API_KEY` from the provider's key
      file path, and no secret value appears in the rendered text (use a sentinel key value and assert it is absent).
- [ ] Test: the endpoint line appears only when the provider has an endpoint.
- [ ] Existing provider tests pass; `node --check` on changed files; `npm test` green.

## How to verify
```bash
node --test test/provider-adapters.test.mjs test/provider-apply.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read, print or modify `~/.config/agent2mind/providers/*.key`,
  `~/.config/agent2mind/env.sh` or `~/.dsh/`; tests use temp dirs and sentinel values.
- Secrets/config work: two independent reviewers.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

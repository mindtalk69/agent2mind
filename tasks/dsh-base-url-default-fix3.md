# Task: DSH1b fix round 3: own a name only when its line is written; commit a binding's state only on success (DSH1b-fix3)

Type: api

## Goal
Branch `agent/opencode/dsh-base-url-default-fix2b-r4ab2f4d9aee16e06` (head 7118156, base 054ab1a). Re-reviews of that
revision: kimi **reject** (`agent/kimi/review-dsh-base-url-default-r3-a`, `tasks/reviews/dsh-base-url-default-r3-review-a-2026-12-02.md`),
muse accept (`agent/muse/review-dsh-base-url-default-r3-b`), codebuddy accept (`agent/codebuddy/review-b029b3da212a11ec-codebuddy`).
Read them with `git show <branch>:<path>`. The invariant is unchanged: **Apply may remove a preserved `export` line only
when this render writes that variable, or when the line is the stale kind-default endpoint.** Remaining violations:

- **kimi B1 (blocking):** `providerEnvExportInfo` (`src/provider-registry.mjs` ~531) adds every `providerEnv` key to
  `owned` before `envLine` runs; `envLine` returns `null` for a CR/LF value. E.g. goose→azure-foundry with
  `providerModels` value `model\nexport INJECTED=1`: `AZURE_FOUNDRY_MODEL` is owned, no line is rendered, and the
  operator's `export AZURE_FOUNDRY_MODEL="operator-model"` is deleted.
- **kimi Q2 / codebuddy unverified:** if the placeholder probe throws after the configured render, that binding's lines
  and names are already committed while the catch treats the binding as skipped.
- **muse N1 (note):** for a kind with no default endpoint `kindDefaultEndpoint` returns `''`, so a preserved empty line
  (`export CODEBUDDY_BASE_URL=`) compares equal to the "default" and is dropped although nothing is written.

Files:
- src/provider-registry.mjs
- src/strategy.mjs
- test/provider-apply.test.mjs
- test/provider-adapters.test.mjs

## Spec
1. In `providerEnvExportInfo`, build each binding's `lines`, `owned` names and `defaultOnly` entries in local variables
   and merge them into the result only after the whole binding (configured render and probe) succeeded. A binding that
   throws contributes nothing.
2. A name is owned only when `envLine` returned a line for it (a duplicate of a line already rendered by another
   binding still counts as written). A rejected value owns nothing, so its preserved line stays.
3. Record a `defaultOnly` entry only when the kind has a non-empty default endpoint. In `envFileContent`, never treat a
   preserved value as the stale default when the default is empty.
4. Add a `providerEnv` test (codebuddy N1): a dsh binding with endpoint `https://api.deepseek.com/?x=1` exports
   `DEEPSEEK_BASE_URL` with that value.
5. No other behavior change. Keep the `$(cat <keyFile>)` key form; the probe URL and key marker never reach output.

## Acceptance criteria
- [ ] Test (fails on 7118156): goose→azure-foundry with a CR/LF `providerModels` value and a preserved
      `export AZURE_FOUNDRY_MODEL="operator-model"`: the line survives, and no injected text appears.
- [ ] Test (fails on 7118156): a binding whose probe render throws (stub or a kind whose adapter throws only for the
      placeholder endpoint) contributes no lines and owns nothing; the next binding still renders.
- [ ] Test (fails on 7118156): a kind with no default endpoint and a preserved empty `export <ITS_BASE_URL>=` line: the
      line survives.
- [ ] Test: dsh `https://api.deepseek.com/?x=1` → `providerEnv` returns `DEEPSEEK_BASE_URL` with that value.
- [ ] Every earlier DSH1b test still passes; `node --check` on changed files; `npm test` green.

## How to verify
```bash
node --test test/provider-adapters.test.mjs test/provider-apply.test.mjs test/provider-registry.test.mjs && npm test
```

## Constraints
- Only the files above. No new dependency. Do not read or edit `~/.config/agent2mind/` (providers, env.sh, vault) or
  `~/.dsh/`; tests use temp dirs.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

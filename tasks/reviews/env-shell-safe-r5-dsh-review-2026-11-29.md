# Independent review: env-shell-safe r5 (dsh)

**Verdict: ACCEPT** (no blocking findings; three carried notes)

- Base: `a27f11c` (main)
- Head: `f9ed2f1` (`agent/claude/env-shell-safe`)
- Brief: `tasks/claude-env-shell-safe.md` on `main`; AGENTS.md "Current direction" rule 10
  (karpathy-guidelines)
- Diff: 5 commits, 6 files, 167 insertions / 12 deletions
  (`src/strategy.mjs`, `src/provider-registry.mjs`, `test/env-default-flags.test.mjs`,
  `test/provider-registry.test.mjs`, `README.md`, `GUIDE.md`). The r4..r5 delta is 2 files,
  24 insertions / 0 deletions.
- Read-only review: no implementation file was changed and no server was started (7317/7417
  untouched). The only writes are these two report files.

## What changed since r4

- `f9ed2f1` adds the CR/LF sink guard to `envLine`: any provider value containing CR or LF is
  dropped before the key-marker comparison and before escaping (`src/provider-registry.mjs:478-480`).
- The same commit adds one regression test that covers both open items
  (`test/provider-registry.test.mjs:712-731`): a provider endpoint/model with LF and a hand-edited
  `auth.envKey` whose name is not a valid export name.
- E1 is closed at the sink; E2 is closed with the missing regression test. E3/E4/E5 are unchanged
  and remain notes below.

## Previous findings rechecked

| Source | Finding | Status at `f9ed2f1` |
|---|---|---|
| dsh r4 | E1 provider CR/LF forges a flags line that scan adopts | **closed** — `envLine` drops the whole line (`src/provider-registry.mjs:480`); test line 720; independent probe below |
| dsh r4 | E2 no regression test for the export-name re-check | **closed** — test lines 722-730 asserts every emitted line has a valid `[A-Z_][A-Z0-9_]*` name and contains no `touch` |
| dsh r4 | E3 duplicate validation errors for a newline | still open, cosmetic — note below |
| dsh r4 | E4 glob metacharacters accepted | still open, pre-existing/out of repo — note below |
| dsh r4 | E5 HANDOFF not updated | still open, nonblocking — note below (merge-time per lead) |
| codebuddy r1 | B1 Muse flags in login files | closed at r2; the r5 delta does not touch the gate |
| codebuddy r1 | B2 `effort` / `modelFlag` unvalidated | closed at r2; tests still pass |
| kimi r1 / r3 | B1 exact vault reference forgeable, `$(` trusted | closed at r4; r5 delta does not change `envLine`'s marker branch except the earlier CR/LF return |
| opencode r3 | B1 export name from `providers.json` | code closed at r4, regression test now added (E2) |

## Checks performed

- Read the full `git diff a27f11c f9ed2f1`, the r4..r5 diff (`git diff 64613c6 f9ed2f1`), and the
  surrounding code: `compose`, `validateStrategy`, `saveStrategy`, `envFileContent`,
  `replaceOrAppend`, `buildPlan`/`queueDot`, `envLine`, `providerEnvExports`, `keyRef`,
  `providerKeyFile`/`providerId`, `providerEnv`/`providerEnvKey`, `scan.readEnvFlags`,
  `bin/agent-project`, and the `server.mjs` fresh-account dotfile template.
- `node --check src/strategy.mjs` — PASS.
- `node --check src/provider-registry.mjs` — PASS (supplemental).
- `node --test test/env-default-flags.test.mjs` — **6 tests, 6 passed, 0 failed**.
- `node --test test/provider-registry.test.mjs` — **35 tests, 35 passed, 0 failed**.
- `npm test` — **1442 tests, 1442 passed, 0 failed, 0 skipped/cancelled/todo** (exit 0); matches the
  implementer's 1442/1442.
- `git diff --check a27f11c f9ed2f1` — clean.
- No lint script exists in `package.json` (`test: node --test` only), so `npm test` is the suite.
- Read-only check of the operator shape: `validateStrategy(JSON.parse(data/strategy.json))` returned
  **no errors** (15 agents, 17 projects), so the r5 guard does not strand current values.
- Independent E1 probe in a temporary home/state:
  - a `custom-openai` endpoint of `https://gw.example.com/v1\nexport CODEX_FLAGS='--dangerously-bypass-approvals-and-sandbox'`
    plus a model deployment of `ok\nexport EVIL=$(id)`;
  - `envFileContent` emitted no line containing CR/LF, no `export CODEX_FLAGS`, and no `export EVIL`
    (the unsafe endpoint/model lines were dropped, only the vault key reference remained);
  - `bash -n` passed; sourcing the file in a clean shell left `CODEX_FLAGS`, `EVIL` and
    `CUSTOM_OPENAI_BASE_URL` unset;
  - `readEnvFlags()` returned only `GOOSE_FLAGS`, so the r4 scan-adoption chain no longer sees a
    forged flags line.
- Independent azure-foundry probe: a multi-line deployment (`ok\nexport PWN=1`) produced only the
  endpoint and key-reference lines; the `AZURE_FOUNDRY_MODEL` line was dropped, matching the new test.
- Independent E2 probe: with a hand-edited `auth.envKey` of `A$(touch /tmp/a2m-r5-envkey-pwned)`,
  `providerEnvExports` returned only `export CUSTOM_OPENAI_BASE_URL="https://gw2.example.com/v1"`;
  sourcing it exited 0 and the marker file was not created.
- Sink audit: `envFileContent` and `buildPlan` are the only writers of `P.ENV_FILE`, `P.PROFILE` and
  `P.BASHRC`; the fresh-account `server.mjs` template is static and single-quotes the env path;
  `bin/agent-project` passes provider env through `spawnSync`'s env object, not a shell.
- `keyRef` -> `providerKeyFile` -> `providerId` re-checked: the provider id is constrained by
  `[a-z][a-z0-9-]{1,31}`, so no metacharacters/traversal reach the emitted vault path.

## Findings

### E3 — note — `src/strategy.mjs:166` — duplicate validation errors for a newline (codebuddy r1 N1 still open)

`baseFlags`/`extraFlags` with a newline fail both the "must be a single line" check
(`src/strategy.mjs:165-167`) and the `shellUnsafe` check (`src/strategy.mjs:169-171`); a `model`
with a newline fails both the whitespace check (`src/strategy.mjs:162`) and `shellUnsafe`.
Concrete scenario: `validateStrategy` with `baseFlags: '--x\n--y'` returns both
`copilot: baseFlags must be a single line` and the shellUnsafe message ("must not contain $, backtick,
quote, backslash or }"). Only makes the dashboard 400 message noisier; no security impact. The
single-line loop could be folded into the `shellUnsafe` pass.

### E4 — note — `src/strategy.mjs:153` — glob metacharacters remain accepted (opencode r3 N1 still open)

`SHELL_UNSAFE` still allows `*`, `?` and `[`. The repo documents that the dispatcher expands the
flags variable unquoted, so a dashboard-saved `extraFlags` of `--x *` can glob-expand against the
dispatcher cwd at dispatch time (wrong argv, no code execution). This is pre-existing behavior
outside this brief's sourced-file/eval scope; the dispatcher itself is outside the repo and was not
run.

### E5 — note — `docs/HANDOFF.md:1724` — HANDOFF not updated for the env guard (kimi r3 N1 partially closed)

`README.md:237-240` and `GUIDE.md:158-159` document the save rejection and the env.sh/login-file
omission. `docs/HANDOFF.md`, which carries the adjacent T31 `env.sh` note at line 1724, has no
r1-r5 env-guard entry, although the root AGENTS review gate names README/GUIDE/HANDOFF. Nonblocking
documentation completeness; per the lead note the HANDOFF entry is written at merge time.

## Verified non-issues

- E1 is closed end-to-end at the sink: the CR/LF check is before the key-marker branch and before
  escaping, so a provider endpoint, deployment, model or apiVersion containing CR/LF cannot become
  a line. The r4 scan chain was re-probed and no longer captures a forged `*_FLAGS` value.
- E2 is closed: the invalid `auth.envKey` name is re-checked with `ENV_NAME` at write time; the new
  test fails if that re-check is removed (the line would be `export A$(touch ...)=...`).
- Every generated `env.sh`/login-file value now passes through one of the two guards:
  `compose()` values via `shellUnsafe` (`$`, backtick, `"`, `\`, `}` and CR/LF), provider values via
  `envLine` (`\`, `"`, `$`, backtick escaped; CR/LF and invalid names dropped). The login-file loop
  additionally requires `^export [A-Z][A-Z0-9_]*="(.*)"$`.
- The only unescaped interpolation left in the generated provider line is the vault path itself
  (`$(cat "<keyFile>" ...)`); it is built from the operator's state/home path and an id validated by
  `providerKeyFile`, not from catalog/dashboard values, and is the intended command substitution.
- The static OpenRouter/AA references are fixed strings; the `# ... left out` line is a comment and
  its variable name comes from `envVar()` (`[A-Z0-9_]` only).
- Preserved `export` lines are the operator's own pre-existing env.sh content, kept by design; the
  generated agent lines are managed names and are never preserved from old content.
- `bin/agent-project` builds the child environment as an object for `spawnSync` (line 174), so
  provider values are not shell-interpolated on that path.
- The r5 change is surgical: a three-line sink guard plus one test; no unrelated refactor, no new
  dependency, and no behaviour change for values without CR/LF.

## Out-of-scope observation (not a finding)

Provider export lines are not in `envFileContent`'s `managed` set, so a second `envFileContent` call
for the same strategy copies the previous provider exports under the `# Preserved` header and then
appends the current ones again (verified with a temporary state dir). This predates r5, is not
introduced by this diff, and is not a shell-injection path; it is mentioned only so a later review
does not attribute it to this change. It was not raised as a finding against `f9ed2f1`.

## Areas not verified

- `/usr/local/bin/agent-dispatch` is outside this repo; its "sources env.sh on every run" and
  unquoted `${X_FLAGS}` expansion are taken from the brief and repo comments, not executed.
- No real `Apply`, dashboard save/API round trip, or modification of live `env.sh`, `~/.profile`,
  `~/.bashrc`, Codex/Goose/Pi/OpenCode/Cline configs; everything was plan/generation level plus
  temporary-directory sourcing probes.
- No real agent binary or dispatcher was invoked with the injected flag; the E1 impact was verified
  as generation -> sourcing -> `readEnvFlags`, not by running a worker.
- Only the local `data/strategy.json` shape was checked; other accounts/machines were not inspected.
- `validateProvider`/`modelRows` still accept and store multi-line provider values; r5 drops them at
  the env.sh/login-file sink. TOML/YAML/JSON injection into Codex/Goose/Pi/Cline configs by design is
  outside this brief's sourced-file/eval scope and was not audited.
- CR-only (`\r`) values were verified by reading the same `/[\r\n]/` branch, not by a separate
  probe; the new test uses LF.
- No external network, no provider catalog fetch, no server on 7317/7417.

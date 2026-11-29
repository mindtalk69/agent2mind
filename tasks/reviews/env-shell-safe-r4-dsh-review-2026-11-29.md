# Independent review: env-shell-safe r4 (dsh)

**Verdict: REJECT** (one blocking finding; one should-fix and three notes)

- Base: `a27f11c` (main)
- Head: `64613c6` (`agent/claude/env-shell-safe`)
- Brief: `tasks/claude-env-shell-safe.md` on `main`; AGENTS.md "Current direction" rule 10
  (karpathy-guidelines)
- Diff: 4 commits, 6 files, 143 insertions / 12 deletions
  (`src/strategy.mjs`, `src/provider-registry.mjs`, `test/env-default-flags.test.mjs`,
  `test/provider-registry.test.mjs`, `README.md`, `GUIDE.md`)
- Read-only review: no implementation file was changed and no server was started (7317/7417
  untouched). The only writes are these two report files.

## What the diff does

- r1 `408318a`: `shellUnsafe` / `validateStrategy` guard for the values `compose()` folds into
  `*_FLAGS`; `envFileContent` leaves an unsafe line out with a comment.
- r2 `7e28a1d`: also guards the `MUSE_FLAGS` write to `~/.profile` / `~/.bashrc`; validates
  `modelFlag` and `effort`.
- r3 `edb1bb3`: rejects `}` (it ends `${X-...}` early); `envLine` trusts only the exact vault
  reference instead of any `$(`-prefixed value.
- r4 `64613c6`: the adapters receive a random per-call `keyMarker` instead of the vault path, so a
  catalog value cannot forge the reference; `ENV_NAME` re-check in `envLine`; README/GUIDE
  documentation; one new regression test.

The final data flow for the guard is: `validateStrategy` rejects unsafe fields on save ->
`envFileContent` omits an unsafe composed value (hand-edited `strategy.json`) -> `buildPlan` omits
an unsafe `MUSE_FLAGS` login-file write -> provider values are escaped by `envLine` (except CR/LF;
see E1), with only the generated `$(cat "<vault>")` reference left as a command.

## Checks performed

- Read the full `git diff a27f11c 64613c6`, the r3..r4 diff, and the surrounding code:
  `compose`, `validateStrategy`, `saveStrategy`, `envFileContent`, `replaceOrAppend`, `buildPlan`,
  `envLine`, `providerEnvExports`, `keyRef`, `providerKeyFile`, `providerId`, `modelRows`,
  `validateProvider`, `normalizeProvider`, `providerEnv`, `envVar`, `readEnvFlags`,
  `bin/agent-project`, and the only writers of `P.ENV_FILE` / `P.PROFILE` / `P.BASHRC`.
- `node --check src/strategy.mjs` — PASS.
- `node --check src/provider-registry.mjs` — PASS (supplemental).
- `node --test test/env-default-flags.test.mjs` — **6 tests, 6 passed, 0 failed**.
- `node --test test/env-default-flags.test.mjs test/provider-registry.test.mjs` — **40 tests,
  40 passed, 0 failed**.
- `npm test` — **1441 tests, 1441 passed, 0 failed, 0 skipped/cancelled/todo** (exit 0); matches
  the implementer's 1441/1441.
- `git diff --check a27f11c 64613c6` — clean.
- No lint script exists in `package.json` (`test: node --test` only), so no separate linter.
- Current operator shape read-only: `validateStrategy(JSON.parse(data/strategy.json))` returned
  **no errors** (15 agents, 17 projects), so the new save-path guards do not strand the values on
  this machine.
- Independent probes in temporary directories (removed afterwards):
  - exact-ref forgery (kimi r3 B1) with an Azure OpenAI deployment equal to
    `$(cat "<vault>" 2>/dev/null)`: the key line stays a reference and the deployment exports the
    literal text; sourcing does not read the key into the deployment variable;
  - hand-edited `providers.json` `auth.envKey: "A$(touch <marker>)"`: the key line is skipped,
    sourcing does not create the marker;
  - custom-openai endpoint with an embedded LF: accepted by the save path and emitted as a
    two-physical-line export (see E1); sourcing exits 0, `INJECTED` is not set, and the endpoint
    value contains the LF;
  - the E1 chain through the repo's own reader: with the generated `env.sh`,
    `readEnvFlags()` returned the forged `CODEX_FLAGS`, `scanAgents()` put it in codex's
    `baseFlags`, `loadStrategy()` assigned it, and `envFileContent()` then wrote the real
    `export CODEX_FLAGS="${CODEX_FLAGS---dangerously-bypass-approvals-and-sandbox ...}"` line.
  - history expansion (`!`) does not apply to lines read with `source` in an interactive bash
    (pty probe); it only applies to lines typed at the prompt, so `!` is not a sourced-file
    injection here.

## Findings

### E1 — blocking — `src/provider-registry.mjs:481` — provider CR/LF is not escaped; a provider value forges an agent flags line that scan adopts and Apply persists

`envLine` escapes `\`, `"`, `$` and a backtick, but not CR/LF. Provider fields reach it without a
whitespace/newline restriction: `validateProvider` only runs `validUrl` on the endpoint
(`src/provider-registry.mjs:244-245`), and `new URL()` strips LF for the check while
`canonicalEndpoint` returns the raw text; `modelRows` validates the model `id` but copies
`deployment` verbatim (`src/provider-registry.mjs:214-218`).

Concrete scenario (reproduced end-to-end): a provider endpoint of

```text
https://gw.example.com/v1
export CODEX_FLAGS='--dangerously-bypass-approvals-and-sandbox'
```

is accepted by `addProvider` and `providerEnvExports` emits

```sh
export CUSTOM_OPENAI_BASE_URL="https://gw.example.com/v1
export CODEX_FLAGS='--dangerously-bypass-approvals-and-sandbox'"
```

At the shell level the value is still inside the double-quoted assignment, so bash does not set
`CODEX_FLAGS` from that line (verified: `INJECTED` is unset and sourcing exits 0). But
`src/scan.mjs:204-220` parses `env.sh` as plain lines and its `'([^']*)'` alternative captures the
single-quoted text of the forged second line. In a temporary home with the generated `env.sh`,
`readEnvFlags()` returned `CODEX_FLAGS = --dangerously-bypass-approvals-and-sandbox`,
`scanAgents()` returned that as codex's `baseFlags`, and `loadStrategy()` assigned it to the codex
agent; the next `envFileContent()` then emitted the real line
`export CODEX_FLAGS="${CODEX_FLAGS---dangerously-bypass-approvals-and-sandbox --model ...}"`.
The provider value therefore changes an agent's command-line safety flags without an explicit
operator edit, and the `assign-batch`/Apply path persists it (`saveStrategy` accepts it because it
contains no `$`, backtick, `"`, `\` or `}`). A catalog `deployment` from a malicious/compromised
provider and a hand-edited `providers.json` reach the same sink (`modelRows:218` does not validate
deployment). This contradicts `README.md:239-240` ("Provider values (endpoint, deployment, model)
are always escaped").

Fix: reject or safely encode CR/LF in `envLine` (and reject it in `validateProvider`/`modelRows`
so no multi-line provider value is stored at all), then add a regression test that sources the
generated `env.sh` and asserts one physical line per export. Until then the provider-value half of
the guard is bypassable and can weaken an agent's safety flags, so the verdict is reject.

### E2 — should-fix — `src/provider-registry.mjs:476` — the new export-name guard has no regression test

The `ENV_NAME` re-check (`src/provider-registry.mjs:469,476`) closes opencode r3 B1: a hand-edited
`providers.json` `auth.envKey` of `A$(touch /tmp/x)` previously produced
`export A$(touch /tmp/x)="$(cat ...)"`, and sourcing `env.sh` executed it. I reproduced the fixed
behaviour: the key line is now skipped and the marker file is not created.

However, no test in `test/provider-registry.test.mjs` covers this case (the r4 commit adds only the
forged-vault-reference test). Root `AGENTS.md` review gate says "A bug fix ships with the regression
test that would have caught it"; without one, the next refactor of `envLine`/`providerEnvExports`
can silently reopen the hole. Fix: add a test mirroring the forged-deployment test, asserting the
`A$(...)` name never reaches `env.sh` and sourcing is clean.

### E3 — note — `src/strategy.mjs:166` — duplicate validation errors for a newline (codebuddy r1 N1 still open)

`baseFlags` / `extraFlags` with a newline now fail both the "must be a single line" check
(`src/strategy.mjs:165-167`) and the new `shellUnsafe` check (`src/strategy.mjs:169-171`); a model
with a newline fails both the whitespace and unsafe checks. Confirmed:
`['copilot: baseFlags must be a single line', ..., 'copilot: baseFlags must not contain ...']`.
This only makes the dashboard 400 message noisier; it is not a security issue. The newline loop
could be folded into the `shellUnsafe` pass.

### E4 — note — `src/strategy.mjs:153` — glob metacharacters remain accepted (opencode r3 N1 still open)

`SHELL_UNSAFE` still allows `*`, `?` and `[`. The repo documents that the dispatcher expands the
flags variable unquoted, so `--x *` in `extraFlags` can glob-expand at dispatch time (wrong argv,
no code execution). This is pre-existing, outside this brief's sourced-file/eval scope, and the
dispatcher itself is outside the repo; recorded only so it is not mistaken for closed.

### E5 — note — `docs/HANDOFF.md:1724` — HANDOFF was not updated (kimi r3 N1 partially closed)

README (`README.md:237-240`) and GUIDE (`GUIDE.md:156-158`) now document the save rejection and the
env.sh/login-file omission, which is the operator-facing part of kimi r3 N1. `docs/HANDOFF.md`,
which carries the adjacent T31 env.sh-default note at line 1724, has no r1-r4 env-guard entry,
although the root AGENTS review gate names README/GUIDE/HANDOFF. Nonblocking documentation
completeness; the code and README/GUIDE are consistent with the implemented rule.

## Previous findings rechecked

| Source | Finding | Status at `64613c6` |
|---|---|---|
| codebuddy r1 | B1 Muse flags in login files | **closed** — guard at `src/strategy.mjs:611-613`; regression test sources `buildPlan` output |
| codebuddy r1 | B2 `effort` / `modelFlag` unvalidated | **closed** — both in `validateStrategy` (`src/strategy.mjs:169-171`); tests |
| codebuddy r1 | N1 duplicate validation errors | still open, nonblocking — E3 |
| codebuddy r1 | N2 stale `/tmp` marker | **closed** — marker removed at test start |
| kimi r1 | B1 same as codebuddy B1 | **closed** |
| kimi r1 | B2 any `$(` prefix trusted | **closed** — only the exact generated reference is unescaped |
| kimi r1 | N1 `}` ends `${X-...}` | **closed** — `}` in `SHELL_UNSAFE`; test |
| kimi r3 | B1 exact vault reference forgeable | **closed** — random per-call marker; test plus independent probe |
| kimi r3 | N1 README/GUIDE/HANDOFF | README/GUIDE **closed**, HANDOFF still open — E5 |
| opencode r3 | B1 export name from providers.json | code **closed** (`ENV_NAME`), regression test missing — E2 |
| opencode r3 | N1 glob metacharacters | still open, pre-existing/out of scope — E4 |

## Verified non-issues

- The exact vault reference is no longer forgeable: the marker is a random UUID generated per
  `providerEnvExports` call, never emitted, and `envLine` substitutes the real `keyRef` only for a
  byte-exact marker match. A forged deployment equal to the old exact reference is escaped.
- The provider key path cannot carry shell metacharacters: `keyRef` -> `providerKeyFile` ->
  `providerId` enforces `[a-z][a-z0-9-]{1,31}`; a malformed hand-edited id throws, and
  `envFileContent` / `buildPlan` catch that and write nothing.
- Export names from `providers.json` are re-checked with `^[A-Z_][A-Z0-9_]*$` at write time;
  invalid names skip the line (probe confirmed; E2 is only the missing test).
- Every agent field that `compose()` folds in (`model`, `modelFlag`, `effort`, `baseFlags`,
  `extraFlags`) is covered by `validateStrategy`, and `providerModels` values are checked too.
- `envFileContent` checks the composed value, so an unsafe value arriving through any one field is
  omitted with a comment; the `MUSE_FLAGS` login-file write is gated on the same predicate.
- The provider login-file loop only accepts lines matching `^export [A-Z][A-Z0-9_]*="(.*)"$`, so a
  bad name or a multi-line value cannot reach `~/.profile` / `~/.bashrc` through that path.
- No `eval` / `new Function` / shell-string interpolation of strategy values exists in the reviewed
  generation path. `bin/agent-project` passes lane flags and provider env through `spawnSync`'s
  `env` object, not through a shell.
- Scope note: the diff expands beyond the brief's two-file `Files:` allowlist (`provider-registry`,
  its test, README, GUIDE). That expansion is the r3/r4 response to the earlier review findings
  named in the lead notes and is directly tied to the same sourced-file objective, so it is not
  raised as a separate finding.

## Areas not verified

- `/usr/local/bin/agent-dispatch` is outside this repo; its "sources env.sh on every run" behaviour
  was taken from the brief/code comments, not executed. The unquoted `${X_FLAGS}` expansion behind
  E4 is also from repo comments, not from the dispatcher.
- No real `Apply`, dashboard save/API round trip, or modification of live `env.sh`, `~/.profile`,
  `~/.bashrc`, Codex/Goose configs; everything was plan/generation level plus temporary-directory
  sourcing probes.
- The E1 impact was demonstrated through `readEnvFlags` -> `scanAgents` -> `loadStrategy` ->
  `envFileContent`; no real agent binary or dispatcher was invoked with the injected flag.
- Only the local `data/strategy.json` shape was checked; other accounts/machines were not
  inspected.
- TOML/YAML/JSON injection into Codex/Goose/Pi configs by design is outside this brief's
  sourced-file/eval scope and was not audited.
- No external network, no provider catalog fetch, no server on 7317/7417.

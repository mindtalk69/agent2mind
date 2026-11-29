# env-shell-safe round-3 independent security review (opencode)

- Date: 2026-11-29
- Type: independent read-only review of the round-3 fix on branch `agent/claude/env-shell-safe`. No implementation file was changed; no server was started (7317/7417 untouched); no external network.
- Base: `a27f11c` (main). Head reviewed: `edb1bb3` (`env guard r3: trust only the exact vault reference; reject }`).
- Diff reviewed: `git diff a27f11c edb1bb3` in full (`src/strategy.mjs` — `shellUnsafe`, `validateStrategy`, `envFileContent`, `buildPlan`; `src/provider-registry.mjs` — `envLine`, `providerEnvExports`; `test/env-default-flags.test.mjs`; `test/provider-registry.test.mjs`), plus the surrounding shell-boundary code: `compose`, `queueDot`/`replaceOrAppend`, `keyRef`, `loadProviders`, `validateProvider`/`normalizeProvider`, `providerEnv` (`src/provider-adapters.mjs`), `providerEnvKey`/`canonicalEndpoint` (`src/provider-kinds.mjs`), `providerKeyFile` (`src/provider-vault.mjs`), `envVar` (`src/agents.mjs`), `readEnvFlags` (`src/scan.mjs`) and the provider-env use in `bin/agent-project`.
- Brief: `tasks/claude-env-shell-safe.md` (committed on main). Round context: codebuddy r1 rejected B1/B2 (fixed in r2 `7e28a1d`); kimi r1 rejected B1 (same as codebuddy B1) plus B2 (provider `envLine` trusted any `$(` prefix) and N1 (closing brace) — fixed in r3 `edb1bb3`. Implementer reports 1440/1440.

## Verdict

**ACCEPT.** All five prior findings are closed and re-verified below, the save path now rejects every value `compose()` folds into a flags line, `envFileContent` fails safe for a hand-edited strategy.json, the MUSE_FLAGS login-file write is gated, and `envLine` escapes every value except the exact vault reference (the reference path itself is constrained by `ID_RE` through `providerKeyFile`, so it cannot carry metacharacters). An independent probe confirms the escaping round-trips byte-identically through double-quoted sourcing with no execution. Hunting found one residual should-fix gap (export *name* position from a hand-edited providers.json — not dashboard-reachable) and one note; neither blocks.

## Prior findings, re-verified

- **codebuddy B1 (login files) — closed.** `buildPlan` gates the `MUSE_FLAGS` write to `~/.profile`/`~/.bashrc` on `!shellUnsafe(compose(a))` (`src/strategy.mjs:610-613`), and the new test drives `buildPlan` in a subprocess and asserts the unsafe flags never reach either file while a safe value still does. The provider-env login-file loop (`src/strategy.mjs:654-657`) only accepts lines matching `^export ([A-Z][A-Z0-9_]*)="(.*)"$` before `queueDot`, so malformed export names cannot enter the dotfile path at all (verified by probe, below).
- **codebuddy B2 (effort, modelFlag) — closed.** `validateStrategy` now checks `model`, `modelFlag`, `effort`, `baseFlags`, `extraFlags` — every field `compose()` folds into the line (`src/strategy.mjs:169-171`) — with tests asserting `muse: modelFlag` and `muse: effort` rejections.
- **kimi B1 (`$(` prefix trusted) — closed.** `envLine` trusts only the byte-exact reference `$(cat "<keyFile>" 2>/dev/null)` built by the adapters; every other value is escaped (`src/provider-registry.mjs:474-477`). `keyFile` comes from `providerKeyFile` → `providerId`, which throws unless the id matches `ID_RE` (`[a-z0-9-]{2,32}`), so the trusted string cannot itself carry `"`/`$`/`` ` ``/`\`.
- **kimi B2 (catalog `$(` value) — closed.** A catalog deployment or providerModels value that looks like a command substitution is now escaped like any other; the new registry test sources the generated env.sh and proves the marker file is never created while the real key reference stays a reference.
- **kimi N1 (closing brace) — closed.** `SHELL_UNSAFE` includes `}` (`src/strategy.mjs:153`), so `--format }` is rejected on save (test) and left out of env.sh with a comment.

## Escaping correctness, independently probed

- **Round-trip exactness.** The implementer's tests prove no execution but not value fidelity. Probe (`$(`, `"`, `\`, `` ` ``, `}` packed into one deployment value, written through `providerEnvExports` into env.sh, sourced with bash): status 0, no marker file created, and `printf %s "$AZURE_FOUNDRY_MODEL"` returned the original value **byte-identical**. Escape order in `envLine` (backslash first, then `"`, `$`, `` ` ``) is correct for bash double quotes.
- **Hand-edited strategy.json fails safe.** `envFileContent` leaves the whole line out with a `# left out` comment (`src/strategy.mjs:319-320`); the test sources the generated file and asserts clean sourcing.
- **Export name positions.** `envVar` sanitizes agent ids to `[A-Z0-9_]` (`src/agents.mjs:51-54`), and the OpenRouter/AA lines are static. Only one name remains attacker-influenced — see B1 below.
- **`bin/agent-project` does not source.** It passes provider values through a spawn `env` object with the real key from the vault (`bin/agent-project:138,174`), not through shell code.

## Findings

### B1 — should-fix: provider `auth.envKey` reaches the export name position unvalidated at read time (`src/provider-registry.mjs:478`, reached via `src/strategy.mjs:332`)

`envLine` escapes the *value* but not the *name*: it returns `` `export ${name}="${safe}"` ``. The name comes from `providerEnvKey(provider)` — the kind default, or `provider.auth.envKey` from providers.json. The save path enforces `[A-Z][A-Z0-9_]*` (`validateProvider`, `src/provider-registry.mjs:255-257`), but `loadProviders` does not re-validate a hand-edited file on read (`src/provider-registry.mjs:17-31` only heals endpoints). Concretely: a hand-edited providers.json with `auth: { mode: 'api-key', envKey: 'A$(touch /tmp/x)' }` bound to an enabled agent makes `envFileContent` emit `export A$(touch /tmp/x)="$(cat …)"`, and sourcing env.sh (which agent-dispatch does on every run) executes the injected command. Verified end-to-end by probe: the line appeared in the generated env.sh and sourcing it created the marker file. Containment verified too: the login-file path in `buildPlan` is gated by the `[A-Z][A-Z0-9_]*` regex (`src/strategy.mjs:655`), so `~/.profile`/`~/.bashrc` stay clean; the injection surface is env.sh only.

Severity calibrated to should-fix, not blocking: it is **not dashboard-reachable** (the save path rejects such an envKey — `normalizeProvider` throws, `status 400`), unlike kimi's B2 where `MODEL_RE` (`/^[^\s]+$/`) lets `$(…)`-bearing catalog values through the save path itself. It is the same threat class this diff chose to defend for a hand-edited strategy.json (`envFileContent`'s own comment), so the symmetric defense is missing for the provider catalog's name position. Fix shape: validate/normalize the export name in `envLine` (or skip the line) the same way the value is handled — a one-line guard, with a regression test mirroring the kimi-B2 test.

### N1 — note: glob metacharacters pass the guard and the dispatcher expands the flags variable unquoted

`SHELL_UNSAFE` (`src/strategy.mjs:153`) rejects `$ ` \` " \ }` and newlines but not `*`, `?` or `[`. The repo's own comment (`src/strategy.mjs:123-125`) states the dispatcher expands the flags variable unquoted, so `--x *` in `extraFlags` (saved by the dashboard, since it passes the guard) would glob-expand against the dispatcher's cwd at dispatch time — wrong argv, no code execution, and pre-existing behavior outside this brief's sourced-file/eval scope. Worth including in the guard if the dispatcher cannot be made to quote-expand.

## Checks performed

- `git diff a27f11c edb1bb3` read in full; every caller/reader of the changed functions traced (`envFileContent` → `server.mjs` apply path; `providerEnvExports` → `envFileContent` + `buildPlan`; `validateStrategy` → `saveStrategy`).
- `node --check src/strategy.mjs` and `node --check src/provider-registry.mjs` — clean.
- `node --test test/env-default-flags.test.mjs` — pass (4/4; includes the save-rejection, env.sh left-out, login-file and closing-brace tests).
- `npm test` — **1440/1440 pass, 0 fail, 0 skipped, 0 cancelled** (matches the implementer's count).
- Probes (read-only POC scripts under /tmp, now removed): (1) escaping round-trip exactness through bash sourcing; (2) export-name injection from a hand-edited providers.json into env.sh with sourcing execution confirmed, and the login files confirmed clean.

## Areas not verified

- `/usr/local/bin/agent-dispatch` itself (outside the repo) was not read; the unquoted-expansion behavior behind note N1 is taken from the repo's documented comments.
- Interactive-shell behaviors (`!` history expansion) in env.sh were not tested; the dispatcher sources it non-interactively where history expansion is off.
- The `keyValue` path of `providerEnv` (an in-memory literal key) is never passed by `providerEnvExports`, so it cannot reach env.sh — verified by reading the single call site, not by execution.
- Other agents' own config files (codex `config.toml`, goose `config.yaml`, pi `settings.json`) receive unescaped model values by design; TOML/YAML/JSON injection there is outside this brief's sourced-file/eval scope and was not audited.

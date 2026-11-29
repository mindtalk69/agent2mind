# Independent review: env-shell-safe round 4 (opencode)

- Date: 2026-11-29
- Reviewer: opencode/glm-5.3-flash
- Type: independent read-only review of the round-4 fix on branch `agent/claude/env-shell-safe`. No implementation file was changed; only this report and its verdict JSON were written. No server was started (7317/7417 untouched); no external network.
- Base: `a27f11c` (main). Head: `64613c6` (`env guard r4: unforgeable vault reference, env name re-check, docs`).
- Diff: `git diff a27f11c 64613c6` in full — 6 files, +143/−12: `src/strategy.mjs`, `src/provider-registry.mjs`, `test/env-default-flags.test.mjs`, `test/provider-registry.test.mjs`, `README.md`, `GUIDE.md`. `git diff --check` clean. Brief: `tasks/claude-env-shell-safe.md` (read from `main`). Guideline: `.agents/skills/karpathy-guidelines/SKILL.md`.
- Round context: r1 `408318a` (codebuddy rejected B1/B2), r2 `7e28a1d` (codebuddy B1/B2 fixed), r3 `edb1bb3` (kimi rejected r3-B1 exact-reference forgery + N1 docs; opencode r3 accept-with-B1 env-name), r4 `64613c6` (this head). Implementer reports 1441/1441.

## Verdict

**ACCEPT.** Every prior finding from every earlier round is closed and re-verified below. The r4 changes themselves are sound: the vault reference is now unforgeable (random per-call marker), the export *name* is re-checked at generation time, and the docs were updated. Hunting found no remaining path by which a strategy or provider-catalog value — dashboard-saved or hand-edited — reaches `env.sh`, `~/.profile`, `~/.bashrc` or an eval unescaped. Three notes remain; none blocks.

## Prior findings, re-verified against 64613c6

- **codebuddy r1 B1 (unsafe muse flags into `~/.profile`/`~/.bashrc`) — closed.** `buildPlan` gates the `MUSE_FLAGS` write on `!shellUnsafe(compose(a))` (`src/strategy.mjs:611-613`); the regression test drives `buildPlan` in a subprocess and asserts the unsafe flags reach neither login file while a safe value still does. Probe confirms: unsafe muse flags appear in neither dotfile.
- **codebuddy r1 B2 (`effort`/`modelFlag` unvalidated) — closed.** `validateStrategy` now checks `model`, `modelFlag`, `effort`, `baseFlags`, `extraFlags` — every field `compose()` folds in (`src/strategy.mjs:169-171`) — with save-rejection tests for each.
- **kimi r1 B1 (any `$(` prefix trusted as a vault reference) — closed.** `envLine` now trusts only a byte-exact match against the marker-built reference (`src/provider-registry.mjs:477-479`); every other value, whatever its prefix, is escaped.
- **kimi r1 B2 (catalog deployment starting with `$(` executed at source time) — closed.** Escaped like any value; the r4-added registry test sources the generated file and proves the marker file is never created.
- **kimi r1 N1 (unquoted `}` corrupts `${X-default}`) — closed.** `}` is in `SHELL_UNSAFE` (`src/strategy.mjs:153`); save rejects it (test) and a hand-edited value is left out with a comment.
- **kimi r3 B1 (catalog value equal to the exact vault reference read the credential into a non-credential variable) — closed by r4.** The adapter now receives a random per-call marker (`a2m-key-${randomUUID()}`, `src/provider-registry.mjs:497`) in place of the vault path; `envLine` emits the real reference only when the value equals `$(cat "<marker>" 2>/dev/null)` exactly. A catalog value cannot predict the UUID. Probe: a deployment/providerModels value set to the *entire old-style* reference `$(cat "<stateDir>/providers/azure-foundry.key" 2>/dev/null)` came out escaped (`export AZURE_FOUNDRY_MODEL="\$(cat \"…\" 2>/dev/null)"`); sourcing set the model variable to the literal string and the secret appeared only in `AZURE_FOUNDRY_API_KEY`. Regression test `a catalog value equal to the vault reference is escaped, not trusted` covers the leak direction.
- **opencode r3 B1 (hand-edited `auth.envKey` reaching the export-name position) — closed by r4.** `envLine` returns `null` unless the name matches `ENV_NAME` (`/^[A-Z_][A-Z0-9_]*$/`, `src/provider-registry.mjs:471-476`), and `providerEnvExports` skips null lines (`:502-503`). Probe: `envKey: 'A$(touch …)'` from a hand-edited providers.json produced no export line and the marker file was never created; a lowercase name is fail-safe skipped the same way.
- **kimi r3 N1 (undocumented operator-visible behavior) — closed by r4.** `README.md` (Apply section) and `GUIDE.md` (env.sh section) now state the rejected characters and the fail-safe omission for `env.sh`, `~/.profile` and `~/.bashrc`.
- **codebuddy r1 N2 (stale `/tmp/a2m-pwned` marker could fail the test spuriously) — closed.** The test now removes the marker at start (`test/env-default-flags.test.mjs:56`).
- **codebuddy r1 N1 (redundant newline check produces duplicate errors) — still present, cosmetic, unchanged** (`src/strategy.mjs:164-166` vs the `shellUnsafe` pass); accepted in earlier rounds, no action needed.

## Escaping and sinks — hunted independently

- **Escaping order and round-trip.** `envLine` escapes backslash first, then `"`, `$`, backtick (`src/provider-registry.mjs:480-482`) — correct for bash double quotes. Probe: a deployment value packing `$(touch …)`, backtick, `"`, `\` and `}` survived sourcing **byte-identical**, no marker file created. The providerModels branch of `validateStrategy` shares `shellUnsafe` (`:174`).
- **The one trusted string is safe by construction.** The marker is `randomUUID()` (no shell metacharacters), never persisted, generated fresh per `providerEnvExports` call; the emitted `keyFile` comes from `providerKeyFile(providerId(id))`, where the id must match `ID_RE` (`^[a-z][a-z0-9-]{1,31}$`) — no `"`/`$`/backtick/`\`/path separators. `stateDir` comes from the caller, never from providers.json.
- **Functional check, not just safety.** A normal api-key provider still emits a working reference: sourcing set `AZURE_FOUNDRY_API_KEY` to the real vault contents and `AZURE_FOUNDRY_MODEL` to the plain model value. Azure-cli providers pass `keyFile: ''` → no key line, and the marker guard requires both fields truthy, so nothing coincidental is trusted.
- **Adapter template exactness.** All five `$(cat "${keyFile}" 2>/dev/null)` sites in `src/provider-adapters.mjs` (388, 397, 411, 419, 425) use the identical template the marker check compares against — no adapter can accidentally fall back to the escaped (dead) form.
- **All sinks traced.** `envFileContent`: agent lines gated by `shellUnsafe` on the composed value, provider lines escaped/validated, OPENROUTER/AA lines static, Preserved block is pre-existing operator content. `buildPlan`: muse gate + provider loop whose line regex `^export ([A-Z][A-Z0-9_]*)="(.*)"$` gates names before `queueDot`/`replaceOrAppend`. `server.mjs:1379-1381` fresh-account dotfile template is static. `planProviders` targets write TOML/YAML/JSON, not shell. `bin/agent-project` passes values through a spawn env object. No `eval` of strategy/provider data exists (`server.mjs:196` Worker evaluates a static template with `HEALTH_URL` only).
- **Save path wired.** `POST /api/strategy` runs `validateStrategy` (`src/server.mjs:714`); the committed `data/strategy.json` (15 agents) validates with zero errors, so no current operator value is stranded by the new guard.

## Findings

### N1 — note — `src/strategy.mjs:150` — glob metacharacters still pass the guard while the dispatcher expands the flags unquoted

Carried from opencode r3 N1 (unchanged in r4). `SHELL_UNSAFE = /[$`"\\}\r\n]/` does not reject `*`, `?` or `[`, and the repo's own comment (`src/strategy.mjs:123-125`) says the dispatcher expands the flags variable unquoted. Scenario: a dashboard-saved `extraFlags: '--x *'` globs against the dispatcher's cwd at dispatch time — wrong argv for the agent, no code execution, and the behavior predates this brief. Worth folding into the guard only if the dispatcher cannot be made to quote-expand.

### N2 — note — `src/strategy.mjs:174,319` — operator-facing rejection messages omit `}`

`SHELL_UNSAFE` rejects `}` (line 153, correctly), but the `providerModels` error text says "must be one token without $, `, \" or \\" and the `envFileContent` left-out comment says "contains $, `, \" or \\" — neither names `}`. A `}`-only value is refused with a message that does not explain why. Cosmetic; the rejection itself is correct and tested.

### N3 — note — `docs/HANDOFF.md` — round entry not added in the branch

README/GUIDE (the parts kimi r3 N1 asked for) are updated; `docs/HANDOFF.md` is not touched in this diff. Previous rounds' HANDOFF entries were added at merge/PRD-log time (e.g. commit `42f06ea`, `7d04e2c` pattern), so this looks like merge-time work, but AGENTS.md's "keep the docs honest" rule lists HANDOFF for behavior changes — the merge should append the r4 entry.

## Checks performed

- Read `main:tasks/claude-env-shell-safe.md`; inspected the full diff `a27f11c..64613c6` (6 files, +143/−12); `git diff --check` passed; only the two review files were written.
- `node --check src/strategy.mjs` and `node --check src/provider-registry.mjs` — clean.
- `node --test test/env-default-flags.test.mjs` — **6/6 pass** (save rejections, env.sh left-out + real sourcing, login-file gate, closing brace, provider `$(` escaping, exact-reference forgery).
- `npm test` — **1441/1441 pass, 0 fail, 0 skipped, 0 cancelled** (46 s), matching the implementer's count.
- Independent probes in a fully isolated temp environment (`HOME`, `AGENT2MIND_STATE`, `AGENT2MIND_DATA`, `AGENT2MIND_PROVIDERS` redirected; bash sourced generated strings only): forgery of the exact old-style reference (escaped, secret confined to the key variable, sourcing status 0); evil `envKey` name (no line, no execution); unsafe muse flags (absent from env.sh and both dotfile changes); byte-identical round-trip of a value containing `$(`, backtick, `"`, `\`, `}`; functional key-reference read-through; lowercase name fail-safe.
- Re-validated the committed `data/strategy.json` (15 agents) against the new `validateStrategy` — zero errors.
- Traced every shell sink listed above; checked `ENV_NAME`, `ID_RE`, `providerId`, `keyRef`, and all five adapter `$(cat …)` templates.
- Verified save-path wiring (`src/server.mjs:714`) and that the two new tests execute the generated files with bash rather than asserting on strings only.

## Areas not verified

- `/usr/local/bin/agent-dispatch` itself is outside the repo; the unquoted-expansion premise of N1 comes from the repo's documented comments, not a dispatcher run. No real Apply was performed; login files were exercised only as generated plan content and temp-file sourcing.
- Interactive-shell behaviors (`!` history expansion) were not tested; the dispatcher sources env.sh non-interactively where history expansion is off.
- Codex/Goose/Pi/OpenCode/Cline native config files (TOML/YAML/JSON) receive model values unescaped by design; injection there is outside this brief's sourced-file/eval scope and was not audited.
- The `keyValue` in-memory path of `providerEnv` is never passed by `providerEnvExports` (verified by reading the single call site, not by execution).

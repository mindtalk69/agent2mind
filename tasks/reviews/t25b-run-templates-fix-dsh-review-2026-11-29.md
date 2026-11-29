# Independent review: t25b-run-templates-fix (codex `cddc525` vs base `408318a`)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `t25b-run-templates-fix` (briefs `tasks/agent-codex-t25b-run-templates.md` and `tasks/agent-codex-t25b-run-templates-fix.md`, both committed on main)
- **Base:** `408318a` (`env.sh: reject shell metacharacters in agent flags and models`; the T25b base / env-guard r1)
- **Head:** `cddc525` (`agent(codex): agent/codex/t25b-run-templates-fix`)
- **Verdict:** **ACCEPT** — no blocking findings. The fix round does what the fix brief asks: an unreadable dispatcher no longer makes every agent non-dispatchable; the scan keeps the registry value and reports `dispatchVia: 'unknown'`, verify warns instead of failing, and the full suite is green. Five non-blocking notes remain (verify's generic pass is deliberately wiring-only; the brief-mandated token regex cannot express leading-dash options; the `--agent generic` tool is T25a and is absent from this head; a live check on a branch-only agent records a failed test; `load()` now accepts an empty roster).

Read-only review. Only the two report files were written; no implementation file was touched, no server was started on 7317/7417, and no external network or live model was used.

## Context

T25b makes agent2mind generate and check `A2M_RUN_<ID>` run templates for CLIs that have no built-in dispatcher branch. The fix round was triggered because `src/scan.mjs` treated an unreadable dispatcher (`AGENT2MIND_DISPATCH` pointing at a missing file) as "no agent has a branch" and flipped every agent to `dispatchable: false`, which broke five existing tests (e.g. `test/lane-reverify.test.mjs`). The 2026-11-29 decision is: when the dispatcher text cannot be read (null/empty), the scan does not know — keep `def.dispatchable !== false` and set `dispatchVia: 'unknown'`; only a dispatcher that *was* read and lacks a branch/template may mark an agent non-dispatchable; the same rule in `src/verify.mjs` makes a missing dispatcher a warning, not a failure.

The branch under review is the T25b work (`b14b6f3`) plus its fix round (`cddc525`); the review base is the T25b base `408318a`.

## Diff and brief compliance

- `git diff --stat 408318a cddc525` = **9 files, +488/−59**: `GUIDE.md`, `README.md`, `src/agents.mjs`, `src/headless.mjs`, `src/scan.mjs`, `src/server.mjs`, `src/strategy.mjs`, `src/verify.mjs`, `test/run-template.test.mjs`. All are inside the T25b brief's `Files:` allowlist; no new dependency, no secret.
- `git diff --stat b14b6f3 cddc525` = **3 files, +33/−3**: `src/scan.mjs` (+4/−2), `src/verify.mjs` (+3/−1), `test/run-template.test.mjs` (+26). The five failing tests were **not** edited.
- Fix mechanics, matching the fix brief:
  - `src/scan.mjs:527-541`: `dispatchSupported = def.dispatchable !== false`; when the dispatcher text is falsy, `dispatchVia = 'unknown'` and `dispatchable` falls back to `dispatchSupported`; only a read dispatcher enters the branch/template test. The `template`/`generic`/`test.ok` rule is unchanged.
  - `src/verify.mjs:212-214`: `dispatcher == null && !dispatchRaw` pushes `warn('dispatcher', …)` instead of the old fail. An explicitly supplied empty fragment still fails, preserving `test/verify.test.mjs:44`.
  - `test/run-template.test.mjs:70-92`: a missing and an empty dispatcher both keep the manual agent's registry value (`true`) and the disabled agent's `false`, with `dispatchVia: 'unknown'`; verify on a missing dispatcher is a warn and `ok: true`.
- T25b acceptance points are met: `addAgent` validates `headless.run` (1-8 argv tokens, `run[0] === bin`, rejects `$(x)`/`;`/wrong-bin/non-string/9 tokens) and backs up `agents.json` (mode-600 neighbouring file, prior bytes); `envFileContent` writes `export A2M_RUN_KILOCODE="${A2M_RUN_KILOCODE-kilocode run --auto}"`, omits the codex branch, a disabled agent and an unsafe hand-edited template, and drops stale managed `A2M_RUN_*` while preserving `OPERATOR_TOKEN`; `dispatcherBranches` on the real dispatcher lists codex/copilot with `generic:false`, and is generic-true on text containing `run_template()`; scan requires `branch` or `generic + template + test.ok`; verify's live path and the server `{live:true}` recording behave as specified; README/GUIDE document the flow.
- `runEnvVar(id)` equals the T25a dispatcher's `tr 'a-z-' 'A-Z_'` mapping for every sampled id (`kilocode`, `codex`, `opencode`, `minimax-code`, `dsh`, `qwen3`, `foo_bar`, `codebuddy`): 0 mismatches. `addAgent`'s id regex `^[a-z][a-z0-9_-]{1,24}$` is exactly the T25a helper's regex.

## Findings

### N1 — note — Verify's generic-template pass is wiring-only and deliberately ignores a roster disable

**File:** `src/verify.mjs:227`

**Scenario.** Register `kilocode` with a run template, set `dispatchable: false` in the registry, and give verify a dispatcher that contains `run_template()`. `scanAgents()` correctly keeps `dispatchable: false`, but `verifyAgent()` takes `else if (generic && run)` and reports the dispatcher check as **pass** ("agent-dispatch can run A2M_RUN_KILOCODE from env.sh"). A branch agent with the same roster disable fails at `src/verify.mjs:225-226` ("marked dispatch unsupported in the roster"). This asymmetry is defensible: a template agent has `a.dispatchable === false` in the normal pre-live state, so the generic pass must not gate on it. The wording could still avoid implying the agent is dispatchable when the roster disables it, or the check could read registry support separately. Non-blocking; scan remains authoritative.

### N2 — note — the brief-mandated token regex cannot express a leading-dash option

**File:** `src/agents.mjs:90`

**Scenario.** `POST /api/agents` with `{"id":"demo","bin":"demo","headless":{"run":["demo","run","--yes"]}}` throws `headless.run must contain 1-8 safe argv tokens starting with bin`, because the regex requires an alphanumeric first character. A new CLI whose non-interactive flag must sit between the subcommand and the prompt therefore cannot be registered with its real argv; the curated `HEADLESS.kilocode` template works only because it lives in code and bypasses `addAgent`. The README documents the workaround ("Put CLI options in the agent's strategy flags", `README.md:520`), and the regex is exactly the fix brief's, so this is not a deviation — flag it for the operator if a future CLI needs a fixed leading-dash token in `run`.

### N3 — note — the `--agent generic` command that Verify and the docs print is T25a, not present on this head

**File:** `src/verify.mjs:67` (also `tools/patch-dispatcher.mjs:40`, `README.md:528`, `GUIDE.md:259`)

**Scenario.** On this worktree, `node tools/patch-dispatcher.mjs --agent generic --out /tmp/agent-dispatch.new` prints `patch-dispatcher: unknown --agent 'generic' (kimi or cline)` and exits 2; the file's `--agent` validator only accepts `kimi|cline`. The T25a branch (`a8fb620`, a sibling from `a27f11c`, not an ancestor of this head) adds the generic patch. The T25b brief explicitly delegates that tool to T25a, so this is a merge-order/integration dependency, not a T25b code defect: the docs/Verify step become executable only after T25a lands. T25a is currently rejected by its own review (its patched `run_template` is not exported to the child shell), so the end-to-end generic path is not yet proven either.

### N4 — note — a live check on a branch-only agent records a failed test

**File:** `src/verify.mjs:121` (recording at `src/server.mjs:1232`)

**Scenario.** `POST /api/agents/codex/verify` with `{"live":true}` on a codex roster entry: `liveCheck()` receives `run = null` (HEADLESS has no codex template) and returns `fail('live', …, 'no run template is configured')`; the server records `headless.test = { ok: false, at, output: 'no run template is configured' }` on codex. Codex stays dispatchable via its built-in branch (scan ignores `test` when a branch exists), so there is no functional break, but a working agent's roster entry now carries a failed test. The live check is only meaningful for template agents; the dashboard's normal Verify button sends `{}` (`public/app.js:10432`), so this needs an explicit `{live:true}` request. Non-blocking; consider skipping recording when no template exists or reporting "not applicable".

### N5 — note — `load()` now accepts an empty roster (out-of-brief behavior change)

**File:** `src/agents.mjs:43`

**Scenario.** A `data/agents.json` of `{"agents":[]}` (e.g. after removing the last agent) now yields a roster with zero agents on restart; before this branch, `json.agents.length` was required and the defaults were reseeded. This is arguably the more correct behavior and is not required by T25b. It is a one-line, untested change outside the brief's stated asks; the atomic temp+rename in the same `write()` is justified by the new live worker reading the registry, but the empty-array change is separate. Non-blocking; keep it only if the operator wants that behavior.

## Checks performed

- `git diff 408318a cddc525` in full; `git diff b14b6f3 cddc525` in full; `git diff --check 408318a cddc525` clean.
- `node --check` on all six changed JS modules (`src/headless.mjs`, `src/agents.mjs`, `src/strategy.mjs`, `src/scan.mjs`, `src/verify.mjs`, `src/server.mjs`) and on `test/run-template.test.mjs`: all pass.
- `node --test test/lane-reverify.test.mjs test/run-template.test.mjs` (the fix brief's How to verify): **15/15 pass** (6 + 9).
- `node --test test/run-template.test.mjs test/env-default-flags.test.mjs` (the T25b brief's How to verify): **13/13 pass** (9 + 4).
- `npm test`: **1446 tests, 1446 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo, exit 0** — matches the implementer's 1446/1446 claim.
- `git status --short data/` prints nothing; the only worktree changes are the two untracked review files.
- `dispatcherBranches` on the real `/usr/local/bin/agent-dispatch`: ids include `codex` and `copilot` (15 ids total), `generic:false`; the test's conditional real-file assertion exercised the same path.
- `runEnvVar` vs T25a's `tr 'a-z-' 'A-Z_'`: 8/8 sampled ids match; `addAgent`'s id constraint matches the T25a helper's `^[a-z][a-z0-9_-]{1,24}$`.
- `addAgent`: rejects `['demo','$(x)']`, `['demo','run;']`, `['other','run']`, `[]`, `'demo run'`, `['demo',1]`, 9 tokens; accepts `['demo','run','provider/model']`; writes a neighbouring `agents.json.agent2mind.bak.*` with the prior bytes and mode `0600`; `headless.test` supplied by the caller is dropped.
- `envFileContent`: the exact `export A2M_RUN_KILOCODE="${A2M_RUN_KILOCODE-kilocode run --auto}"` line; no `A2M_RUN_CODEX`; no line for a disabled agent; a hand-edited `['demo','$(x)']` becomes a `# A2M_RUN_DEMO left out:` comment; stale `A2M_RUN_*` is dropped; `OPERATOR_TOKEN` preserved.
- Scan dispatchability: readable branch → `branch`/true; generic + template + `test.ok` → `template`/true; no `test.ok` → `null`/false; missing and empty dispatcher → registry value + `unknown` (manual true, disabled false); recorded output truncates at 200 chars.
- Verify: missing dispatcher file → `warn` dispatcher and `ok:true`; template present but no generic → `fail` plus the `node tools/patch-dispatcher.mjs --agent generic` step and no `sudoedit`; generic + template → pass naming `A2M_RUN_KILOCODE`.
- Live path: injected `runLive` receives argv `['run','--auto','--model','vendor/model','--quiet','Reply with exactly: OK']` and options `{cwd:<mkdtemp>, timeout:120000, stdio:['ignore','pipe','pipe'], encoding:'utf8'}`; the temp dir is empty during the call and removed after both success and throw; the default runner is `execFileSync` (no shell); a yielding runner returns pass, a throwing runner and a non-OK output return fail.
- Server: `{}` body → no `live` check and no registry write; `{live:true}` → live pass, `headless.test = {ok:true, at, output:'OK\n'}`, cache reset, scan shows `dispatchVia:'template'`; a failing binary records `ok:false` and scan returns `dispatchable:false`.
- No live model calls: every live path in the tests injects `runLive` or uses the local shell fixture; the only default `execFileSync` is the production path.
- AGENTS.md rule 10 / karpathy-guidelines: read the whole diff against think-first, simplicity, surgical changes and verify-step. The fix is small and targeted; no new abstraction, no new dependency, no secret. The one out-of-brief behavior change is N5.

## Unverified

- End-to-end installation of the T25a generic dispatcher and a real dispatch: T25a is a sibling, not an ancestor of this head, and its own review found a blocking export defect (`run_template` is not exported to the child shell). The static `generic` detection, the `A2M_RUN_<ID>` naming and the live CLI check are verified, but the full "generic + template + passing live test ⇒ a real dispatch starts" claim cannot be proven from this branch alone.
- A real live model call: none was made (no network, no live model calls in tests, per the brief).
- Real kilocode 7.8.40 behavior beyond the curated `HEADLESS` contract and the test fixture; the live invocation shape was checked with an injected runner and a local shell fixture, not the vendor binary.
- The dashboard/UI path for a live Verify: the normal button sends `{}` (`public/app.js:10432`), so only the API/test path for `{live:true}` was exercised.
- The effect of the generated `A2M_RUN_*` line when the real env.sh is sourced under `set -u` / the dispatcher's word splitting: checked as text and against T25a's mapping, not executed against the installed dispatcher.

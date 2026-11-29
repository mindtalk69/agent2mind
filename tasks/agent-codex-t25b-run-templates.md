# Task: T25b - agents without a dispatcher branch: run template, env.sh export, honest `dispatchable`, live test

Type: core

## Goal
Decision 2026-11-29 (operator): adding a CLI must not need a root edit per agent. T25a (parallel task) adds one
generic dispatcher fallback that runs `A2M_RUN_<ID>` from env.sh. This task makes agent2mind produce and check
that template. Base includes 408318a (`shellUnsafe` + `validateStrategy` guard in src/strategy.mjs; reuse it).

Trigger: kilocode was added from the dashboard. data/agents.json says `dispatchable: true` only because
`src/scan.mjs` ~line 522 uses `def.dispatchable !== false`; the shared dispatcher has no kilocode branch, so a
dispatch would fail. Verified by hand 2026-11-29: `kilocode run --auto "Reply with exactly: OK"` prints OK (exit 0,
kilo 7.8.40; `--auto` = auto-approve permissions; `-m/--model provider/model`).

1. **Contract.** `src/headless.mjs`: add `kilocode: { helpArgs: ['run', '--help'], required: ['--auto'],
   command: 'kilocode run --auto "$prompt"', run: ['kilocode', 'run', '--auto'], docs: 'kilo run --help (7.8.40)' }`.
   `run` = argv prefix before the flags and the prompt. Only agents without a built-in branch need `run`.
2. **Registry.** `src/agents.mjs` `addAgent`: accept `spec.headless` only when it is an object; if it has `run`, it
   must be an array of 1-8 strings each matching `/^[A-Za-z0-9][A-Za-z0-9._@+=:\/,-]*$/` with `run[0] === bin`,
   else throw. `write()` must call `backupFile(REG)` from src/backup.mjs first (review gate: existing writes backed
   up). Add `export function recordHeadlessTest(id, { ok, at, output })` storing
   `headless.test = { ok, at, output: <first 200 chars> }` on that agent (backup + write).
   Run template resolution (one helper, exported, used everywhere): `runTemplate(agent)` →
   `agent.headless?.run || HEADLESS[agent.id]?.run || null`.
3. **env.sh.** `src/strategy.mjs` `envFileContent` only: for every enabled strategy agent whose registry entry has
   a run template and NO built-in dispatcher branch, add `export A2M_RUN_<ID>="${A2M_RUN_<ID>-<run tokens joined
   by one space>}"` where `<ID>` = `envVar(id)` without the `_FLAGS` suffix (so `kilocode` → `A2M_RUN_KILOCODE`).
   These variables are managed (rewritten, never preserved); run the value through `shellUnsafe` as well and
   leave it out with a comment if unsafe (same pattern as the flags line).
4. **Built-in branch detection.** One exported function in `src/scan.mjs`, `dispatcherBranches(raw)` → `{ ids:
   Set<string>, generic: boolean }`: ids = the names in the `cmd_run` whitelist line
   `case $agent in codex|opencode|...) ;;` (fallback: `^\s*<id>\)` branch lines inside `run_agent`), generic =
   the text contains `run_template()` (T25a). Read the dispatcher from `P.DISPATCH`.
5. **Honest `dispatchable`** (scan.mjs ~line 522): `def.dispatchable === false` → false; built-in branch → true;
   else true only when `generic` && `runTemplate(def)` && `def.headless?.test?.ok === true`; otherwise false.
   Also expose `runTemplate` and `dispatchVia: 'branch' | 'template' | null` on the scanned agent.
6. **Verify.** `src/verify.mjs`: when there is no built-in branch, the dispatcher check passes if generic +
   template exist (message names `A2M_RUN_<ID>`); if the template exists but the dispatcher lacks the generic
   branch, the step shows the one-time command
   `node tools/patch-dispatcher.mjs --agent generic --out ~/agent-dispatch.new` plus the existing sudo
   install lines (no per-agent `sudoedit`). Live test: `verifyAgent(..., { live: true, runLive })` where the default
   `runLive` = `execFileSync(run[0], [...run.slice(1), ...<composed flags of the strategy agent split on
   whitespace>, 'Reply with exactly: OK'], { cwd: <fresh mkdtemp>, timeout: 120000, stdio: ['ignore','pipe','pipe'],
   encoding: 'utf8' })` (no shell; remove the temp dir after); pass = exit 0 and stdout contains `OK`. Result is a
   `live` check.
7. **API.** `src/server.mjs` `POST /api/agents/:id/verify`: body `{ live: true }` runs the live test and then
   `recordHeadlessTest(id, ...)`; without `live` behavior is unchanged. Clear the scan cache after recording.
8. **Docs.** README.md and GUIDE.md: "Adding an agent without a dispatcher branch" - run template, the one-time
   generic patch, Verify with live test → dispatchable.

Files:
- src/headless.mjs
- src/agents.mjs
- src/strategy.mjs
- src/scan.mjs
- src/verify.mjs
- src/server.mjs
- README.md
- GUIDE.md
- test/run-template.test.mjs (new file)

## Scope
- Out of scope - do NOT touch: public/ (the Test button comes later, after the current Settings work),
  src/dispatch-patch.mjs and tools/ (T25a), /usr/local/bin/agent-dispatch, the real data/ and env.sh
  (tests use temp HOME/AGENT2MIND_STATE and inject the dispatcher text and `runLive`).

## Acceptance criteria
- [ ] test/run-template.test.mjs: addAgent rejects a run template with `$(x)`, `;`, or `run[0] !== bin`, and backs
      up agents.json (mode 600 file next to it); envFileContent writes `A2M_RUN_KILOCODE` for kilocode and none for
      codex (built-in branch); `dispatcherBranches` on the real dispatcher text lists codex and copilot, generic
      false; on text containing `run_template()` generic true; `dispatchable` false for kilocode without a passing
      test, true with generic + template + `test.ok`; verifyAgent live with an injected `runLive` that returns
      `OK` → live pass, with one that throws → live fail; the server verify endpoint `{ live: true }` records the
      test (spawn server on a spare port with `A2M_FLEET_AUDIT: 'off'` and temp state, or call the handler).
- [ ] Existing tests green; `npm test` green; `node --check` on changed JS.

## How to verify
```bash
for f in src/headless.mjs src/agents.mjs src/strategy.mjs src/scan.mjs src/verify.mjs src/server.mjs; do node --check $f; done
node --test test/run-template.test.mjs test/env-default-flags.test.mjs
npm test
git status --short data/   # must print nothing
```

## Constraints
No new dependencies. Do not start servers on 7317/7417. No live model calls in tests. Follow
`.agents/skills/karpathy-guidelines/SKILL.md`. Budget: project default. Reviewers: dsh + codebuddy.

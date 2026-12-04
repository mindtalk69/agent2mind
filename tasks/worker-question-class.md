# Task: WQ1 — a worker that stops to ask is a question for the Orchestrator, not an unknown failure

Type: core

## Goal
On 2026-12-04 CP2 rev 1 (`asm-completion-orphaned-runs-0ebb7775540fe384`) ended like this:
`.agent-status` `state=done exit=0 commits=0`. The end of `.agent.log` was codex's last message:

> CP2 is blocked by the file allowlist. … requires a change to src/completion.mjs … I stopped as instructed. The
> worktree is unchanged, and I did not run tests. May I add `src/completion.mjs` to the allowlist …?

Briefs tell workers to stop and ask when they hit a scope limit, and the worker did exactly that. Hermes then:
1. took the run to `api.failure` (done + exit 0 but no commits is not a success, src/assessment.mjs ~2045);
2. got `class: 'unknown'` from `classifyFailure` (src/delegation.mjs ~689), because no rule matches a question;
3. took the `unknown` route in `recoveryForFailure` (~748). The project default is `RECOVERY_DEFAULTS.unknown =
   'reassign'`, so it recommended "reassign -> qwen". With recovery budget left, it can also reassign
   automatically. The question is lost, and a different agent gets a task whose real blocker is the brief.

Files:
- src/delegation.mjs
- src/notices.mjs
- test/delegation.test.mjs
- test/notices.test.mjs

## Classification and review
- Incorrect-result impact: high. Recovery routing can redispatch work automatically. Two independent reviewers.
- Base: main.

## Scope
1. **New class `question` in `classifyFailure`.** It applies only when `exitCode === 0` and `commits === 0` (both
   exactly; `null` or unknown does not count). Look only at the worker's **final message**: the last 40 lines of
   `log` after dropping blank lines, `hook: …` lines, `tokens used` and lines that are only a number. The class
   is `question` when that block contains either:
   - a line whose trimmed text ends with `?`, outside a fenced code block and not starting with `>`; or
   - a stop phrase (case-insensitive, word-bounded): `may i`, `should i`, `do you want me to`,
     `please confirm`, `i stopped`, `stopped as instructed`, `blocked by the file allowlist`,
     `outside (the )?(allowed )?files`, `awaiting (your )?(answer|decision|confirmation)`.

   Return `{ class: 'question', signal: <the question>, question: <the question>, exitCode, commits }`. `question`
   is the last line ending with `?` in that block, or else the line with the first stop phrase, trimmed to 400
   characters. Check this **before** the log pattern rules and the exit-code rules, but only under the
   exit 0 / commits 0 precondition. Any non-zero exit, or any commit, keeps today's classification.
2. **Route.** `recoveryForFailure` with `class: 'question'` returns `{ route: 'orchestrator', why: 'the worker
   stopped to ask: "<question>"; answer it in a revised brief for the same worker' }`. This holds whatever the
   `unknown` policy is. Never route it to `same` or `other`.
3. **Notice.** `src/notices.mjs` (~38) gets `case 'question'`, giving a notice titled
   `${name} has a question about ${task}` with severity `medium`. Use the same notice shape as the neighbouring
   cases; check how `failed(...)` builds one and keep the fields consistent.
4. `src/assessment.mjs` needs no change. The hold summary at ~1822 already prints `returned to the orchestrator
   (<why>)`, which now carries the question. Confirm this in a test with `classifyFailure` + `recoveryForFailure`
   only. If you find an assessment change is required, stop and report instead: it is not in Files.

## Acceptance criteria (each a test)
- [ ] The CP2 rev 1 log tail above (copy the last ~25 lines of `/home/orca/projects/.worktrees/agent2mind/agent-codex-completion-orphaned-runs/.agent.log` verbatim into a fixture; they sit between `hook:` lines and a `tokens used` /
      `99,257` footer as in the real log), exit 0, commits 0 → `class: 'question'`, and `question` contains
      "May I add".
- [ ] Same text with exit 1 → not `question` (today's class).
- [ ] Same text with commits 2 → not `question`.
- [ ] exit 0, commits 0, final message without `?` or a stop phrase → `unknown`, as today.
- [ ] A `?` that appears only in a fenced code block, or in a `>` quoted line, does not count.
- [ ] A `?` that appears only earlier in the log, before the last 40 meaningful lines, does not count.
- [ ] `recoveryForFailure({ class: 'question', question: 'x?' }, { unknown: 'reassign' })` → `route: 'orchestrator'`,
      and `why` contains `x?`.
- [ ] Notice for `question` has the title above.
- [ ] `npm test` green.

## How to verify
```bash
node --check src/delegation.mjs && node --check src/notices.mjs
node --test test/delegation.test.mjs test/notices.test.mjs
npm test
```

## Out of scope
- Live questions from remote runtimes (they already have `state: 'question'` and `recordRuntimeQuestion`).
- Answering the question automatically; ladder or health statistics.

## Recovery
- Budget: maxAttempts 1.

## Constraints
- No new dependencies. No changes outside Files.

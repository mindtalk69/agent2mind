# Task: CLI commands that do not need the machine scan skip it (T10a+ leftover)

Type: core

## Goal
`src/cli.mjs:56` runs `const scan = scanAll();` at module level for every command, so even `audit --json` style commands
or help pay a full synchronous machine scan. Make the scan lazy: computed once on first use.

Files:
- src/cli.mjs
- test/cli-lazy-scan.test.mjs (new file)

## Scope
- In scope:
  1. Replace the module-level `scan` with a memoised getter (e.g. `const getScan = () => (cached ??= scanAll())`) and use it
     at every current use of `scan` in cli.mjs. Behaviour and output of every command stay identical.
  2. Commands that never use the scan (check each: e.g. `hermes`, `claude-hooks`, `provider ...` subcommands that only read
     the vault metadata, `workplan`, help/unknown) must not call it.
- Out of scope - do NOT touch: other files; command output.

## Acceptance criteria
- [ ] Test: run `node src/cli.mjs <a command that needs no scan>` with an env that would make `scanAll` slow or throw
      (e.g. `AGENT2MIND_AGENT_HOME` pointing to an unreadable dir, or a preload that stubs scan to throw) and assert it
      succeeds; and that `node src/cli.mjs scan --json` still works. List in the report which commands use the scan.
- [ ] `npm test` green; `node --check src/cli.mjs`.

## How to verify
```bash
node --check src/cli.mjs
node --test test/cli-lazy-scan.test.mjs
npm test
```

## Constraints
No new dependencies. Follow `.agents/skills/karpathy-guidelines/SKILL.md`. Reviewers: dsh + codebuddy (muse if codebuddy is rate limited).

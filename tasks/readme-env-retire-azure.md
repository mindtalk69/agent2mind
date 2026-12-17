# Task: document that Apply retires stale shared Azure exports in env.sh

Type: docs

## Goal
Since `96fd75c5` (provider-azure-stale-shared-env-fix1) Apply drops two preserved `env.sh` lines when
pi is bound to a resource-keyed Azure Foundry provider, and masks a kept literal key in the preview.
The README says "a rewrite never silently deletes an operator-set export" (README.md, the `env.sh` item
under Apply, around line 275). That stays true for operator values but now has one named exception.
Document it so nobody is surprised when the Apply preview lists a removal.

Files:
- README.md

## Classification and review
- Required capabilities, tools, permissions and environment: docs only
- Skills to load: none
- Complexity and ambiguity: low
- Incorrect-result impact: low (wording; code untouched)
- Review depth: routine
- Independent reviewer: separate session, any assigned review lane except the implementer
- Base: main
- Head or immutable artifact: fill at review handoff

## Scope
- In scope: README.md, the numbered Apply list item 1 (`~/.config/agent2mind/env.sh`), and any
  provider section that already explains pi and Azure Foundry (add one sentence there only if such a
  section exists; do not invent a new section).
- Facts to state, exactly, and nothing more (verify each against `src/strategy.mjs` `envFileContent`,
  `src/provider-registry.mjs` `providerEnvExportInfo` and `src/provider-apply.mjs` `planEnvChange`):
  - A pi binding to an Azure Foundry provider whose endpoint names a resource (host ending `azure.com`)
    gets its own key variable `AZURE_OPENAI_API_KEY_<RESOURCE>` and the model flag
    `azure-<resource>/<model>`; it no longer exports the shared `AZURE_OPENAI_BASE_URL`.
  - When that binding is enabled, Apply removes a preserved `AZURE_OPENAI_BASE_URL` or
    `AZURE_OPENAI_API_KEY` line only when its value is exactly what an older Apply wrote (the provider's
    endpoint, or the vault key reference); an operator-edited value or a literal key is kept.
  - The Apply preview names each removed export and shows a kept `AZURE_OPENAI_API_KEY` value as
    `<redacted>`.
  - A line still rendered by another binding is not removed.
- Out of scope - do NOT touch: any other file, any code, tests, `AGENTS.md`, `CLAUDE.md`, generated blocks.

## Acceptance criteria
- [ ] The README states the four facts above, in the existing tone and list format, no new section
- [ ] The "never silently deletes" sentence is kept and qualified, not removed
- [ ] No claim that is not in the code: each fact matches the cited functions
- [ ] No other file changes; `git diff --stat` shows README.md only

## How to verify
```bash
git diff --stat main...HEAD
npm test
```

## Review evidence
- Actual test results: fill at handoff
- Reviewers check each stated fact against the cited code and report blocking findings, nonblocking suggestions, checks performed, and unverified areas. Do not modify implementation files.
- Every review also writes the structured verdict file `tasks/reviews/<name>.verdict.json`.

## Recovery
- Budget: project default from docs/agents/fleet.json policy.recovery
- Unknown cause with no commits: reassign (project default)

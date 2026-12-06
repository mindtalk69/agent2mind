# Task: find out which instruction file agy reads and how it pins a model per run

Type: research

## Goal
The per-project orchestrator plan (`tasks/per-project-orchestrator.plan.md`, task T0) may make agy
(Google Antigravity CLI, Gemini models) the orchestrator of a project. We need two facts, each with
a source:

1. Which project instruction file agy loads at session start: `AGENTS.md`, `GEMINI.md`, `.agy/…`,
   or something else, including precedence when several exist.
2. How a model is pinned for one run or one project: CLI flag, project config file or env var.

The answers decide whether the contract generator must write an extra file, and how the per-project
apply passes the model.

Files:
- docs/research/agy-instructions.md

## Classification and review
- Required capabilities, tools, permissions and environment: research. You may run `agy --help`,
  `agy --version` and read its installed files on this machine; no network writes; do not change any
  agy config.
- Complexity and ambiguity: low.
- Incorrect-result impact: low. The output is advisory input to T4 and T6, which re-verify.
- Review depth: routine.
- Independent reviewer: not required. The orchestrator reads the result.
- Base: main at the commit that adds this brief.

## Scope
- In scope:
  - local facts: `which agy`; `agy --help` and subcommand help; the installed package's
    docs or source (search for `AGENTS.md`, `GEMINI.md`, `instructions`, `model`);
  - existing repo notes: `src/agy.mjs`, `src/scan.mjs` (around `AGY_FLAGS`), `docs/` mentions of
    agy;
  - official docs on the web, cited by URL.
- Out of scope - do NOT touch: any file outside `docs/research/agy-instructions.md`; agy config;
  `~/.gemini`.

## Acceptance criteria
- [ ] The file answers both questions, each with a source: a command output excerpt, `file:line`,
      or a URL.
- [ ] Anything not provable is marked **unknown**, with what was tried.
- [ ] One closing paragraph: what T4 (apply) and T6 (contract block) should do.

## How to verify
```bash
test -s docs/research/agy-instructions.md && grep -qiE "AGENTS.md|GEMINI.md" docs/research/agy-instructions.md
```

## Recovery
- Budget: maxAttempts 1. Unknown cause with no commits: reassign.

## Constraints
- No code changes. If something is ambiguous, say so in the file.

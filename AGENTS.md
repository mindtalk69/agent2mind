# AGENTS.md — agent2mind

This repository is the fleet control panel: it observes the coding agents on this machine, explains
their failures, plans model/flag changes, and writes the result to the files the dispatcher reads.
It is a zero-dependency Node ≥ 20 ESM app; `public/` is the dashboard, `src/` is the engine.

## Start here

- `docs/HANDOFF.md` — current state, machine facts, and open items. Read it first.
- `docs/LLM-WIKI.md` — the LLM-wiki pattern and the key map this repo follows.
- `GUIDE.md` — one-page operator guide (run, dashboard, models, remote).
- `README.md` — the external surface: what it reads, writes, and how to run it.

## Commands

```bash
npm test                         # node:test suite (75 tests)
node src/cli.mjs scan            # agents: ready, model, health
node src/cli.mjs plan            # what Apply would change
node src/cli.mjs apply --yes     # write configs, with 600 backups
node src/cli.mjs context <proj>  # scan + lint a project's docs
node src/cli.mjs ladder <proj>   # compiled worker order per task type
node src/cli.mjs bootstrap <p>   # fill missing project docs (dry run; --yes writes)
```

## LLM Wiki keys

Source: <https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f>. The local digest is
`docs/LLM-WIKI.md`; generated project docs carry the same map.

| key | file | job |
|---|---|---|
| `schema` | `CLAUDE.md` / `AGENTS.md` | how to work; update when the workflow changes |
| `index` | `docs/agents/LADDER.md` | worker order per task type, with evidence (derived) |
| `log` | `tasks/ROUTING-LOG.md` | append-only history; wiki entries use `## [YYYY-MM-DD] <ingest\|query\|lint> \| <title>` |
| `glossary` | `CONTEXT.md` | the project's own words; do not invent them |

The codebase is the raw source: read it, never rewrite it to fit the docs. Wiki log entries are
ignored by `parseRoutingLog()`; dispatch rows keep `YYYY-MM-DD | agent | lane | files | result | note`.

## Architecture

- `src/server.mjs` — HTTP, token auth, routes, caches, static files.
- `src/scan.mjs` / `src/stack.mjs` — machine state, PATH, projects, stack detection.
- `src/discovery.mjs` — curated known-agent discovery; installed but unregistered candidates only.
- `src/orca-sync.mjs` — “Sync With Orca”: plan/apply symlinks for missing agent binaries.
- `src/capabilities.mjs` — live agent×model matrix + task recommendations for Hermes.
- `src/jev.mjs` / `mcp/capabilities.mjs` — JEV decision probability + capability MCP server.
- `src/strategy.mjs` — strategy, plan, apply, backups, export.
- `src/context.mjs` — project scan, `CLAUDE.md` / `AGENTS.md` / `CONTEXT.md` generation, doc lint.
- `src/ladder.mjs` — routing-log evidence → ordered rungs + `LADDER.md`.
- `src/scaffold.mjs` — new-project scaffolder and existing-project bootstrap.
- `src/cli.mjs` — the headless surface; `public/` — the dashboard.

## Rules

- **Zero runtime dependencies.** Do not add one for something Node already does.
- **Node ≥ 20, ESM.** Keep `.mjs` and `node:test` + `node:assert/strict`.
- **No invented data.** Parse real files; never guess a price, a model, or a history entry.
- **Writes get backups.** Existing targets are backed up with mode `600` via `src/backup.mjs`.
  Never write `/usr/local/bin/agent-dispatch`; propose the sudo command instead.
- **Tests before commit.** `npm test` must be green; add a regression test for each bug fix.
- **Keep the docs honest.** Behavior changes update `README.md`, `GUIDE.md`, `docs/HANDOFF.md`, and the
  generated templates in `src/context.mjs`.

## Worker protocol

1. Work only inside the files named in the brief or the task.
2. Run the checks yourself and report their real output.
3. If something is ambiguous, pick the simplest option and say so; do not widen scope.
4. Report what changed, the verification output, and anything the lead must decide.

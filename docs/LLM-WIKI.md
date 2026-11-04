---
key: llm-wiki
type: pattern
source: https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f
author: Andrej Karpathy
adopted: 2026-11-04
---

# LLM Wiki pattern

Canonical source: [karpathy/llm-wiki.md](https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f).
This page is the project's operational digest; the gist is the idea, this page is how agent2mind
instantiates it.

## Core idea

Do not re-derive knowledge from raw files on every question. Compile it once into a persistent,
interlinked set of markdown pages, then keep those pages current as sources change. The LLM owns the
wiki; the human owns sourcing and questions. The wiki is a compounding artifact, not a retrieval cache.

## Three layers

| layer | here | rule |
|---|---|---|
| raw sources | the repository, briefs, routing logs, session logs | immutable: read, never rewrite to fit the wiki |
| wiki | `docs/agents/LADDER.md`, this page, project docs | LLM writes and maintains it |
| schema | `CLAUDE.md` (lead) and `AGENTS.md` (worker) | says how to ingest, query, lint, and where the keys are |

## Keys

Stable keys let an agent find the right document without searching. The pattern's generic names are
`index.md` / `log.md`; here the keys resolve to the existing `docs/agents/LADDER.md` and
`tasks/ROUTING-LOG.md` so the dispatcher, gate and scanner keep their contracts. The key is the
interface; the filename is an implementation detail.

| key | file | job |
|---|---|---|
| `schema` | `CLAUDE.md` / `AGENTS.md` | workflow, scope rule, quality gate |
| `index` | `docs/agents/LADDER.md` | content-oriented catalog: worker order per task type, with evidence |
| `log` | `tasks/ROUTING-LOG.md` | chronological, append-only dispatch history |
| `glossary` | `CONTEXT.md` | the project's own language; never invented by a scan |
| `sources` | the repository | raw code, briefs, configs — never edited to fit the docs |

## Log entry key pattern

Every wiki-style log entry starts with a parseable key:

```text
## [YYYY-MM-DD] <ingest|query|lint> | <title>
```

That is deliberate: `grep '^## \[' tasks/ROUTING-LOG.md | tail -5` returns the last five entries
without a parser. Dispatch rows keep their existing column format:

```text
YYYY-MM-DD | agent | lane | files | result | note
```

Both formats can live in the same log: `parseRoutingLog()` only consumes date-leading rows, while the
`## [` entries are the human/LLM timeline.

## Operations

- **Ingest**: read a new source, write/update the relevant pages, update the index, append one `## [`
  entry to the log. One source may touch many pages.
- **Query**: read the index first, then the cited pages, then the raw source. File useful answers back
  as pages; do not leave them in chat history.
- **Lint**: check contradictions, stale claims, orphan pages, missing keys, and log/index drift.

The repo's `context` command is the lint operation for project docs: it checks promised paths, the
glossary, and whether the ladder is older than the log it was built from.

## How agent2mind applies it

`agent2mind` writes the schema and the index seed, never invents the glossary, and treats the routing
log as the chronological source. Generated `CLAUDE.md` and `AGENTS.md` carry the same key map so a
worker can start at `schema`, jump to `index`, then read the `log` — and only then touch the raw
codebase.

## What this page is not

It is not a license to rewrite the codebase into prose. The wiki summarizes and cross-references; the
repository remains the source of truth. If a page and the code disagree, the code wins and the page is
fixed.

# CLAUDE.md — agent2mind

Lead map for the fleet control panel. Read `AGENTS.md` for the worker protocol and
`docs/HANDOFF.md` for current machine state; `docs/LLM-WIKI.md` is the pattern digest.

## What this is

agent2mind observes every coding agent on `mlk-server`, explains failures from the routing logs, lets
the operator set a model/flags in one place, and applies that decision to the files `agent-dispatch`
reads. It does not run the dispatch queue; the Architecture **Deploy** action explicitly starts Orca
onboarding workers.

## Commands

```bash
npm test
node src/cli.mjs scan
node src/cli.mjs plan
node src/cli.mjs apply --yes
node src/cli.mjs context <project>
node src/cli.mjs ladder <project> [--write]
node src/cli.mjs bootstrap <project>|--all [--yes]
npm start                        # loopback dashboard on :7317
```

## Knowledge base keys (LLM Wiki)

Source: <https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f>; local digest:
`docs/LLM-WIKI.md`.

| key | file | job |
|---|---|---|
| `schema` | `CLAUDE.md` / `AGENTS.md` | how to work |
| `index` | `docs/agents/LADDER.md` | worker order per task type, with evidence |
| `log` | `tasks/ROUTING-LOG.md` | append-only history; `## [YYYY-MM-DD] <op> \| <title>` |
| `glossary` | `CONTEXT.md` | the project's own words |

## Review gate

- `npm test` green; `node --check` on changed JS.
- No new runtime dependency; no secret in a diff or log.
- Existing writes backed up (`.agent2mind.bak.<ts>`, mode 600).
- README/GUIDE/HANDOFF updated when behavior or a count changes.
- A bug fix ships with the regression test that would have caught it.

## Environment

The service runs as **orca** (the agent configs live in orca's home). `bin/serve.sh` re-execs under
`sudo -u orca` and forwards `PORT`, `HOST`, `A2M_TOKEN`, `AGENT2MIND_AGENT_HOME`,
`AGENT2MIND_STATE`, `AGENT2MIND_PROJECT_ROOTS`, `AGENT2MIND_DISPATCH`, `JEV_LOG`. `env.sh` is
**not** sourced by `agent-dispatch`; source it in the coordinator shell.

# Token strategy for the fleet

Goal: spend fewer tokens per finished task without making success depend on one agent's plugin
ecosystem. The fleet has MCP-native agents, hook-native agents, and agents with neither.

## The layers

| layer | job | agent coverage | default |
|---|---|---|---|
| **0. Route** | send each task to a model that can pass it, not the most expensive one | every agent (agent2mind) | **on** |
| **1. Context** | answer “where is this symbol / who uses it” without dumping files | MCP agents via jCodeMunch; others via compact briefs + shared lessons | **on** |
| **2. Output** | keep command/test output out of the prompt | RTK where it has a hook; dispatcher caps everywhere | **on** |
| **3. Experience** | remember repo facts, prune unused tools, stop failure loops | TokenEconomizer for Claude/Codex/Pi/OpenCode/Hermes; shared lessons for the rest | where supported |
| **4. Guard** | cap the task pack, logs, retries and loops at the dispatch boundary | **every agent** | the universal layer to build |

## What each tool actually covers

- **RTK** — command-output reduction. Keep it the default for every account; its hooks are
  per-client, so it is not a universal guarantee.
- **jCodeMunch MCP** — primary code-context tool. Works for Claude Code, Codex, Agy, Pi, Grok,
  OpenCode, Hermes and Muse once registered; Kimi/DSH/Freebuff have no stdio MCP client.
  `tooling --yes` now registers it for every MCP-capable CLI in the running account.
- **TokenEconomizer** — a plugin for Claude Code, Codex, GitHub Copilot CLI and Pi, with
  experimental OpenCode, Cursor Agent and Hermes support. Its README reports 18.4–30.9% lower
  mean cost on SWE-Bench across five agent–model combinations. It is an accelerator, **not** a
  universal layer: Agy, Grok, Muse, Kimi, DSH, CodeBuddy, Goose and Cline have no plugin.
  Source: <https://github.com/microsoft/TokenEconomizer>.

## The “works for all agents” idea

Put the budget at **`agent-dispatch`**, the one component every worker goes through. A dispatch
wrapper can do four things without changing any agent CLI:

1. **Build a task pack.** Brief + the exact diff + the files named in `Files:` + the verify command.
   Do not send the whole repository. A worker that needs more can ask, but the default is bounded.
2. **Cap and filter the return.** Keep the exit code, the failing test names and the last N lines;
   drop passing-test noise and repeated stack frames. This is the universal version of RTK's
   output trimming.
3. **Loop guard.** Hash the normalized error signature. After the same signature repeats (for
   example three times), stop the run and return a redirect note instead of paying for another
   identical attempt.
4. **Record tokens.** Add input/output/cached tokens and cost per dispatch to `tasks/ROUTING-LOG.md`
   so the router can prove which lane is actually cheap.

This is a small wrapper around the existing dispatcher; it works for MCP agents, hook agents and
plain CLI agents because it owns the prompt, the process and the log.

`/usr/local/bin/agent-dispatch` is not writable by agent2mind. Ship the wrapper as a proposed sudo
install (the repo already proposes sudo commands, never writes that file).

## Portable micro-skills

TokenEconomizer's best mechanism — remembering how *this* repository works — can be made
agent-agnostic with a checked-in `docs/agents/LESSONS.md`:

- the coordinators append confirmed facts (“run `python -m pytest`, not `pytest`”; “build with
  `pnpm -w build`”; “generated files live in `dist/`”);
- `AGENTS.md` tells every agent to read it before exploring and to add a fact only after it has
  been confirmed twice;
- `ladder`/routing-log evidence can seed it, so it is not one model's memory.

It is less automatic than TokenEconomizer, but every agent that can read a file can use it.

## Recommendation

1. Keep **RTK** on by default.
2. Make **jCodeMunch MCP** the primary code-context tool; register it per account with
   `node src/cli.mjs tooling --yes`.
3. Treat **TokenEconomizer as optional** for the agents it supports. Do not make it a fleet
   requirement and do not block an agent that lacks a plugin.
4. Build the **dispatch budget wrapper** (task pack, log cap, loop guard, token accounting). This is
   the only layer that complies with every agent and actually runs.
5. Add **`docs/agents/LESSONS.md`** to the project template for portable experience.

Measure before adding more: a dispatch with no token/cost row cannot prove a saving.

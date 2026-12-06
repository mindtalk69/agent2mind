# agy instruction file and per-run model pinning (T0 research)

Date: 2026-12-06. Method: read-only local probes (`agy --help`, `agy models`,
`strings` on the installed binary) plus official/third-party docs on the web.
No agy config was changed; `~/.gemini` was not read (out of scope).
Local binary: `/home/orca/.local/bin/agy`, `agy --version` = `1.5.25`.

## 1. Which project instruction file does agy load at session start?

**Answer: both `AGENTS.md` and `GEMINI.md`, plus `.agents/rules/*.md`.**

Sources:

- Local binary strings (`agy` 1.5.25) contain, verbatim: `Paths:
  \`GEMINI.md\`, \`AGENTS.md\`, \`.agents/rules/*.md\`` (workspace rule paths),
  and a changelog entry: "Fixed global rules being added to the agent's
  context more than once when `~/.gemini/GEMINI.md`, `~/.gemini/AGENTS.md`, or
  their `~/.gemini/config/` counterparts are symlinks to the same file".
  So the global layer is `~/.gemini/GEMINI.md` / `~/.gemini/AGENTS.md` (with
  `~/.gemini/config/` counterparts), and the project layer is `GEMINI.md` /
  `AGENTS.md`. Counted hits: `AGENTS.md` x75, `GEMINI.md` x67 in the binary.
- Another embedded changelog line: "Fixed the system prompt's user rules
  wording so `GEMINI.md` and `AGENTS.md` rules explicitly override earlier
  built-in instructions" — i.e. both files feed the system prompt as user
  rules.
- Migration table, Gemini CLI -> Antigravity CLI: project instructions
  `GEMINI.md` become "`GEMINI.md` **and** `AGENTS.md`, both always on"
  ([presets.dev](https://presets.dev/blog/windsurf-devin-gemini-antigravity-migration)).
- "Antigravity CLI (`agy`) reads `AGENTS.md` at the repository root",
  global `~/.gemini/AGENTS.md`, "`~/.gemini/GEMINI.md` and the modular global
  rules load too", project `GEMINI.md` "read the same way", plus
  `.agents/rules/*.md`
  ([ultracite.ai](https://www.ultracite.ai/agents/antigravity)).
- loads `AGENTS.md`, `GEMINI.md` and `.agents/rules/*.md` "only from the
  folder you start `agy` in and its parents up to the repository root"
  ([gethrbr](https://gethrbr.com/answers/antigravity-cli-ignores-agents-md));
  same scope stated as "workspace folder and each parent up to the repository
  root" ([lockstep](https://www.getlockstep.dev/blog/gemini-cli-vs-claude-code)).

**Precedence when several exist: unknown (conflicting third-party claims).**
One research note says "`GEMINI.md` has priority over `AGENTS.md`"
([sitkowsp](https://github.com/sitkowsp/super-claude-code/blob/HEAD/docs/research-antigravity-cli-2026-09.md));
another says "both files are combined into the prompt with no stated
precedence, so do not keep conflicting copies"
([gethrbr](https://gethrbr.com/answers/gemini-cli-read-agents-md)).
A `grep -iE "priorit|precedence|both|merg|hierarch"` over the binary strings
alongside `AGENTS.md`/`GEMINI.md` found no precedence statement. Practical
consequence: never write conflicting content in the two files.

## 2. How is a model pinned for one run or one project?

**Per run: `--model <id>`.** Source: `agy --help` (1.5.25, observed locally):

```text
--model   Model for the current CLI session
```

`agy models` (observed locally) lists the account's model ids, e.g.
`gemini-4-hydrogen-high`, `gemini-4-neon-high`, `gemini-pro-orchestrator-*`.
The repo already records this: `src/agents.mjs:14` (`flag: '--model',
flagVerified: true, flagNote: 'agy --help: --model; agy models lists account
models'`), and the dispatcher default flows through `AGY_FLAGS`
(`src/scan.mjs:225-226`).

Related, third-party-sourced (not locally verified):

- The TUI `/model` picker persists the choice under the `model` key in
  `~/.gemini/antigravity-cli/settings.json`
  ([coremesh](https://coremesh.online/gemini-4-argon-antigravity/)).
- `agy --help` also offers `--settings`: "Settings for this session only,
  never saved: a JSON object of settings.json keys, inline or as a file
  path" — a possible session-scoped alternative to `--model`, but the `model`
  key name was not verified locally (reading `~/.gemini` is out of scope).
- One old reference claimed "There is NO `--model` flag" in v1.0.3
  ([antigravity-plugin-cc](https://github.com/idun-group/antigravity-plugin-cc/blob/HEAD/docs/antigravity-cli-reference.md));
  that is stale — `--model` exists in the installed 1.5.25.
- `--agent` selects the agent, not the model; `--effort` selects reasoning
  effort (`low|medium|high|xhigh|max`). No model-valued env var was found;
  API-key mode uses `AGY_LLM_GATEWAY_API_KEY`
  ([api7.ai](https://docs.api7.ai/ai-gateway/dev/integrations/coding-agents/antigravity)),
  which is auth, not a model pin.

**Unknown:** whether a project directory can pin the model without a flag
(e.g. a project-level `settings.json` or `.agy/` file). No `.agy/`
references were found in the binary strings; no official doc found states a
project config file. What was tried: `agy --help` + all subcommand helps,
binary `strings` for `.agy|settings|config` paths, repo `grep` for agy
config mentions, web search.

## Closing: what T4 (apply) and T6 (contract block) should do

T4 needs no new config file for agy: pin the owner's model exactly as the
plan already proposes — record it in `fleet.json` and pass it as a launch
flag (`--model <id>` inside `AGY_FLAGS`), keeping
`--dangerously-skip-permissions` in the same flags so headless runs do not
block on prompts (`src/scan.mjs:222-226`). T6's contract block must cover
both instruction files: since agy loads `AGENTS.md` **and** `GEMINI.md`
with unresolved precedence, the generator must write the owner/contract text
into `AGENTS.md` and either duplicate the same non-conflicting text into
`GEMINI.md` or verify no stale `GEMINI.md` contradicts it — i.e. yes, T6
needs the extra-file handling the plan conditions on this result. Both tasks
should re-verify with `agy --help` / `agy models` at implementation time,
since flags changed between 1.0.x and 1.5.x.

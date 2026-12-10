# agent2mind — context

The `glossary` key in the LLM Wiki pattern. These are the words the code, briefs and reviews must
share; add a term the first time two people could name the same thing differently.

## Ubiquitous language

**Fleet**: every coding agent the dashboard observes on this machine. Not a synonym for one project.
_Avoid_: “all the bots”, “the models”.

**Agent**: a CLI worker with a binary, a lane and a switchable model (codex, agy, dsh, pi, grok,
muse, opencode, codebuddy). A model name (qwen, minimax, kimi) is not an agent by itself; the Kimi
Code CLI is a separate binary and gained a shared dispatcher branch on 2026-11-10 (`docs/KIMI.md`).

**Coordinator**: a project's owner agent (default Claude), Hermes or JEV — observed by the
dashboard but never a worker: no lane, no switchable model, no rung and no dispatch. The Fleet's
read-only coordinator strip carries one
machine fact: whether the account running the dashboard resolves that CLI (JEV is a service, so it
has none). “Not on PATH” there is an install/account fact, not a missing roster entry.
_Avoid_: calling a coordinator an agent; reading “hermes not on PATH” as “Hermes was removed”.

**Lane**: the kind of work an agent is best at, and the task-type bucket the ladder orders. The lane
of a dispatch is the evidence that puts it in a bucket.

**Orchestrator profile**: a named orchestrator configuration (agent, provider, model, fallback,
and effort — accepted for claude profiles only; codex and agy profiles refuse it) in
`data/roles.json`. A project selects one profile; that profile's agent is the project's **owner**.
_Avoid_: calling a profile a lane, or saying "the orchestrator" without naming the project.

**Decision profile**: a named decision-engine configuration in `data/roles.json`
(`decisionProfiles`, picked by `defaultDecisionProfile`): a primary `provider` plus an ordered
`fallback` list. A project selects one profile by name in `fleet.json` `policy.decision`; with
nothing configured the implicit `default` (`jev` with `mai-decision` fallback) applies.
_Avoid_: calling the fallback a retry policy, or saying "JEV" when the profile routes elsewhere.

**Reviewer profile**: a named reviewer-selection configuration in `data/roles.json`
(`reviewerProfiles`, picked by `defaultReviewerProfile`): either `{mode:'lanes'}` (reviewers come
from the project's eligible review lanes) or `{mode:'dedicated', agent, model}` (one named
reviewer, with `fallback: 'lanes'` or `'hold'` when it cannot be used). A project selects one
profile by name in `fleet.json` `policy.reviewer`; with nothing configured `lanes` applies.
_Avoid_: calling a dedicated reviewer a lane assignment, or saying a task "has no reviewer" when
the gate held it.

**Rung**: one position in a task-type ladder — an eligible agent plus its score, confidence, model,
and the log lines that justify it. A rung with no history is a policy placement, not a proven winner.

**Ladder**: the compiled per-task-type order of rungs, derived from the routing logs. It is an
**index**, not a source of truth; the log wins.

**Dispatch**: one unit of work handed to one agent, recorded as one row in `tasks/ROUTING-LOG.md`.
A dispatch can exercise more than one task type.

**Provider**: a registered place models come from — kind, endpoint, API version, model/deployment
list (`data/providers.json`, non-secret). Not a synonym for a model; one provider can serve many.

**Provider credential**: the secret for one provider account, stored in
`~/.config/agent2mind/providers/<id>.key` mode 600. The UI returns a mask and a fingerprint, never
the secret.

**Provider binding**: agent → default provider + ordered fallbacks + per-provider model mapping
(`data/strategy.json`, mirrored into fleet lanes). A binding is a policy, not proof that the agent
run succeeded.

**Fingerprint**: the first 12 hex characters of SHA-256(secret). Two accounts compare fingerprints
to prove they hold the same key without copying or revealing it.

**Gate**: the acceptance check a branch must pass before a dispatch counts as merged. A failed gate
is a real result, not a missing row.

**Strategy**: the single source for enabled agents, models, flags and per-project lanes
(`data/strategy.json`). `Apply` writes it out; it is not the same as the ladder’s recommendation.

**Project document**: one of the LLM-wiki keys a project carries — `schema` (`CLAUDE.md`,
`AGENTS.md`), `index` (`docs/agents/LADDER.md`), `log` (`tasks/ROUTING-LOG.md`), `glossary`
(`CONTEXT.md`). The codebase is the raw source; docs never replace it.

**LLM Wiki**: the pattern of compiling sources into a persistent, interlinked wiki that the LLM
maintains, instead of re-deriving knowledge per query. Source:
<https://gist.github.com/karpathy/442a6bf555914893e9891c11519de94f>.

**Project tooling**: the project files and user-level registrations `tooling` writes — RTK’s
`RTK.md` and Codex hook, jCodeMunch’s Code Exploration Policy and MCP server, and TokenEconomizer’s
agent registrations. A green tooling check is a file/server fact, not proof that a session used the
tool.

**TokenEconomizer**: the Microsoft Research plugin that learns per-repository micro-skills, prunes
unused tools and intervenes in failure loops. Installed per agent; its learned state lives in
`~/.tokeneconomizer`.

## Decisions

Run-level decisions belong in `decisions.md`, newest first (create it when the first one lands).
Standing product decisions belong wherever the team already reads them, so there is exactly one copy.

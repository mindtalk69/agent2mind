# Plan: profiles for the decision and reviewer roles; a UI/UX refine

Plan id: `role-profiles`; revision 2; state: accepted (R0–R6 merged 2026-12-10); was draft (the operator confirmed the design on 2026-12-06;
the order of dispatch waits for a go). 2026-12-10: the operator approved the R4 design
(`docs/design/2026-12-06-dashboard-refine.md`) as written; R5 runs its §5 steps 1–8 in order, one
brief each (`tasks/rp-r5-<n>-*.md`). Step 2 became the decision/reviewer profile HTTP endpoints (R1/R3
added none) with default-seeding so a first named profile cannot orphan `default`; R2 shipped HTTP only, so
the Decision form has no http/mcp transport field.

## Operator decisions (2026-12-06)
- **Assistant:** Hermes stays a single global setting. No profiles.
- **Decision:** the provider is one of:
  - JEV (TypeSafe AI);
  - Microsoft Decision;
  - **Laya service**: the hosted Laya Studio, reachable as MCP tools in Claude sessions;
  - **Laya local**: <https://github.com/NandhaKishorM/laya>, Apache-2.0, `pip install laya`;
    `laya-serve` serves `POST /v1/systemone` with a "Jev-compatible wire protocol".

  **Laya can also be reached over MCP** (operator, 2026-12-06):
  - the local package ships `laya-mcp-server` (stdio);
  - the hosted service is an MCP server: in Claude sessions, `mcp__laya__decide`, `classify`,
    `yes_no`, `score`, `guard_check`.

  A Laya profile therefore names a transport: `http` (`/v1/systemone`) or `mcp` (a stdio command,
  or a remote MCP URL).

  These become decision profiles with an order of fallbacks. One profile is the global default; a
  project may pick another.
- **Reviewer:** profiles per project. A profile is either "the project's review lanes" (today's
  behaviour) or a dedicated agent and model.
- **UI/UX refine:** done by **muse**. It starts with a design proposal for the operator to approve.

## Facts the tasks rely on
- `src/jev.mjs:192` hard-codes `https://api.typesafe.ai/v1/systemone`. Because laya-serve speaks
  the same protocol, `laya-local` can be the JEV client with a configurable endpoint (plus an
  optional `LAYA_API_KEY` bearer).
- This server shows no GPU (`nvidia-smi` gives no output). Laya on CPU took 453 ms for 4 questions
  on a 56-core host (README). To be measured here in R0.
- The Laya repo's README describes its base checkpoints as weak on generic typed-decision suites.
  R0 must compare it with JEV on our own routing decisions before it becomes a default.
- Role store: `data/roles.json`. Roles: orchestrator (with `orchestratorProfiles`), hermes,
  jev-decision, ms-decision, reviewer. Schema in `src/role-config.mjs`; validation in
  `src/role-validate.mjs`. The orchestrator-profile pattern (PPO T1–T8) is the model to copy.

## Tasks (through Hermes; codex excluded until 2026-12-10 via `recovery.excludeAgents`)
| # | Task | Type | Impact | Lane | Depends on |
|---|---|---|---|---|---|
| R0 | Research: install laya locally in a scratch venv outside the repo. Measure CPU latency and memory. Run 20 past routing decisions from `assessments.jsonl` through laya-serve and JEV, and compare the outcomes. Check `/v1/systemone` field compatibility with `src/jev.mjs` parsing. Compare the MCP transport (local `laya-mcp-server`, and the hosted Laya MCP) with HTTP: tool names, request and response shape, latency, auth. Cost of the Laya service per check | research | low | pi or omp | none |
| R1 | Decision profiles: `decisionProfiles` and `defaultDecisionProfile` in roles.json, each `{ provider: jev\|ms-decision\|laya-service\|laya-local, endpoint?, model?, fallback: [profile...] }`; validation; project pick `policy.decision`; the assessor resolves the profile per project. JEV and MS Decision behave as today | core | high | goose or qwen | none |
| R2 | Laya providers: `laya-local` as the JEV client with a configurable endpoint (`http`), plus an `mcp` transport (an MCP client over stdio or remote, calling the decide tool); `laya-service` per R0's findings | core | high | goose or qwen | R0, R1 |
| R3 | Reviewer profiles: `reviewerProfiles` (`{ mode: lanes }` or `{ mode: dedicated, agent, model }`); project pick `policy.reviewer`; `reviewersFor` honours it | core | high | goose or qwen | none (after quality-ladder Q3 if both touch `src/assessment.mjs`) |
| R4 | UI/UX design pass on the web dashboard: Settings (role cards, profile sections, project owner/decision/reviewer pickers) and the overall layout. Deliver `docs/design/2026-12-06-dashboard-refine.md` with screenshots or mockups and a problem list; **no code** | ui (design) | low | muse | none |
| R5 | Implement the approved R4 design, including a single profiles pattern shared by every role | ui | moderate | muse | R4 approved, R1, R3 |
| R6 | Docs: AGENTS.md, CONTEXT.md (Decision profile, Reviewer profile), HANDOFF, GUIDE | docs | moderate | — | R1–R5 |

## Order
R0 and R4 first (no shared files). Then R1 and R3. Then R2 and R5. The quality-ladder Q3, Q9, Q10
and Q11 holds stay as the operator set them.

## Verification
1. With no profiles set, everything behaves as today, byte for byte, in the generated docs and
   assessments.
2. A project that picks a `laya-local` decision profile has its routing checks answered by the
   local laya-serve, recorded with that provider. When that profile fails, the fallback profile
   (JEV) answers.
3. A project with a dedicated reviewer profile always gets that reviewer.
4. `npm test` is green.

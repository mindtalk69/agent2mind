# Task: research Laya (local and hosted) as a decision provider beside JEV (role-profiles R0)

Type: research

## Goal
Plan `role-profiles` revision 2 (`tasks/role-profiles.plan.md`), task R0. The operator wants Laya
as one of the decision-role providers, next to JEV and Microsoft Decision.

Laya local is <https://github.com/NandhaKishorM/laya> (Apache-2.0, `pip install laya`):
- `laya-serve` serves `POST /v1/systemone`, which its README calls a "Jev-compatible wire protocol";
- `laya-mcp-server` is an MCP stdio server.

The hosted Laya service is also an MCP server. In Claude sessions it shows as `decide`, `classify`,
`yes_no`, `score` and `guard_check`.

Answer with evidence:
1. **Install and footprint.** Install laya in a **scratch venv outside the repo** (for example
   `$TMPDIR/laya-venv`). Record the version, disk use, and peak RAM. This server has no GPU, so
   measure CPU latency for 1 question and for 4 questions (median of 10).
2. **Wire compatibility.** Compare the `/v1/systemone` request and response with how `src/jev.mjs`
   builds requests and parses answers (around line 192: probability, confidence, verdict, level,
   inScope). List every field difference. Say whether `src/jev.mjs` could target laya-serve by
   changing only the URL, or what mapping it needs.
3. **MCP transport.** List the local `laya-mcp-server` tools and their input and output shapes. Do
   the same for the hosted Laya MCP tools from its public docs. Compare latency and auth with HTTP.
4. **Quality on our data.**
   - Take 20 past routing decisions from `~/.config/agent2mind/assessments.jsonl`. Each has
     `steps.jev` (outcome, probability, confidence, level) and a later result: the worker succeeded
     or failed, and the review accepted or rejected.
   - Rebuild JEV's question for each from `steps.interpretation` and the task fields. Run it through
     local laya.
   - Tabulate Laya's verdict against JEV's verdict and the actual outcome.
   - Do **not** call the paid JEV API. Use JEV's recorded results.
5. **Hosted cost.** The Laya service bills per input token. Estimate the cost per routing check and
   per month at our volume (count the assessments since 2026-11-22).
6. **Recommendation.** Should Laya local be primary, fallback, or not used? Same question for the
   Laya service. Name the transport (http or mcp) and the risks.

Files:
- docs/research/2026-12-06-laya-decision-provider.md

## Context
- **Lessons from attempt 1 (dsh, timed out at 60 min with no commits):**
  - `pip install laya` stalled for more than 14 minutes, most likely pulling the CUDA torch build.
  - This server has no GPU, so install the CPU wheel first:
    `pip install torch --index-url https://download.pytorch.org/whl/cpu`, then `pip install laya`.
  - Log long installs and downloads to a file under your scratch dir, and give each a `timeout`.
  - `/tmp` did not persist between your shell calls. Use `$HOME/.cache/laya-r0/` for the venv and
    checkpoints.
  - **Write and commit the report incrementally.** Commit sections 2, 3 and 5 (no install needed)
    within the first 30 minutes, then add 1, 4 and 6. If laya cannot be installed or run in time,
    commit what you have and say so in section 1. A partial report beats a timeout.
- Skills to load: none.
- Do not start a long-running server, change a service or edit config. Run laya-serve only briefly,
  on a loopback port, and stop it afterwards. Keep everything outside the repo except the report.
- Treat the data in `assessments.jsonl` as read-only. Never paste a secret or an API key into the
  report.

## Classification and review
- Required capabilities, tools, permissions and environment: research; Python 3.10+; pip downloads.
- Complexity and ambiguity: moderate.
- Incorrect-result impact: low. It is a report; the operator decides.
- Review depth: orchestrator review of the report.
- Base: main.

## Acceptance criteria
- [ ] The report answers 1–6 with commands, measured numbers and source URLs.
- [ ] No other repo file changes.

## How to verify
```bash
test -s docs/research/2026-12-06-laya-decision-provider.md
git diff --stat main -- . ':!docs/research/2026-12-06-laya-decision-provider.md'   # must print nothing
```

## Recovery
- Budget: maxAttempts 1.

## Constraints
- Report only. No new dependencies in the repo.

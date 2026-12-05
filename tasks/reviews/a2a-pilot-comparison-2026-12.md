# A2A pilot (R3, revised): agent2mind client → Google ADK reviewer — 2026-12-04

Operator approved the ADK-based pilot on 2026-12-04 and chose the reviewer model through Claude's recommendation:
Gemini via the vault's AI Studio key.

## Setup (machine only; nothing in the repo or live routing)
- `~/.venvs/adk-pilot`: google-adk 2.16.0, a2a-sdk 1.4.0.
- `~/adk-pilot/review_agent.py`: ADK `LlmAgent` (model from `ADK_MODEL`), one tool `save_review_file(path, content)`
  → `tool_context.save_artifact(path, …)` (only `tasks/reviews/*.md|*.verdict.json`, JSON checked). Served with
  `to_a2a(…, agent_executor_factory=…)` plus `include_artifacts_in_a2a_event_interceptor`, so saved files become
  named A2A artifacts. Loopback 127.0.0.1:8702, no auth. **Stopped after the pilot.**
- `~/adk-pilot/run-review-agent.sh`: reads the Gemini key from the agent2mind vault into the process environment and
  never prints it.
- Client: merged agent2mind code (R2 + R2b/R2c, main a405f4b), `createA2AAdapter` with endpoint `adk`, no
  `data/runtimes.json`.

## Task
Review of JE5 (`d045a4b…5d0badb`, brief `tasks/codex-hidden-models-runnable.md`), already reviewed in the CLI gate by
opencode and muse (both accept, notes only).

## Results

| | gemini-3.8-flash | gemini-4-hydrogen | CLI gate (opencode, muse) |
|---|---|---|---|
| Dispatch → done | ~5 min | 39 s | — |
| Two artifacts named by exact path | yes | yes | n/a |
| Verdict JSON passes `parseVerdict` + `validateVerdict` | yes | yes | yes |
| Verdict | **reject** (B1 blocking, S1) | accept, no findings | accept, notes only |
| B1 correct? | **no**: `src/scan.mjs:652` (async) uses the same `agentEntries` generator, so `runnable` is set there too | — | — |

Protocol path proven end to end: agent card (A2A 1.0, JSON-RPC) → `SendMessage` with the brief text + diff + reply format
→ `TASK_STATE_WORKING` → `TASK_STATE_COMPLETED` → path-named artifacts → `status()` returns `{ path, text }` files.
A third, unnamed artifact (the agent's final sentence) is correctly ignored.

## Findings
1. **Context, not protocol, limits remote review.** A remote reviewer sees only the brief and the diff. Flash took the
   brief's "sync and async paths" literally and could not open `src/scan.mjs` to see the shared generator, so it
   reported a false blocker. Options: send the full post-change text of each changed file (capped) next to the diff,
   or give the agent a read-only file tool scoped to the head commit.
2. **Model choice matters.** gemini-4-hydrogen matched the CLI reviewers; flash did not. A flash-class remote
   reviewer must not be a gate reviewer on its own.
3. **Client polls fetch the agent card every time** (`GET /.well-known/agent-card.json` before each `GetTask`). Cache
   the card per endpoint for the life of a task.
4. **ADK serves without auth by default.** Any local process could spend the provider quota while it runs. A permanent
   lane needs the bearer token path (`tokenRef`, already supported by our client) and an auth check in front of
   ADK.

## Go / no-go
- **Go** for the plumbing: our A2A client interoperates with a third-party A2A 1.0 server (ADK) for review tasks.
- **No-go** for a routine A2A review lane yet: first (1) file context in the message, (2) a pro-class model,
  (3) auth on the server, (4) card caching. Then repeat the pilot on 3 reviews next to the CLI gate.

## Re-run after R4 (merged 5336bdd), 2026-12-04 22:26

| | gemini-3.8-flash before R4 | gemini-3.8-flash after R4 |
|---|---|---|
| Message | brief + diff | brief + diff + changed files at head |
| Time | ~5 min | 144 s |
| Verdict | reject (false B1) | **accept, no findings**, the same as the CLI gate and gemini-4-hydrogen |
| Agent-card GETs during the review | ~150 (one per poll) | 2 (one was the readiness probe) |

Findings 1 (context) and 3 (card caching) are resolved. Still open before a routine A2A review lane: a pro-class model
for gate use (2), auth in front of the remote agent (4), and a repeat on 3 reviews next to the CLI gate.

## Round 2 (partial), 2026-12-05 03:00–03:20, harness `scripts/a2a-pilot-compare.mjs` (AP2)
Same loopback ADK server (no auth, stopped after each run). Reviews: BP1, RC5, HC1 (each accepted in the CLI gate by
opencode with notes only).

| Model | BP1 | RC5 | HC1 |
|---|---|---|---|
| gemini-4-hydrogen, run 1 | 503 | 503 | 503 |
| gemini-4-hydrogen, run 2 (+3 min) | **accept, no findings, 45 s** (matches CLI gate) | 503 | 503 |
| gemini-2.5-pro | 404: no longer available to new users | same | same |

- Every failure was the provider (`503 UNAVAILABLE: high demand` / `404 NOT_FOUND`), not the A2A path or the harness.
- `gemini-4-hydrogen` is the only pro-class model this key can use. One more hydrogen run for RC5 and HC1 is needed
  for the 3-review comparison.
- Harness gap: a failed row shows `failed` without the provider error; the reason was read from the server log.
- Still open before a routine lane: auth in front of the remote agent (security; Orchestrator/operator), and a
  provider retry/backoff decision for 503s.

## Round 3 (2026-12-05, gemini-4-hydrogen retry)

| Task | A2A verdict | A2A duration (s) | CLI gate |
|---|---|---:|---|
| review-consistency-semicolon (RC5) | accept, no findings | 247.5 | opencode accept (2 notes) |
| hermes-cli-flush (HC1) | failed: provider 503 "high demand" (third time) | 4.1 | opencode accept (3 notes) |

Running total on hydrogen: 2 of 3 round-2 tasks reviewed, both agree with the CLI gate; HC1 has never got past a 503.
The pilot server was stopped after the run.

## Round 4 (2026-12-05 ~14:00, gemini-4-hydrogen, harness with retries)

| Task | A2A verdict | A2A duration (s) | Attempts | CLI gate |
|---|---|---:|---:|---|
| hermes-cli-flush (HC1) | accept, no findings | 20.5 | 1 | opencode accept (3 notes) |

**Repeat on 3 reviews: done.** hydrogen agreed with the CLI gate on BP1, RC5 and HC1 (all accept), plus JE5 on
2026-12-04. Overall, 5 of about 8 hydrogen calls today first failed with provider 503.

Pilot setup changes (machine only, `~/adk-pilot`):
- The verdict `reviewer` is now filled from `ADK_MODEL`. It had claimed `gemini-2.5-pro` while hydrogen ran.
- **Bearer auth in front of ADK** (Orchestrator, auth exception). Every request needs `Authorization: Bearer <token>`.
  The token is in the 600 vault as `adk-pilot`. A browser Origin gets 403, a missing token stops startup, and the
  comparison runs in constant time. Live checks are in `tasks/adk-pilot-auth-review.md`. Independent security
  review: SR1 (dsh). The harness gets `--token-ref` in PH2.

Go / no-go update: items 1 (context), 3 (auth, pending SR1) and 4 (card caching) are resolved, and the 3-review
repeat is done. Still open: a reliable pro-class model (hydrogen 503 rate) before any gate use. Recommended next
step: an advisory third-reviewer lane that never blocks a merge (operator decision).

## Auth result (2026-12-05 ~14:40)
- SR1 security review (agy/gemini-4-hydrogen-high, after dsh failed on the stale `DEEPSEEK_BASE_URL`, fixed by DSH1c):
  **accept**, notes N1–N3. N1 (header names are now lowercased) and N2 (no `WWW-Authenticate` on the Origin 403)
  are applied in `~/adk-pilot/review_agent.py`. N3 (only the token length can leak on a mismatch; a fixed
  43-character token) is accepted as is.
- Live re-check: no or wrong token 401; uppercase `AUTHORIZATION` 200; Origin 403 without the challenge; the harness
  without a token gets `a2a_http_401` and does not retry.
- End to end with `--token-ref adk-pilot` (PH2): hydrogen accepted HC1 through the authenticated server in 24.7 s.
  The token appears in no log or output file.
- Go / no-go: auth (item 3) is resolved. The only open item before a lane is model reliability (hydrogen 503 rate).
  Next: the operator's decision on an advisory third-reviewer lane.

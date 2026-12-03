# Task: A1 — A2A protocol evidence for the runtime adapter spike

Type: research

## Goal
Produce a sourced evidence file on the current A2A (Agent2Agent) protocol so the A2A client adapter
(A3, plan `a2a-spike`) is built against the real spec, not remembered details. It must also answer
whether any CLI agent in this project's fleet exposes A2A today.

Files:
- docs/research/a2a-2026-12.md

## Classification and review
- Required capabilities, tools, permissions and environment: research; web access (fetch/search). No code changes.
- Complexity and ambiguity: low-moderate; the spec has changed across versions, so cite the version read.
- Incorrect-result impact: moderate — A3 implements the method names, states and auth this file records.
- Review depth: routine; reviewer spot-checks 3+ claims against their URLs.
- Independent reviewer: assigned by Hermes (data/roles.json reviewer, not the implementer).
- Base: main at the commit that adds this brief.
- Head or immutable artifact: fill at review handoff.

## Scope
- In scope (one section each, every claim as an evidence envelope: claim, source URL, fetchedAt):
  - Current spec version, release date, governing body and official spec/repo URL.
  - Transport and RPC: JSON-RPC method names for send, stream, get task, cancel task, push notifications; HTTP/SSE/gRPC bindings.
  - Task lifecycle states, exact names, and which are terminal.
  - Message, Part and Artifact shapes (fields an adapter must read or write).
  - Agent Card: location (well-known path), required fields, capability flags.
  - Authentication schemes the spec defines, and how a client presents credentials.
  - Fleet support: for codex, opencode, dsh (DeepSeek CLI), muse, copilot, qwen, omp, codebuddy, agy — does it expose A2A natively or via an official wrapper? "No evidence found" is a valid answer; do not guess.
  - A short "Implications for A3" list: the minimum calls and state mapping an outbound-only client needs.
- Out of scope - do NOT touch:
  - Any source, test or config file. No adapter code.

## Acceptance criteria
- [ ] `docs/research/a2a-2026-12.md` exists with every section above.
- [ ] Every factual claim has a source URL and an ISO `fetchedAt`; no unsourced numbers or names.
- [ ] Fleet support table covers every agent listed, each with evidence or "no evidence found".

## How to verify
```bash
test -f docs/research/a2a-2026-12.md
grep -c "fetchedAt" docs/research/a2a-2026-12.md
grep -n "https://" docs/research/a2a-2026-12.md | head
```

## Review evidence
- Actual test results: n/a (document).
- Reviewers inspect the file and open at least three cited URLs; report blocking findings (wrong or
  unsourced claims), nonblocking suggestions, checks performed, unverified areas.
- Every review also writes `tasks/reviews/<name>.verdict.json` (schema: PRD T25 row).

## Recovery
- Budget: project default (fleet.json policy.recovery, maxAttempts 2, unknown → reassign).

## Constraints
- No new dependencies. Document only.
- If a fact cannot be confirmed from a primary source, write "unconfirmed" and name what was checked.

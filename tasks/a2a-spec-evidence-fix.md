# Task: A1 fix — correct the A2A evidence file after agy review (reject)

Type: research

## Goal
agy's independent A2A-precision review rejected `docs/research/a2a-2026-12.md` with three blocking
findings. A3 implements the wire names this file records, so they must be exact. Fix every blocking
and should-fix finding in the review report
`tasks/reviews/a2a-spec-evidence-agy-review-2026-12-03-2cd4ecbc89fb9e1c.md` (read it in full first).

Files:
- docs/research/a2a-2026-12.md

## Classification and review
- Required capabilities: research; web access to the primary A2A spec (a2a-protocol.org, github.com/a2aproject/A2A).
- Incorrect-result impact: moderate (A3 wire names).
- Review depth: re-review by agy (A2A precision) plus the gate reviewer.
- Base: agent/muse/a2a-spec-evidence (your previous commit).

## Scope
- B1: Section 4 — use only v1.0 Part/Artifact wire names; move v0.3 names to a clearly labelled
  "older versions" note; confirm the v1.0 file fields from the primary spec instead of "unconfirmed".
- B2: Section 2 — confirm the three push-notification JSON-RPC method names from the spec, and add
  the HTTP verbs and `{configId}` paths for the push-notification REST endpoints.
- B3: Fleet table — agy is the Antigravity CLI, not Gemini CLI. Do not transfer Gemini CLI evidence;
  write "no evidence found" unless an Antigravity source says otherwise. Re-check every row the same way.
- S1: state where `returnImmediately` sits (SendMessageRequest.configuration or not), quoting the spec.
- S2: one latest version, with its date or "unconfirmed" plus what was checked; replace the 404 URLs.
- S3: add AgentInterface.tenant (optional) and the missing wire-field details named in the report.
- N1/N2: apply if correct.
- Out of scope: any other file.

## Acceptance criteria
- [ ] Every B1–B3 and S1–S3 finding addressed; each change cites a primary-source URL + fetchedAt.
- [ ] No cited URL returns 404.
- [ ] A short "Changes after review" list at the end maps finding id → what changed.

## How to verify
```bash
grep -c "fetchedAt" docs/research/a2a-2026-12.md
grep -n "Changes after review" docs/research/a2a-2026-12.md
```

## Recovery
- Budget: maxAttempts 1. Same worker (muse) by operator routing; other agents excluded.

## Constraints
- Document only. No new claims without a source.

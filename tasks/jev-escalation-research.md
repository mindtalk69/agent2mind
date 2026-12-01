# Task: why does JEV escalate with near-zero confidence? (JEV-R1)

Type: research

## Goal
JEV returns `escalate` for most assignments, often at confidence 0-0.3, and every Orchestrator override on 2026-12-01
turned out correct. An earlier defect of this kind (PRD T23, `src/jev.mjs` dropped registry candidate facts) was an
input bug, not a model limit. Find out whether JEV's low confidence is caused by what Hermes sends it, by the JEV model,
or by the accept thresholds, and recommend changes. The MS Decision fallback (`provider: 'mai-decision'`,
`microsoft-decision-1.1`, PRD T1) accepted at least one assignment JEV would have escalated.

Files:
- docs/research/jev-escalations-2026-12-01.md

## Scope
- Read-only analysis of existing records: `~/.config/agent2mind/coordination.jsonl` (`jev.check.completed`,
  `jev.check.failed`, `jev.check.requested`; about 370 completed checks), `~/.config/agent2mind/assessments.jsonl`
  (`steps.jev`, outcomes, later `decide` overrides and final states), `tasks/ROUTING-LOG.md`, `docs/assessor-comparison.md`,
  `src/jev.mjs` (`checkJev` payload and verdict rule ~125-135), `src/assessment.mjs` (`interpretationText`, `jevEvidence`,
  the `deps.jev` call ~880).
- Report:
  1. Distribution of `level`, `probability`, `confidence`, `inScope` and verdict, by provider (`jev` vs `mai-decision`),
     task type and impact; how many escalations were later overridden and how those tasks ended (merged, rejected).
  2. Which accept condition fails most (confidence < 0.6, inScope < 0.7, level).
  3. What the payload actually contains for a few escalated vs accepted checks: task text length, candidates, evidence
     fields present or empty (e.g. empty registry facts, missing history, missing lane capability). Name any input that is
     always empty or truncated, with `file:line`.
  4. Recommendations, each with expected effect and evidence: input fixes, threshold changes, or using `mai-decision` as
     primary for some task types. Separate what is proven from what is a hypothesis.
- No new JEV or MS Decision API calls, no keys read, no secrets or full prompts quoted (summarize field presence and
  lengths). Use a temp copy of the jsonl files; the store is about 316 MB, so stream it.

## Acceptance criteria
- [ ] The report has the four sections above with counts, the commands used, and file:line citations for every input
      finding.
- [ ] Every recommendation is labelled proven or hypothesis.

## How to verify
```bash
test -s docs/research/jev-escalations-2026-12-01.md && grep -qiE 'proven|hypothesis' docs/research/jev-escalations-2026-12-01.md
```

## Constraints
- Only the file above. Read-only otherwise. No servers on 7317/7417. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

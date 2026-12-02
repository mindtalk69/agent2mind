# Task: JEV-R1 fix round: correct the claims the review could not reproduce (JEV-R1-fix)

Type: docs

## Goal
Branch `agent/muse/jev-escalation-research` (head 93569ed) adds `docs/research/jev-escalations-2026-12-01.md`.
Review (kimi, **reject**, `agent/kimi/review-jev-escalation-research`,
`tasks/reviews/jev-escalation-research-review-2026-12-02.md`; read it with `git show`) recomputed the numbers from the
logs and found five blocking errors and three should-fix ones. JEV-P1 will set the escalation policy from this report,
so every number and every "proven" label must be reproducible.

Files:
- docs/research/jev-escalations-2026-12-01.md

## Spec
Fix each finding in the review, using the review's recomputation method where it gives one (stream the logs line by
line; de-duplicate by assessment id and run, or by correlation where the review says so; pair each JEV request with its
own terminal event):
1. **B1** (~145): R1's override evidence. Report the true split (33/44 on best/plausible levels, 11 on objecting levels;
   19/44 accepted, the rest by state) and restate R1's claim to match.
2. **B2** (~147): the escalate rate after the MAI-rule flips is 275/369 (74.5%), not "roughly 60-70%"; state that
   lowering the confidence threshold alone cannot flip a confidence+inScope double failure.
3. **B3** (~158): R2 says empty evidence cannot pass; 59 accepts had no snapshot (31 with no evidence object, 28 with a
   null snapshot). Restate R2 as an unmeasured policy choice, not a proven fact.
4. **B4** (~169): R3 is labelled proven from a single high-impact core MAI accept. Relabel it "unproven" and say which
   samples (review/tail/tests/ui MAI decisions) would prove it.
5. **B5** (~123): remove the quoted full probe task text. Describe it in at most a few words; quote no prompt or
   payload text.
6. **S1-S3**: de-duplicate the 201/291 headline (148/208, 71.2% latest per correlation) and say which basis each number
   uses; fix the provider totals (129 JEV assessments: 70 accept, 54 escalate, 5 unavailable, plus 1 MAI accept); redo
   the payload medians with request-to-terminal pairing.
7. Keep every recommendation labelled (proven / supported / unproven) and tied to the corrected numbers. Change nothing
   else in the report's structure.

## Acceptance criteria
- [ ] Every B and S finding in the review is addressed in the report, at or near the cited line.
- [ ] No full prompt, payload, secret, key fragment or account email appears in the report.
- [ ] Each number states its basis (raw rows, latest per assessment/run, or latest per correlation).

## How to verify
```bash
test -s docs/research/jev-escalations-2026-12-01.md && ! grep -nE 'sk-[A-Za-z0-9]{8,}|@[a-z0-9-]+\.(com|id|net)' docs/research/jev-escalations-2026-12-01.md
```

## Constraints
- Only the file above. You may read `~/.config/agent2mind/coordination.jsonl` and `assessments.jsonl` read-only,
  streamed line by line. Do not read `~/.config/agent2mind/providers/`, `env.sh`, `/etc/jev/` or any key file.
  No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

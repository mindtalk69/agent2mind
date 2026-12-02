# Task: JEV-R1 fix round 3: pin the cutoff and fix three figures (JEV-R1-fix3)

Type: docs

## Goal
Branch `agent/muse/jev-escalation-research-fix2` (report `docs/research/jev-escalations-2026-12-01.md`, script
`docs/research/jev-escalations-2026-12-01.mjs`). Re-review (codebuddy, `agent/codebuddy/review-jev-escalation-research-r3`,
`tasks/reviews/jev-escalation-research-review-r3-2026-12-02.md`; read it with `git show`) reproduced every cited number
with the right cutoff but rejects on reproducibility. Operator decision: one mechanical round, no analysis change.

Files:
- docs/research/jev-escalations-2026-12-01.md
- docs/research/jev-escalations-2026-12-01.mjs

## Spec
1. **B1:** make the cutoff the script's default: `--before` defaults to the exact cutoff that reproduces the report's
   cited numbers (the one codebuddy used), stated as a constant near the top of the script. The report states the cutoff
   once near the top ("all numbers: `node docs/research/jev-escalations-2026-12-01.mjs`, cutoff <value>") and drops any
   claim that a run without the cutoff is byte-identical. A different `--before` still works.
2. **S1:** `assessments.lines` counts only lines within the cutoff (or rename it and cite the within-cutoff count);
   the report cites the corrected value.
3. **S2:** the "5+2+5" tail/tests/ui figure: use the values `assessments.byTypeAgent2mind` actually gives (ui 5/0,
   tests 2/0, no tail row) and restate the sentence.
4. **N1:** fix the most-checked trace summary sentence to match `mostChecked.rows` (13 rows, 7 wrong).
5. No other change to numbers, conclusions, labels or structure.

## Acceptance criteria
- [ ] `node docs/research/jev-escalations-2026-12-01.mjs` (no arguments) prints values equal to every cited key in the report.
- [ ] B1, S1, S2 and N1 are fixed; nothing else in the conclusions changes.
- [ ] No task text, prompt, payload, secret, key fragment or account email in either file.

## How to verify
```bash
node docs/research/jev-escalations-2026-12-01.mjs > /dev/null && ! grep -nE 'sk-[A-Za-z0-9]{8,}|@[a-z0-9-]+\.(com|id|net)' docs/research/jev-escalations-2026-12-01.md docs/research/jev-escalations-2026-12-01.mjs
```

## Constraints
- Only the files above. Read `~/.config/agent2mind/coordination.jsonl` and `assessments.jsonl` read-only, streamed. Do
  not read `~/.config/agent2mind/providers/`, `env.sh`, `/etc/jev/` or any key file. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

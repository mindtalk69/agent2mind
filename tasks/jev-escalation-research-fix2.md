# Task: JEV-R1 fix round 2: make every number reproducible by one script (JEV-R1-fix2)

Type: docs

## Goal
Branch `agent/muse/jev-escalation-research-fix` (report `docs/research/jev-escalations-2026-12-01.md`). Two reviews
rejected it, each after recomputing numbers by hand and getting different values:
- kimi (first round, `agent/kimi/review-jev-escalation-research`): B1-B5, S1-S3, addressed in fix round 1.
- grok (re-review, `agent/grok/review-jev-escalation-research-r2`,
  `tasks/reviews/jev-escalation-research-review-r2-2026-12-02.md`; read it with `git show`): **B1** no-snapshot
  escalates are 120/291, not 100/291, and snapshot checks accept less often (19/190) than no-snapshot checks
  (59/179); **B2** the 165 assessments span four projects (agent2mind 63, bais-malware 57, sapa-bnn 43,
  agent2mind-orca 2), not this repo; S1-S4 and N1-N2.

Fix the root cause: the numbers must come from one committed script that anyone can rerun, not hand counts.

Files:
- docs/research/jev-escalations-2026-12-01.md
- docs/research/jev-escalations-2026-12-01.mjs

## Spec
1. Write `docs/research/jev-escalations-2026-12-01.mjs` (Node, no dependencies): it streams
   `~/.config/agent2mind/coordination.jsonl` and `~/.config/agent2mind/assessments.jsonl` line by line (paths overridable
   by `--coordination` / `--assessments`), and prints, as JSON, every number the report uses, each under a named key
   with its basis (`rawRows`, `latestPerAssessmentRun`, `latestPerCorrelation`, `pairedRequestCompletion`) and a
   per-project breakdown (`project` field) wherever the report gives a project-specific claim. It prints counts and
   aggregates only: no task text, prompts, payloads, secrets or emails.
2. Regenerate every number in the report from the script output and cite the key next to each (e.g. `[k:noSnapshotEscalates]`).
   Fix grok's B1, B2, S1-S4 and state N1 (provider imputation: say which rows lack a provider field) and N2 (routine-only
   effect unmeasured). Keep kimi's fixes from round 1.
3. Scope the findings: say which numbers are fleet-wide (all four projects) and which are agent2mind-only, and draw
   per-task-type conclusions on the agent2mind subset when the recommendation is about this repo.
4. Recommendations keep their labels (proven / supported / unproven) and cite the keys they rest on.

## Acceptance criteria
- [ ] `node docs/research/jev-escalations-2026-12-01.mjs` runs and prints JSON; every number in the report has a cited key present in that output with the same value.
- [ ] grok B1, B2 and S1-S4 are addressed; N1 and N2 are stated.
- [ ] No task text, prompt, payload, secret, key fragment or account email in either file.

## How to verify
```bash
node docs/research/jev-escalations-2026-12-01.mjs > /dev/null && ! grep -nE 'sk-[A-Za-z0-9]{8,}|@[a-z0-9-]+\.(com|id|net)' docs/research/jev-escalations-2026-12-01.md docs/research/jev-escalations-2026-12-01.mjs
```

## Constraints
- Only the files above. Read `~/.config/agent2mind/coordination.jsonl` and `assessments.jsonl` read-only, streamed. Do
  not read `~/.config/agent2mind/providers/`, `env.sh`, `/etc/jev/` or any key file. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

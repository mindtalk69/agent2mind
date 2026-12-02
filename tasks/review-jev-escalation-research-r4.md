# Task: independent re-review of the JEV-R1 report after fix round 3 (pinned cutoff)

Type: review

## Goal
Review branch `agent/muse/jev-escalation-research-fix3` (head ae1767a, base 8bde75b). It now commits
`docs/research/jev-escalations-2026-12-01.mjs`, which prints every number the report uses, and the report cites a key
for each number. Briefs: `tasks/jev-escalation-research.md`, `-fix.md`, `-fix2.md`, `-fix3.md`. Earlier rejects: kimi
(`agent/kimi/review-jev-escalation-research`) , grok (`agent/grok/review-jev-escalation-research-r2`) and codebuddy (`agent/codebuddy/review-jev-escalation-research-r3`, B1 cutoff, S1, S2, N1). JEV-P1 will set
the escalation policy from this report. Verdict accept or reject. Write your own findings first.

Files:
- tasks/reviews/jev-escalation-research-review-r4-2026-12-02.md
- tasks/reviews/jev-escalation-research-review-r4-2026-12-02.verdict.json

## Scope
- Run `node docs/research/jev-escalations-2026-12-01.mjs` and check that every cited key exists and matches the value
  in the report. The logs keep growing, so the script now pins its cutoff as the default; confirm a run with no arguments
  reproduces every cited value and that the report states the cutoff.
- Read the script: does each key compute what the report says it is (basis, de-duplication, request/terminal pairing,
  per-project split)? Spot-check at least five keys by an independent method.
- Check every kimi and grok finding is resolved, and that recommendations are labelled (proven / supported / unproven)
  and rest on cited keys, with fleet-wide versus agent2mind-only scope stated.
- Neither file may contain task text, prompts, payloads, secrets, key fragments or account emails (blocking if found).
- Verdict JSON: `{"verdict":"accept|reject","reviewer":"<agent>/<model>","task":"jev-escalation-research","base":"8bde75b","head":"ae1767a",
  "findings":[{"id":"B1","severity":"blocking|should-fix|note","file":"<path>","line":<n|null>,"summary":"..."}],
  "checks":["..."],"unverified":["..."]}`. A reject needs at least one blocking finding; an accept has none. Every
  finding heading in the report appears in the JSON with the same id and severity.
- Out of scope, do NOT touch: the report, the script or any other file.

## Acceptance criteria
- [ ] A verdict, with each finding giving file:line and a concrete reason, the keys spot-checked, and the areas not
      verified.

## How to verify
```bash
test -s tasks/reviews/jev-escalation-research-review-r4-2026-12-02.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/jev-escalation-research-review-r4-2026-12-02.verdict.json"))'
```

## Constraints
- Read-only apart from the two report files. You may read `~/.config/agent2mind/coordination.jsonl` and
  `assessments.jsonl` read-only, streamed. Do not read `~/.config/agent2mind/providers/`, `env.sh`, `/etc/jev/` or any
  key file. Never copy task text, secrets or emails into the review. No external network.
- Follow `.agents/skills/karpathy-guidelines/SKILL.md`.

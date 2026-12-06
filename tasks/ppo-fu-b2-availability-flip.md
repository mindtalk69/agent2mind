# Task: research why codex's model was reported unavailable at 03:38 on 2026-12-06 (PPO follow-up B)

Type: research

## Goal
At `2026-12-06T03:38:30Z`, Hermes run 2 of `ppo-t6-contract-block-fix` marked
`codex/gpt-6.2-sol` ineligible with "model gpt-6.2-sol is not available" (coordination record type
`assessment.local.checked`, field `data.capsGeneratedAt`). At 03:36 and 05:24 the same lane was
eligible. Find out why. This is research only. Do not change code.

## What to check
- The capability snapshot at that time (`capsGeneratedAt` on the record): where it is produced
  (`src/capabilities.mjs`, `laneModelAvailability` and `findModelAvailabilityRow` in
  `src/assessment.mjs`), and what codex's model list was in it.
- Whether a scan was in progress or failed around 03:36–03:38. Check the service journal:
  `journalctl -u agent2mind --since "2026-12-06 10:30" --until "2026-12-06 10:45"`. The server runs
  in WIB (UTC+7).
- Whether a transient empty or partial model list is treated as "not available" instead of
  "unknown".

Files:
- docs/research/2026-12-06-model-availability-flip.md

## Deliverable
A short report:
- the timeline with evidence (record ids, log lines);
- the most likely cause and how confident you are in it;
- a proposed fix as a brief-ready description, with exact file, function, and the behavior change
  and its test.

Name anything you could not verify.

## How to verify
```bash
test -s docs/research/2026-12-06-model-availability-flip.md
```

## Recovery
- Budget: maxAttempts 1.

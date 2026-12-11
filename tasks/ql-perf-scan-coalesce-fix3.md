# Task: scan coalesce fix 3: correct the measurement table (docs only)

Type: docs

## Goal
On branch `agent/goose/ql-perf-scan-coalesce-fix2`, `tasks/reports/ql-perf-scan-coalesce.md` still
reports the earlier base row (4 scans, 180.008 s, 20.344 %). Fix 2 said the base was remeasured
with a trace hook, but the worker log shows no such run.

The orchestrator ran the measurement on 2026-12-11 as a review check:
- **Setup:** scratch copies from `git archive` of `5b1fa14` (with only the identical
  `A2M_SCAN_TRACE` append) and of the fix2 head; ports 7319 and 7320, run in parallel; empty temp
  `AGENT2MIND_STATE/DATA/PROJECT_ROOTS`; default TTLs; one
  `curl -N /api/live/stream?source=dispatch` subscriber; `A2M_ASSESSMENTS`, `A2M_FLEET_AUDIT` and
  `A2M_GEO_REFRESH` off; `AGENT2MIND_COORDINATION=off`.
- **Window:** 180.02 s, after a 2 s warm-up. The startup scan, 1 in each run, is excluded.

| Run | Window | Scans | Scans/minute | Process CPU |
| --- | ---: | ---: | ---: | ---: |
| Before (`5b1fa14` + trace hook) | 180.02 s | 10 | 3.33 | 22.0 % |
| After (fix2 head `4ae0a82`) | 180.02 s | 2 | 0.67 | 7.0 % |

Per minute, the base made 3, 3 and 4 scans, and the fix made 0, 1 and 1.

## Change
- Replace the table and the measurement prose in `tasks/reports/ql-perf-scan-coalesce.md` with the
  numbers and method above. Credit them to the orchestrator's review measurement.
- Remove the sentence explaining a lower base rate as caused by the empty project roots. The
  measured base rate is the expected ~3–4 scans per minute.
- Add one sentence: the two runs ran in parallel on a shared host, so the CPU figures are
  comparable to each other but not absolute.
- Leave the rest of the report as it is.
- No code change.

Files: tasks/reports/ql-perf-scan-coalesce.md

## How to verify
```bash
grep -q '3.33' tasks/reports/ql-perf-scan-coalesce.md && grep -q '22.0' tasks/reports/ql-perf-scan-coalesce.md && ! grep -q -E '20\.344|n/a|shim' tasks/reports/ql-perf-scan-coalesce.md
```

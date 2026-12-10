# Task: cap evidence payloads at write time (stall fix 4)

Type: core

## Goal
Stall fixes 1–3 are merged (b24f0c0, f62d5cf, 4937157). The growth driver behind them remains
(report `tasks/reports/ql-stall-profile.md` §5 and §6 item 4): the external-evidence stage of
`runJob` in `src/assessment.mjs` (~lines 1563–1580) stores the **full** `gatherEvidence()` result:

- in the job record, `job.steps.evidence = { for, records, catalog, rankings }` (~1579), where
  `rankings[].data` are entire modelgrep leaderboards (91.76 MiB of 107.63 MiB of the assessment
  journal in the profiled copy), and
- in the coordination event `evidence.received` / `evidence.unavailable` `data`
  (`catalog, rankings, evidence`) (~1571–1578): 55.77 MiB of 131 MiB of the coordination log.

On 2026-12-10 the assessment journal grew 48.3 MB/day.

Change: persist a compact **digest** instead of the full payload, and make every consumer give
the same result from the digest as from the full payload.

1. Add `export function digestEvidence(gathered, shortlist)` in `src/assessment.mjs` next to
   `gatherEvidence` (~line 1011). It returns `{ records, catalog, rankings, payloadHash }`:
   - `rankings`: for each ranking keep `ok, count, collection, fetchedAt, cached, error, answer`
     (when small: a string or number, else drop it), plus `data` filtered to **only the rows whose
     model matches a lane in `shortlist`** (same `sameModelId(row.id || row.model?.id || row.model,
     lane.model)` test that `orderEvidenceShortlist` in `src/model-evidence.mjs:405` uses), **in
     their original order**, plus `rank` (the row's original index) on each kept row, and `total`
     (the original `data.length`).
     **Invariant:** `orderEvidenceShortlist(shortlist, digest.rankings)` returns the same order as
     `orderEvidenceShortlist(shortlist, gathered.rankings)`. Relative order of the kept rows is
     preserved and missing rows stay missing, so this holds. Keep `count` as the original count,
     so the `r.count > 0` check is unchanged.
   - `records`: each record keeps only the fields that `interpretTask` (~1041–1062),
     `interpretationText` (~1077), `assessmentSummary` (~2709) and the event's `evidence` mapping
     (~1576) read: `source, sourceUrl, status, reason, requested, matched` (reduced to
     `{ slug, id }`), `fetchedAt, cached, ageMs, collection, answer, count, metrics`
     (first 4), `limitations`, `candidates` (first 6), `derivedFrom`.
   - `catalog`: unchanged (already a small status object).
   - `payloadHash`: `sha256` hex of `JSON.stringify(gathered)` (node:crypto; no new dependency).
2. In `runJob`, compute `const digest = digestEvidence(gathered, local.shortlist)` and use it both
   for the emitted event's `data` (`catalog, rankings, evidence` (`evidence` = digest.records
   mapped as today), plus `payloadHash`) and for `job.steps.evidence = { for: selection, ...digest }`.
   The `detail` string is unchanged. All later code (`orderEvidenceShortlist(…, evidence.rankings)`,
   `interpretTask(…, evidence.records)`, `externalMissing`, `assessmentSummary`) keeps working on
   the digest unchanged. Old jobs with full evidence still work (the digest is a subset).
3. Tests in `test/evidence-digest.test.mjs`:
   - With a fixture of full rankings (≥200 rows per collection, the shortlist models scattered,
     one shortlist model missing) and records with large `matched`/`candidates`, the order from
     `orderEvidenceShortlist` is identical for digest vs full (several shortlists, including busy
     lanes).
   - `interpretTask` and `assessmentSummary` give deep-equal output for digest vs full.
   - The serialized digest is < 10 KB for 3 candidates × 2 collections, while the full fixture is
     > 100 KB.
   - A `runJob` test using the existing injectable deps (see `test/assessment*.test.mjs` for how
     `gatherEvidence` sources are stubbed: `deps.ranking`, `deps.aa`, `deps.modelgrep`): the
     stored `job.steps.evidence` and the emitted `evidence.received` event data are each < 10 KB
     (the event < 2 KB per record set is the target; report actual sizes) and the proposed agent
     is the same as before the change.
4. Report in `tasks/reports/ql-perf-evidence-digest.md` (not the commit message; the dispatcher
   writes that): the fixture sizes before/after, and the event/record sizes from the runJob test.
   Do not read or write `~/.config/agent2mind`.

Files:
- src/assessment.mjs
- test/evidence-digest.test.mjs
- tasks/reports/ql-perf-evidence-digest.md

## Classification and review
- Capabilities: core. Complexity: moderate. Incorrect-result impact: **high** (it feeds lane
  selection and the JEV evidence text; a wrong digest would change who gets dispatched).
- Review: independent reviewer through Hermes; orchestrator line review.

## Acceptance criteria
- [ ] Items 1–4 done; ordering/interpretation/summary identical for digest vs full (tests).
- [ ] New assessment evidence step and `evidence.received` data each < 10 KB in the runJob test.
- [ ] No new dependency; no file outside `Files:`; `npm test` green; `node --check` on changed JS.

## How to verify
```bash
node --check src/assessment.mjs
node --test test/evidence-digest.test.mjs
test -s tasks/reports/ql-perf-evidence-digest.md
npm test
```

## Recovery
- Budget: maxAttempts 2.

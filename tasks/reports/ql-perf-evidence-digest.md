# Stall fix 4 — evidence digest at the persistence boundary

## Change and invariants

`src/assessment.mjs` now exports `digestEvidence(gathered, shortlist)` next to
`gatherEvidence`. `runJob` uses that digest for both its evidence step and the
`evidence.received` / `evidence.unavailable` event data. The detail string is unchanged.

- Rankings retain only rows matching any shortlisted model through the existing
  `sameModelId` predicate, in original order, including duplicates. Each retained
  row carries its original zero-based `rank`; `total` is the original array length.
  Original `count` and source status fields are preserved. Ranking `answer` is
  retained for strings/numbers, not objects/arrays (the brief's scalar interpretation
  of “small”).
- Records retain the specified consumer fields, only `{ slug, id }` for `matched`,
  the first four metrics and the first six candidates. Record `answer` remains
  unchanged because it is consumed by interpretation/JEV text.
- The catalog status is unchanged. `payloadHash` is the full 64-character SHA-256
  hex digest of `JSON.stringify(gathered)`, using the existing `node:crypto` import.
- No consumer changes or dependencies were needed. Old full-evidence jobs remain
  readable and resumable; no historical journal rewrite is attempted.

Skills: pinned `karpathy-guidelines` and `surgical-patch`; traced the consumers before
changing the write boundary and verified preservation with focused regression tests.

## Measurements

All numbers are UTF-8 bytes from `Buffer.byteLength(JSON.stringify(value))`, excluding
journal newlines. These are synthetic offline fixtures, not production measurements.

| Payload | Full / before | Digest / after |
|---|---:|---:|
| Pure fixture: three candidates, two 240-row collections, large matched metadata and candidate lists | 599,589 | 4,787 |
| `runJob` evidence step, including `for` and stage `at` | 484,626 | 7,202 |
| `runJob` evidence event `data`, including assessment envelope | 484,180 | 7,311 |

The emitted event including its outer fields is **8,027 bytes**. Its `data.evidence`
array is **6,506 bytes**. Per-candidate record sets (two ranking records, AA and
modelgrep) are **2,169 bytes** for codex, **2,144** for pi and **2,195** for goose.
Thus both required payloads are below 10,000 bytes, but the optional 2 KB per-record-set
target is slightly exceeded. Required provenance/limitations were not trimmed to
force that target. The whole stored job is **11,723 bytes**; the acceptance bound
is on `job.steps.evidence`, not all job metadata and other stages.

The runJob “before” sizes use the actual full `gatherEvidence` result in the original
step/event shapes, including the same envelope fields; they do not include its
transient `shortlist`. The digest sizes are from the stored job and captured emitted
event after JSON serialization. Sources, JEV and dispatch effects are injected;
no real model call or worker dispatch takes place.

## Behavioral proof

`test/evidence-digest.test.mjs` covers:

1. Identical ordering for full/digest rankings over nine shortlists: permutations,
   subsets, empty lists, mixed busy/idle and all-busy lanes, provider-prefixed and
   case-varied identities, and second-collection fallback. One original shortlisted
   model is missing from both collections. Near-match names remain unmatched;
   duplicates, source row positions and original count are retained.
2. Deep-equal `interpretTask` and `assessmentSummary` output, identical
   `interpretationText`, exact SHA-256, expected field projection and non-mutation.
3. Unavailable/unmatched evidence, absent/empty ranking data, null catalog and
   dropped non-scalar ranking answers.
4. `runJob` persists the digest and emits its hash in the event. A separate job
   seeded with the old full-evidence shape resumes without re-gathering; both paths
   propose **pi/model-beta** instead of the locally preferred alpha, and produce
   identical interpretation, summary and JEV task text.
5. The `evidence.unavailable` path also uses the digest and preserves uncertainty.

## Verification and scope

- Initial regression run failed because `digestEvidence` did not yet exist.
- `node --check src/assessment.mjs`: passed.
- `node --check test/evidence-digest.test.mjs`: passed.
- `node --test test/evidence-digest.test.mjs`: **5/5 passed**.
- `npm test`: **2,657 passed**, zero failed, cancelled or skipped.
- `test -s tasks/reports/ql-perf-evidence-digest.md` and `git diff --check`: passed.
- No separate linter is defined in `package.json`.

Tests ran with temporary `HOME` and `AGENT2MIND_STATE` paths. The live
`~/.config/agent2mind` was neither read nor written. Only the three allowlisted
files changed; no push, merge, rebase or branch switch was performed.

The digest bounds row membership and specified array counts, not arbitrary byte
lengths inside retained rows/fields. Keeping those values intact is required by the
brief and consumer equivalence; unusually large retained content can still exceed
these fixture sizes. Hashing still serializes the full gathered payload once, but
subsequent job rewrites and event storage no longer repeat the full leaderboards.

Independent review through Hermes and orchestrator line review remain **pending**.
The checks above are worker self-verification, not independent acceptance.

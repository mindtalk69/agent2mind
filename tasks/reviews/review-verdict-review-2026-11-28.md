# Review: Structured Review Verdict File and Validator (PRD T25)

Date: 2026-11-28 · Base: `289541a` · Head: `3b728cc` · Type: review (read-only) · Reviewer: agy (`gemini-4-hydrogen-high`)

Scope: `git diff 289541a 3b728cc` = `docs/review-verdict.md`, `src/review-verdict.mjs`, and `test/review-verdict.test.mjs` (3 files, +237/-0). Brief: `tasks/agent-copilot-review-verdict.md`. Direction: `AGENTS.md` "Current direction", rule 4 (Reviewer first), and rule 10 (`.agents/skills/karpathy-guidelines/SKILL.md`). No implementation files were modified by this review.

Verdict: **accept** — no blocking defects. All brief verification commands pass (`node --check`, 11/11 in `node --test test/review-verdict.test.mjs`, and 1092/1092 in `npm test`). The docs example validates cleanly against `validateVerdict` and `parseVerdict`. An independent battery of 35 edge-case probes confirmed that `validateVerdict` adheres strictly to the documented schema without false rejections or dangerous allowances. The gate-push escalation (model score 0.65) was investigated: it reflects test suite shallowness (focusing on one positive/negative case per rule rather than exercising edge cases such as malformed findings or non-string inputs) rather than code defects, as the underlying implementation in `src/review-verdict.mjs` correctly handles those edge cases. Two should-fix findings and three notes are recorded below.

---

## Assumptions and Stated Interpretations

- **Verdict schema contract**: In accordance with `tasks/agent-copilot-review-verdict.md:19-27` and `docs/review-verdict.md`, the verdict format is a JSON object with top-level keys `verdict`, `reviewer`, `task`, `base`, `head`, `findings`, `checks`, and `unverified`.
- **Git SHA validation**: The brief requires 7-40 hex characters. Case-insensitive hexadecimal (`/^[0-9a-f]{7,40}$/i`) matches Git's standard behavior.
- **Clean accept semantics**: An `accept` verdict must contain zero `blocking` findings; `should-fix` and `note` findings are permissible on clean accepts. A `reject` verdict requires at least one `blocking` finding.
- **Zero external dependencies**: Built-in `node:path` is permitted; no external validation or schema libraries may be introduced.

---

## Lead Investigation Notes

### 1. Gate-Push Escalation (Model Score 0.65) vs Deterministic Passes
Gate-push escalated despite deterministic checks passing because the unit test suite in `test/review-verdict.test.mjs` tests only the minimal happy-path or single error instance per rule:
- `reject without a blocking finding` tests only `findings: []`. It does not test a reject with only `should-fix` or `note` findings.
- `parseVerdict` tests malformed JSON syntax (`'{not json'`), but does not test valid JSON that fails schema validation (which is explicitly documented in `docs/review-verdict.md:44-46`: *"on parsed but invalid data, it contains the parsed value and errors describes validation failures"*).
- `validateVerdict` does not test non-object inputs (e.g. `null`, `[]`, primitives), missing top-level keys (`reviewer`, `task`, `base`, `head`, `checks`, `unverified`), or invalid finding fields (non-object findings, non-integer lines, multiline summaries).

However, probe testing reveals that the implementation in `src/review-verdict.mjs` **already includes robust validation logic** for all of these cases (e.g., explicit checks for non-objects, non-integer lines, newlines in summaries, missing fields). The gap was in test suite coverage depth, not implementation correctness.

### 2. Does `validateVerdict` Reject Anything the Docs Allow?
No. All documented structures (accept with 0 findings, accept with should-fix/note findings, reject with blocking findings, null lines, integer lines, 7-40 hex shas, relative repo paths) validate cleanly.

### 3. Does `validateVerdict` Allow Anything It Should Reject?
The validator is strict and catches invalid types, extra dots in paths (`..` in any segment), absolute paths (`/`), malformed SHAs, duplicate finding IDs, invalid severities, and mismatch between verdict and blocking presence. The only minor leniency is in `reviewer`: `obj.reviewer.includes('/')` permits edge cases like `"/"`, `"/model"`, or `"agent/"` where the string contains a slash but lacks a valid agent or model name (recorded as S2).

### 4. Docs Example Validation
The example JSON embedded in `docs/review-verdict.md` was extracted and tested directly against both `validateVerdict` and `parseVerdict`. It validated with `{ ok: true, errors: [] }`.

---

## Findings

### Blocking

None.

### Should-fix

#### S1 — Test suite covers only happy paths and shallow cases, omitting negative schema checks and edge cases
- **File**: `test/review-verdict.test.mjs:35`
- **Evidence**: `test/review-verdict.test.mjs` contains 11 tests. While each bullet in the brief's acceptance criteria has an associated test, each test covers only a single condition:
  - `reject without a blocking finding` only passes `findings: []`. It does not verify that a reject having only `should-fix` or `note` findings is also rejected.
  - `parseVerdict` is only tested against syntax errors (`'{not json'`). It does not assert that valid JSON failing validation returns `{ ok: false, verdict: <parsed>, errors: [...] }`, as promised in `docs/review-verdict.md`.
  - Negative tests are missing for: `validateVerdict(null)`, `validateVerdict([])`, missing/empty `checks` or `unverified`, non-integer `line`, multiline `summary`, and invalid `reviewer`.
- **Concrete Scenario**: A regression in `parseVerdict` where `{ ...result, verdict }` is omitted or overwritten on schema failure would pass current tests because no test checks `parseVerdict` on parsed invalid data.
- **Suggested Fix**: Add negative test cases for `parseVerdict('{"verdict":"reject"}')`, `validateVerdict(null)`, `validateVerdict({ checks: [""] })`, and `findings` with non-integer line or multiline summary.

#### S2 — `reviewer` validation permits empty agent or model segments
- **File**: `src/review-verdict.mjs:14`
- **Evidence**: `typeof obj.reviewer !== 'string' || !obj.reviewer.trim() || !obj.reviewer.includes('/')`.
- **Concrete Scenario**: A reviewer value of `"/"`, `"agent/"`, or `"/model"` is non-empty and contains `/`, so it passes validation despite failing the semantic requirement of `<agent>/<model>`.
- **Suggested Fix**: Strengthen the check to verify both halves are non-empty, e.g. `const parts = obj.reviewer.split('/'); if (parts.length !== 2 || !parts[0].trim() || !parts[1].trim()) ...` or a regex `/^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._-]+$/`.

### Notes

#### N1 — Docs example validates cleanly against code
- **File**: `docs/review-verdict.md:9`
- **Summary**: The full example JSON in `docs/review-verdict.md` was verified via a dynamic test script against `validateVerdict` and `parseVerdict`. It parses and validates without errors.

#### N2 — Strict adherence to documented rules in `validateVerdict`
- **File**: `src/review-verdict.mjs:7`
- **Summary**: 35 independent synthetic edge-case tests were executed against `src/review-verdict.mjs`. All 35 passed as expected, confirming that SHAs (7 to 40 hex, case-insensitive), path security (disallowing `/` and `..`), line numbers (`null` and integers, including `0`), summaries (single-line non-empty), and clean accept semantics behave in exact accordance with the specification.

#### N3 — Karpathy Guidelines and constraints adherence
- **File**: `src/review-verdict.mjs:1`
- **Summary**: The implementation demonstrates simplicity (92 LOC total), surgical scope (only the 3 assigned files created/modified), zero external dependencies, and goal-driven execution. No out-of-scope files were modified.

---

## Checks Performed

- **Diff inspected**: `git diff 289541a 3b728cc` (+237/-0 across `docs/review-verdict.md`, `src/review-verdict.mjs`, `test/review-verdict.test.mjs`).
- **Syntax check**: `node --check src/review-verdict.mjs` → exit code 0.
- **Unit test suite**: `node --test test/review-verdict.test.mjs` → 11 tests, 11 passed, 0 failed (duration ~106ms).
- **Full test suite**: `npm test` → 1092 tests, 1092 passed, 0 failed (duration ~45.1s).
- **Docs example verification**: Extracted JSON block from `docs/review-verdict.md` and validated with `validateVerdict` and `parseVerdict` → `{ ok: true, errors: [] }`.
- **Edge-case battery (35 cases)**:
  - Non-object inputs (`null`, `"hello"`, `[]`, `{}`) → rejected with appropriate errors.
  - Top-level field presence and format (`reviewer`, `task`, `base`, `head`, `checks`, `unverified`) → all correctly validated.
  - Hex SHA lengths (6 chars rejected, 7 chars accepted, 40 chars accepted, 41 chars rejected, uppercase hex accepted).
  - Findings validation (empty IDs rejected, duplicate IDs rejected, line `null` and `0` accepted, line float/string/missing rejected, multiline/empty summary rejected, empty file or file with `..` rejected).
  - Checks/unverified elements (empty array allowed, empty strings or whitespace rejected, non-strings rejected).
  - `parseVerdict` on non-string (rejected) and invalid schema structure (returns `ok: false`, with parsed object retained).

---

## Areas Not Verified

- **Downstream integration**: PRD T25 defines the validator and file format; integration into the scheduler/evaluator (`src/assessment.mjs`, `src/plan.mjs`, server routes, dashboard UI) was explicitly out of scope for Copilot's task and remains unverified.
- **Daemon and network ports**: Ports 7317 and 7417 were not bound, and no background daemon or external network requests were made, adhering to the read-only review constraints.

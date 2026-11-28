# Review: document the should-fix rule and the verdict file requirement (PRD T29)

- **Verdict: ACCEPT** (0 blocking findings, 0 should-fix findings, 2 notes)
- **Reviewed:** base `289541a` → head `ef7a9ce` (`agent/qwen/should-fix-rule`, 2 files, +16/−0).
- **Reviewer:** `agy/gemini-3.8-flash-high`, independent review session. Read-only review; only review report and verdict files written.
- **Task Brief:** `tasks/agent-qwen-should-fix-rule.md` (committed on `main`).
- **Policy & Direction:** `AGENTS.md` "Current direction" (rule 4 "Reviewer first", rule 10 `.agents/skills/karpathy-guidelines/SKILL.md`), PRD T29 row in `docs/prd/2026-11-27-autonomous-loop.md`.

---

## Executive Summary

The changes in commit `ef7a9ce` faithfully implement the requirements specified in `tasks/agent-qwen-should-fix-rule.md` (PRD T29):
1. In `docs/orchestration-policy.md` § "Resolve findings and re-review the new revision" (lines 436–449), the structured verdict requirement (`tasks/reviews/<name>.verdict.json`) is documented, along with the precise finding severity resolution rules:
   - `blocking`: sent back to the same worker as a bounded correction (re-review required).
   - `should-fix` (small and inside brief's `Files:`): sent back to the same worker; Orchestrator may accept without full re-review when fix matches reviewer's exact suggestion (recorded in decision).
   - `should-fix` (otherwise): follow-up task linked to the review.
   - `note`: recorded only; no action required.
2. In `tasks/TEMPLATE.md` under "## Review evidence" (lines 44–45), a pointer is added directing reviewers to produce the structured verdict file `tasks/reviews/<name>.verdict.json`.
3. The diff is strictly confined to the requested documentation sections (16 insertions, 0 deletions), touching zero implementation or out-of-scope files.
4. All existing tests pass (`npm test` green, 1081/1081 tests passing).

The work adheres to the Karpathy guidelines: surgical edits, simplicity first, and goal-driven verification.

---

## Detailed Evaluation

### 1. Scope and Surgical Precision
- **Files touched:**
  - `docs/orchestration-policy.md`: +14 lines
  - `tasks/TEMPLATE.md`: +2 lines
  - Total: 2 files changed, 16 insertions(+), 0 deletions(-).
- **Out-of-scope compliance:** No code files, no configuration files (`data/roles.json`), and no agent contracts (`AGENTS.md`, `CLAUDE.md`) were touched.
- **Base check:** Base `289541a` is the direct parent of `ef7a9ce`. The brief's historical base `a47bc56` was also inspected; between `a47bc56` and `289541a` neither touched file had any modifications, making the diff identical relative to both base references.

### 2. Policy Alignment and Consistency
- **Rule 4 (Reviewer first):** The rule ensures reviewers evaluate results first, structured verdicts provide machine-readable inputs for autonomous acceptance, and the Orchestrator accepts on clean verdicts while routing blocking findings for re-review.
- **Section harmony:** The inserted severity resolution block sits directly under `### Resolve findings and re-review the new revision`, flowing naturally into the existing paragraph on returning actionable findings through Hermes. There is no contradiction with existing re-review rules or recovery policies.
- **Template placement:** In `tasks/TEMPLATE.md`, the verdict line is placed in `## Review evidence` alongside the existing instructions for reviewer duties, providing immediate visibility for incoming reviewers.

### 3. Karpathy Guidelines Review
- **Think Before Coding:** The implementation follows the exact unambiguous specifications of PRD T29 and the brief.
- **Simplicity First:** No speculative rules, extra metadata keys, or unnecessary wording were introduced. The language is concise and canonical.
- **Surgical Changes:** The diff introduces only the 16 lines needed. Surrounding paragraphs and list formatting were left untouched.
- **Goal-Driven Execution:** Verified against full test suites and focused policy validation suites.

---

## Findings

### Blocking
None.

### Should-fix
None.

### Notes

- **N1 — Forward reference to `docs/review-verdict.md`:** `docs/orchestration-policy.md:438` and `tasks/TEMPLATE.md:45` cite `docs/review-verdict.md once that document exists`. This directly reflects PRD T25 / T29 specification. `src/review-verdict.mjs` and `docs/review-verdict.md` are scheduled under T25 and are not yet present in the repository.
- **N2 — Delimited lead acceptance for should-fix items:** `docs/orchestration-policy.md:444-446` explicitly bounds the orchestrator's bypass of full re-review ("when the fix is exactly the reviewer's suggestion, and records that decision"). This prevents arbitrary bypass while avoiding unnecessary review rounds for trivial one-line fixes.

---

## Checks Performed

| Check | Command | Result |
|---|---|---|
| Full Diff Review | `git diff 289541a ef7a9ce` | Confirmed +16 lines across 2 files; matches brief scope |
| Diff Stat (Head vs Parent) | `git diff --stat 289541a ef7a9ce` | `docs/orchestration-policy.md` (14), `tasks/TEMPLATE.md` (2) |
| Diff Stat (Head vs Brief Base) | `git diff --stat a47bc56 ef7a9ce -- docs/orchestration-policy.md tasks/TEMPLATE.md` | Identical diff stat (+16 lines) |
| Full Test Suite | `npm test` | **1081 tests, 1081 pass, 0 fail, 0 skipped** (43.2 s) |
| Policy & Template Suites | `node --test test/orchestration-policy.test.mjs test/scaffold.test.mjs test/context.test.mjs` | **31 tests, 31 pass, 0 fail** |
| Policy Content Checks | In-memory verification of headings, anchor placement, and markdown lists | Clean markdown, valid heading hierarchy |
| Karpathy Guidelines Audit | Checked against `.agents/skills/karpathy-guidelines/SKILL.md` | 100% compliant with rules 1–4 |
| Verification Script | `test -s tasks/reviews/should-fix-rule-review-2026-11-28.md && node -e 'JSON.parse(require("fs").readFileSync("tasks/reviews/should-fix-rule-review-2026-11-28.verdict.json"))'` | Pass (exit code 0) |

---

## Areas Not Verified

- **Runtime / Server Execution:** No server was started on ports 7317 or 7417 (read-only constraint).
- **Network / External Dependencies:** No external network requests were made; all testing was executed against local repository fixtures and offline test runners.
- **Automated Verdict Parser:** `src/review-verdict.mjs` (PRD T25) has not yet been authored or integrated, so automated parsing of `should-fix-rule-review-2026-11-28.verdict.json` by the scheduler was verified using Node `JSON.parse` rather than the upcoming parser module.

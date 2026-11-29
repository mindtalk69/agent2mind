# Task: why the Artificial Analysis catalog has no coding/agentic index (PRD T11, research)

Type: research

## Goal
PRD "Fleet audit 2026-11-27": the cached AA catalog carries no coding or agentic index for any entry (only price
and speed), so routing has no quality signal from AA. Find the cause - our projection, the AA tier we call, or an
upstream change - and recommend the smallest fix. Report only; no code change in this task.

Files:
- tasks/reports/aa-coding-index-2026-11-29.md (new file)

## Scope
- In scope:
  - Read `src/model-evidence.mjs` (`AA_FREE_TOOL = 'aa_language_models_free'`, `AA_FREE_ENDPOINT`, `AA_FIELDS` ~line 37,
    `createAaClient` ~198, the catalog fetch ~239) and where the catalog is stored/projected
    (`src/capability-registry.mjs`, the evidence cache).
  - Inspect the cached catalog on disk (find it from the code; list which fields each entry has, counts only).
  - If an AA key is configured for this account, make at most 3 live calls through the existing client code
    (e.g. a small `node -e` importing `src/model-evidence.mjs`) to see which fields the free tool/endpoint returns
    and whether the MCP server offers another tool with coding/agentic indices (list tool names). Never print, log or
    write the key; print field names and 2-3 sample values only.
  - Answer: is the index missing upstream on this tier, dropped by `AA_FIELDS`/projection, or renamed? Cite file:line
    and the observed field names.
  - Recommend the fix (exact field names / tool name / file:line to change) and its cost (paid tier? rate limit?).
- Out of scope - do NOT touch: any src/ or data/ file, the key vault, any other file.

## Acceptance criteria
- [ ] Report with: cause (one of projection / tier / upstream rename, with evidence), observed field list, the
      recommended change with file:line, and what you could not check.
- [ ] No secret in the report or the commit.

## How to verify
```bash
test -s tasks/reports/aa-coding-index-2026-11-29.md
git diff --stat HEAD~1 -- src data   # must be empty
```

## Constraints
No new dependencies. At most 3 live AA calls. Follow `.agents/skills/karpathy-guidelines/SKILL.md`.
Budget: project default. Reviewer: muse.

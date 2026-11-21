# Task: P-L5 — skills plugin catalog research

Type: research

## Goal
Decide whether agent skills (`SKILL.md` packages) belong in the Tooling catalog (`src/tool-catalog.mjs`) as plugin entries (`scope: 'project' | 'agent'`, attach/detach semantics, and a verification step proving the target agent can read the skill) versus remaining a separate subsystem. Write `docs/skills-plugin.md` with the comparison, data shape, verification contract, and recommendation.

Files:
- docs/skills-plugin.md

## Classification and review
- Complexity: bounded architecture spike.
- Incorrect-result impact: routine (docs only).
- Base: `main` (`e287065`)

## Scope
- In scope:
  - Create `docs/skills-plugin.md` covering:
    1. **Comparison table**: Skills as a `TOOL_CATALOG` entry (`src/tool-catalog.mjs`, shared `public/catalog.js` card, `/api/tools/override` tri-state `on / off / inherit`) vs a separate skills subsystem.
    2. **What breaks if skills stay a separate subsystem**: duplicate override storage outside `tools.json`, split UI between Tooling and a second skills view, inconsistent native-agent exclusion (`resolveEffective` already forces `enabled: false, source: 'native'` for app-managed agents), and separate verification plumbing.
    3. **Catalog entry & package data shape**:
       - Tool catalog level: `{ id: 'skills', label: 'Skills', icon: 'book', kind: 'skills', scopeDefault: 'agent', defaultOn: false, install, verify }` (already seeded in `src/tool-catalog.mjs`).
       - Per-skill descriptor shape for follow-up attachment work: `{ id, name, sourcePath, scope: 'project' | 'agent', targetPaths: { [agentId]: string }, enabled, verifiedAt }`.
       - Attach/detach semantics: symlinking or copying the `SKILL.md` folder into the target agent's skills directory (or project `.claude/skills` / `.agents/skills`), respecting `appliesItself` target ownership (`P3`) and `0600` backup rules.
    4. **Verification contract (how to prove an agent can read the skill)**:
       - Static check: target `SKILL.md` exists, is readable by the target account (`fs.accessSync(file, fs.constants.R_OK)`), has valid YAML frontmatter (`name`, `description`), and contains no broken symlink.
       - Runtime/config check: the agent's skill discovery path includes the directory and the agent override in `resolveEffective('skills', ...)` resolves to `enabled: true`.
    5. **Recommendation & what is explicitly left undecided**:
       - Recommend keeping `skills` in `TOOL_CATALOG` as the single enablement/override surface (`project` default with `agent` override via `resolveEffective`), with a follow-up attachment helper for individual skill packages.
       - State what is not decided here (e.g., whether third-party skill registries are fetched remotely — recommend local/git paths only, no remote skill auto-install).

## Acceptance criteria
- [ ] the memo names the catalog entry shape, scope (`project` / `agent`) and attach/detach semantics
- [ ] it states how a skill is verified as readable by the target agent
- [ ] it lists what would break if skills stayed a separate subsystem
- [ ] it recommends one option and states what is not decided

## How to verify
```bash
test -s docs/skills-plugin.md
npm test
```

## Constraints
- Only create `docs/skills-plugin.md`; do not modify any other file.
- Do not commit `package-lock.json`.

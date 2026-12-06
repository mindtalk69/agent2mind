# Review — ppo-fu-f-policy-gemini-test (independent, opencode)

- **Task:** ppo-fu-f-policy-gemini-test — PPO follow-up F: test CLI policy GEMINI.md and owner block
- **Reviewer:** opencode/opencode-go/glm-5.3-flash
- **Base:** efea3cd993ca2c69d9c4cda6ff2662b3dc89a052 → **Head:** 6fbc32e6b2ded08995ba79eb227ed3632dd53897
- **Diff:** one new file, `test/cli-policy-owner.test.mjs` (68 lines). No src changes; the CLI
  `policy` command (`src/cli.mjs:939-1005`, GEMINI.md creation at 996-1001), the owner line
  (`src/orchestrator.mjs:19-26`) and `renderGemini` (`src/context.mjs:323-329`) already exist at base.

## Verdict

**ACCEPT** — no blocking findings.

## Findings

### N1 — owner-line assertions cover the wiring, not the block content (note)
`test/cli-policy-owner.test.mjs:60` matches only the owner sentence regex inside each contract and
`test/cli-policy-owner.test.mjs:66` compares the extracted contract with `orchestratorBlock()`
(the same generator that rendered it). This is appropriate for a wiring test — it proves the CLI
threads the resolved owner into all three files and skips GEMINI.md without one — but it would not
catch a wording change inside `orchestratorBlock()` itself. Out of scope for this brief; no action
required.

### N2 — fixture relies on PATH=root to keep agent discovery empty (note)
`test/cli-policy-owner.test.mjs:39` sets `PATH` to the fixture root, so no worker CLI is probed and
discovery returns nothing; the comment at line 31 records the intent. This is fine on this machine
and matches the "no real config read" requirement, but if the scan ever needed a helper binary
(git, sh) on PATH, behavior could drift. Observed fine here; informational only.

## Checks performed

- `git diff efea3cd993ca2c69d9c4cda6ff2662b3dc89a052 6fbc32e6b2ded08995ba79eb227ed3632dd53897` —
  exactly `test/cli-policy-owner.test.mjs`, within the brief's Files allowlist.
- `node --test test/cli-policy-owner.test.mjs` → 2/2 pass (~0.5 s).
- `npm test` → 2321 tests, 2321 pass, 0 fail (33.8 s), including the two new tests.
- Isolation audit for "no real config read": `spawnSync` env replaces the environment entirely;
  every config path in the spawned CLI resolves inside the fixture — `AGENT2MIND_DATA` →
  `paths.mjs:16-18` (strategy.json, roles.json via `role-config.mjs:34` `P.dataFile`,
  agents.json via `src/agents.mjs` `P.dataFile`), `AGENT2MIND_STATE` → `paths.mjs:9`,
  `AGENT2MIND_AGENT_HOME`/`HOME` → CATALOG/PROFILE/BASHRC (`paths.mjs:21-24`),
  `AGENT2MIND_PROJECT_ROOTS` → only the fixture project, `AGENT2MIND_DISPATCH` → a missing file
  (read failure tolerated by `src/scan.mjs:204`). No read of the repo's real `data/` or the
  operator's home is reachable on this path; the spawned process only writes inside the fixture
  project (policy docs + backups), which is removed in `t.after`.
- Behavior trace: with `policy.orchestrator: 'gemini-lead'`, `docsOwner` → `resolveOwner`
  resolves the fixture profile (`src/orchestrator-owner.mjs:14-27`), the owner line appears in
  AGENTS.md, CLAUDE.md and GEMINI.md, and GEMINI.md is created because the owner agent is `agy`
  (`src/cli.mjs:997`). With an empty policy, `docsOwner` returns null
  (`src/orchestrator.mjs:14-17`), the default contract is written and GEMINI.md is skipped.
  Both directions are asserted by the test and verified by the passing run.
- Fixture correctness: `roles.json` shape matches `normalizeRoles` passthrough
  (`role-config.mjs:87`); empty `agents: []` roster matches `load()` handling used by other
  tests (e.g. `test/scan-async.test.mjs:18`); temp dirs are cleaned per test.

## Unverified areas

- Cross-platform behavior (Windows path handling in the fixture) — repo targets Linux; not run.
- The test's behavior if a future scan revision requires a nonempty PATH helper binary — noted as N2.

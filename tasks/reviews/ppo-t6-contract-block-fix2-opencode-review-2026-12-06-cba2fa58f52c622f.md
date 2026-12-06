# Independent review — ppo-t6-contract-block-fix2 (opencode)

- Date: 2026-12-06
- Reviewer: opencode / opencode-go/glm-5.3-flash. Read-only review; no implementation file changed, no merge, no push.
- Task: PPO T6 second fix — default owner, bootstrap owner + GEMINI.md, explicit coordinators, missing model (same worker, on the T6 fix branch `agent/codex/ppo-t6-contract-block-fix2`).
- Base: `8995ecedafc4c912968697385bff394eafe1acf3`. Head: `1dfdbe7ba70d582c1a0dcf27b26bcb4bf0f68b5e` (equals this worktree's HEAD; clean tree, so tests ran against the reviewed code exactly).
- Diff reviewed: `git diff 8995ece 1dfdbe7` in full (97 insertions / 15 deletions across `src/cli.mjs`, `src/orchestrator.mjs`, `src/scaffold.mjs`, `src/strategy.mjs`, `test/orchestrator.test.mjs`).
- Surrounding context read: `src/orchestrator-owner.mjs` (resolveOwner/defaultCoordinators), `src/role-config.mjs` (loadRoles/normalizeRoles), `src/policy.mjs` (upsertPolicyPointer), `src/context.mjs` (renderAgents/renderClaude/renderGemini), `src/plan.mjs` (resolveCoordinators), `src/a2a-gateway.mjs` + `src/capabilities.mjs` (other policy.coordinators consumers), `src/scaffold.mjs` (bootstrapPlan/bootstrapApply/DOCS_ONLY), `src/strategy.mjs` buildPlan GEMINI/owner block, `src/cli.mjs` policy command, `src/scan.mjs` (project.fleet attachment).

## Verdict

**ACCEPT.** No blocking findings. The diff delivers all four acceptance criteria with a surgical change set:

1. **Default profile owner rendered** — `docsOwner()` returns non-null when either the project's `policy.orchestrator` or the machine's `roles.defaultOrchestratorProfile` is configured, and `orchestratorBlock` renders `profile \`X\` — \`agent\` / \`model\`` from it (test: "the contract names the configured default owner without a project override").
2. **Byte-identical without config** — `docsOwner` returns `null` when neither knob is set; every call site (`strategy.buildPlan:775`, `scaffold:207,323`, `cli.mjs:937`) then passes `owner = null`, exactly the base behavior. Verified by inspection: the only output-affecting template change (`|| '(model not set)'` in the owner line) is dead when `owner?.ok` is falsy; the rest of the block text is unchanged between base and head. The `raw.includes(ORCHESTRATOR_START) ? upsertOrchestrator(raw, owner) : upsertPolicyPointer(raw)` branches in cli/scaffold are behavior-identical to base when `owner === null`, because `upsertPolicyPointer` already delegates to `upsertOrchestrator(text)` (owner-less) for docs that carry the block (`src/policy.mjs:258-260`). Test: "docsOwner preserves the legacy block without a configured owner".
3. **Bootstrap agy writes GEMINI.md** — `bootstrapPlan` now creates GEMINI.md when the resolved owner's agent is `agy` and the file is missing, `GEMINI.md` was added to `DOCS_ONLY` so the docs-only rescan keeps the entry, and the cli `policy` command gains the same creation rule (test: "bootstrap creates the owner contract and Gemini instructions for an agy-owned fleet", including apply and idempotent re-plan).
4. **Explicit coordinators + missing model** — `projectOwnerInfo` honors an explicit `policy.coordinators` array in the given order (test: "the contract lists explicitly configured coordinators in their given order"), and an empty/missing model renders `(model not set)` instead of an empty backtick pair (test covers `undefined` and `''`).

Per Karpathy guidelines: the change is surgical (no drive-by edits; `context.mjs`, `policy.mjs`, `orchestrator-owner.mjs`, `plan.mjs` untouched), each behavior has a test, and no speculative extension points were added.

## Findings

### S1 — GEMINI.md creation via the cli `policy` command and full-doc byte-identity have no direct tests (should-fix)

`src/cli.mjs:976-981` adds GEMINI.md creation in the interactive `policy` command, but the new tests exercise only `bootstrapPlan`/`bootstrapApply`; nothing drives the cli path (the acceptance criterion names bootstrap, which is covered, so this is coverage margin, not a criterion miss). Likewise the "byte-identical without config" criterion is asserted only at `orchestratorBlock` level (`orchestratorBlock(docsOwner({}, {})) === orchestratorBlock()`); full rendered AGENTS.md/CLAUDE.md identity vs the legacy output rests on inspection of the diff (owner gates are null without config and the template change is dead when `owner.ok` is falsy — I verified this by reading, not by a rendering test). A small test rendering `renderAgents`/`renderClaude` with and without a configured owner, plus one cli-level GEMINI.md case, would make both claims test-enforced.

### N1 — explicit `policy.coordinators` is rendered verbatim, without the validation the plan gate applies (note)

`src/orchestrator.mjs:10` uses `Array.isArray(policy?.coordinators) ? policy.coordinators : defaultCoordinators(...)`. The rendered array is raw: no lowercase/non-empty element validation, no dedup, no union with `hermes`/`jev`. `src/plan.mjs:117-124` (`resolveCoordinators`) validates the same field strictly and always unions `NON_WORKER_COORDINATORS` into the effective set, and `src/a2a-gateway.mjs:71-74` validates array-of-strings with a default fallback. A config like `coordinators: ['Claude']` or with duplicates therefore renders into generated AGENTS.md/CLAUDE.md exactly as written while the plan gate flags it and runs a different effective set. Impact is doc-only (enforcement is separate and stricter); `src/capabilities.mjs:281` already follows the same verbatim-explicit pattern, so this is consistent with one existing consumer. A shared normalize step would keep docs and enforcement on one shape.

### N2 — `docsOwner` ignores the implicit `default` profile built from `roles.roles.orchestrator` (note)

`docsOwner` renders only when `policy.orchestrator` or `roles.defaultOrchestratorProfile` is set (`src/orchestrator.mjs:15`). A roles.json that configures only the runtime orchestrator role (`roles.roles.orchestrator.model`, settable via the Settings/role path) still gets the legacy anonymous block, although `resolveOwner` would resolve the implicit `default` profile to `claude` with that model. This looks deliberate — rendering an owner line for the implicit profile would change every existing project's docs, contradicting byte-identity-without-config — but the gate's tie to `defaultOrchestratorProfile` specifically is not documented anywhere, so a future reader may "fix" it into a behavior change. One line of comment at the gate would pin the intent.

## Checks performed

- `git diff 8995ecedafc4c912968697385bff394eafe1acf3 1dfdbe7ba70d582c1a0dcf27b26bcb4bf0f68b5e` read in full; worktree HEAD equals the head SHA and the tree is clean, so the executed tests are the reviewed code.
- `node --test test/orchestrator.test.mjs test/strategy.test.mjs` → 36 pass, 0 fail (the task's stated verification command).
- `npm test` → 2272 tests, 0 fail, 0 skipped (branch criterion "0 fail on branch" met).
- Byte-identity without config traced at every call site: `docsOwner` returns null on all four paths when `policy.orchestrator` and `defaultOrchestratorProfile` are both unset; base/head `orchestratorBlock` template diff is confined to the owner line, which is dead when `owner?.ok` is falsy; `upsertPolicyPointer` already delegates to owner-less `upsertOrchestrator` for block-bearing docs, so the new explicit branch is a no-op relative to base in that state.
- Empty/missing model and explicit-coordinator rendering verified against the new tests, which pass.
- `bootstrapPlan`/`bootstrapApply` idempotency confirmed by the test's second plan+apply cycle (skip entries for existing files; GEMINI.md not duplicated).
- `project.fleet` availability confirmed in `src/scan.mjs:461-469`, so `project.fleet?.policy` in cli is real, not guessed.
- Coordinators semantics cross-checked against `plan.mjs resolveCoordinators`, `a2a-gateway.mjs` and `capabilities.mjs` (basis for N1).

## Unverified areas

- "npm test 0 fail … merged on main": merging to main is the orchestrator's action and out of this review's scope; I verified the branch criterion only.
- Live `node src/cli.mjs policy <project> --yes` against a real agy-owned fleet project was not run (tests cover the bootstrap path; the cli path is inspection-verified only, see S1).
- Behavior under a real `data/roles.json` carrying `defaultOrchestratorProfile` across a full scan/Apply was not observed live; the docs-churn surface (every apply-true project gaining an owner line on next Apply) is inferred from code, not exercised against this machine's actual config.

# Independent review: test-servers-no-audit (codex)

- Reviewer: codebuddy/hy3
- Base: `f6ec4f0`, head: `1fbe1d4` (single commit `1fbe1d4`)
- Brief: `tasks/agent-codex-test-servers-no-audit.md`
- Guidelines: `.agents/skills/karpathy-guidelines/SKILL.md`, AGENTS.md "Current direction" rule 10
- **Verdict: accept** (no blocking or should-fix findings)

## Scope checked

`git diff f6ec4f0 1fbe1d4` changes 6 files, +40/-6:

| File | Change |
| --- | --- |
| `test/architecture-view.test.mjs:445` | adds `A2M_FLEET_AUDIT: 'off'` to spawn at :444 |
| `test/geo.test.mjs:167` | adds flag to spawn at :166 |
| `test/roles-routes.test.mjs:39` | adds flag to spawn at :38 |
| `test/scan-async.test.mjs:174` | adds flag to spawn at :171 |
| `test/startup-responsive.test.mjs:230`, `:329` | adds flag to spawns at :226, :325 |
| `test/test-server-env.test.mjs:1-34` | new scanner test |

No `src/` change, no assertion change: every hunk in the five edited tests modifies only the child `env` line. `test/agent-sessions.test.mjs:19` and `test/capacity.test.mjs:35` (both in the brief's file list) only mention `src/server.mjs` as data and were correctly left alone; the same applies to `test/plan-route.test.mjs:7` and `test/project-icon.test.mjs:54`, which the brief does not list. A repo-wide `grep -rn "server.mjs" test/` finds exactly six spawn sites, and all six now carry the flag. The flag is effective: `src/server.mjs:381` gates `startAuditSchedule` on `A2M_FLEET_AUDIT !== 'off'`, NODE_TEST_CONTEXT and NODE_ENV; three of the six sites already set `NODE_ENV=test`, but the other three (architecture-view, geo, roles-routes) did not, so the explicit flag is necessary there.

## Checks performed

1. **New test fails on base, passes on head.** Head: `node --test test/test-server-env.test.mjs` → 1 test, 1 pass, 0 fail. Base: the file does not exist in `f6ec4f0`, so I replayed the committed scanner verbatim against the base versions of all `test/*.mjs` fetched with `git show f6ec4f0:<path>` (in memory, no files written):
   ```
   BASE SCANNER RESULT: 6 missing
   test/architecture-view.test.mjs:444 missing A2M_FLEET_AUDIT: off
   test/geo.test.mjs:166 missing A2M_FLEET_AUDIT: off
   test/roles-routes.test.mjs:38 missing A2M_FLEET_AUDIT: off
   test/scan-async.test.mjs:171 missing A2M_FLEET_AUDIT: off
   test/startup-responsive.test.mjs:226 missing A2M_FLEET_AUDIT: off
   test/startup-responsive.test.mjs:325 missing A2M_FLEET_AUDIT: off
   ```
   This independently confirms the lead's note and satisfies the brief's "fails before step 1" criterion.
2. **Full suite.** `npm test` → `1..1290`, `# pass 1290`, `# fail 0`, `# cancelled 0`, `# skipped 0` (45.7 s). No server was started on 7317/7417; spawned tests use ephemeral ports.
3. **Inbox unchanged.** `wc -l ~/.config/agent2mind/coordination-inbox.jsonl`: 4145 before `npm test`, 4145 after — the acceptance criterion holds.
4. **Lead's scanner-blind-spot check.** Searched all `test/*.mjs` for spawn/fork/exec forms with variables holding the script path, spread env objects, and exec strings. The six real spawn sites all use a literal `src/server.mjs` and an inline `env: { ...process.env, ... }` object, so the scanner detects all of them (proved by the base replay). The `cp.execFile(command, args, options, cb)` calls in `scan-async.test.mjs:163` and `startup-responsive.test.mjs:210` are preload-script shims with variable commands; they never receive `src/server.mjs`. The regex at `test/test-server-env.test.mjs:21` covers `spawn`/`spawnSync`/`fork`/`exec`/`execFile`/`execSync`/`execFileSync`, including `cp.spawn(...)`. No spawn form **used** in `test/` is missed.
5. **Karpathy rules.** The change is surgical (only the env lines), the scanner is 34 lines with no dependencies or abstractions, and success is defined by a failing-before/passing-after test plus the suite and inbox checks. No scope creep beyond the brief, including the resolved "gate-push" complaint about the "(new file)" suffix — the brief does list `test/test-server-env.test.mjs (new file)`.

## Findings

### N1 (note) — `test/test-server-env.test.mjs:25`: literal-path requirement leaves a future variable-path spawn unchecked

Line 25 only accepts `src/server.mjs` or `['src', 'server.mjs']` inside the spawn arguments. Concrete scenario: a later test declares `const entry = path.join(ROOT, 'src', 'server.mjs')` and spawns `spawn(process.execPath, [entry], { env: { ...process.env, HOST: '127.0.0.1', PORT: String(port) } })`. The scanner skips that call, and the child would run the fleet-audit schedule again — the exact 2026-11-28 incident this task fixes. No such variable form exists in `test/` today, so this is a future-proofing limitation, not a current defect; the brief also explicitly limits the scan to literal forms.

### N2 (note) — `test/test-server-env.test.mjs:27`: raw-text key check ignores spread order

Line 27 searches the source text of the env object for `A2M_FLEET_AUDIT: 'off'` without modelling object-spread semantics. Concrete scenario: `env: { A2M_FLEET_AUDIT: 'off', ...process.env }` passes the scan, but if the parent shell has `A2M_FLEET_AUDIT=on`, the later spread overrides the explicit flag and the child still starts the audit schedule. All six current call sites put `...process.env` first and the flag afterwards, so none is affected.

### N3 (note) — `test/test-server-env.test.mjs:19`: only top-level `test/*.mjs` is scanned

`readdirSync(directory)` without recursion covers the flat `test/` directory. Concrete scenario: a helper placed in `test/helpers/server.mjs` that spawns `src/server.mjs` would never be inspected. `test/` currently has no subdirectories, and the brief says "reads every `test/*.mjs`", so this matches the requested scope.

## Areas not verified

- No implementer report artifact exists in the repo (`tasks/` and `reports/` have no file for this task), so the before/after proof quoted above is my own replay and head run, not a paste from the implementer's report.
- The scanner's theoretical false-positive cases (e.g. an `A2M_FLEET_AUDIT: 'off'` string in a comment or a nested object) were reasoned about but not exercised with synthetic fixtures, since the brief does not require them.
- I did not run `npm test` on base `f6ec4f0` (it would risk repeating the inbox incident the fix prevents); the "fails before" claim is based on the in-memory scanner replay only.
- Spawns of `src/server.mjs` outside `test/` were not audited; they are outside this brief's scope.

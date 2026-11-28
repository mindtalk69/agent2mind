# Independent review: test-servers-no-audit (codex `1fbe1d4` vs base `f6ec4f0`, T10c fix 2)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** test-servers-no-audit
- **Base:** `f6ec4f0` (`tasks: test servers must not run the audit schedule (codex)` — adds the brief)
- **Head:** `1fbe1d4` (`agent/codex/test-servers-no-audit`)
- **Brief:** `tasks/agent-codex-test-servers-no-audit.md` (committed on main at `f6ec4f0`)
- **Verdict:** **ACCEPT** — all six `src/server.mjs` spawn sites in `test/` now pass `A2M_FLEET_AUDIT: 'off'`, the new guard fails on base naming exactly those six sites and passes on head, `npm test` is 1,290/1,290, and the operator inbox stayed at 4,145 lines. No blocking or should-fix findings. One note records the scanner's residual literal-text limits.
- Read-only review. Only the two report files were written. No implementation file touched, no server on 7317/7417, no external network.

## Context

`src/server.mjs:381` starts `startAuditSchedule` unless `A2M_FLEET_AUDIT === 'off'` or
`NODE_TEST_CONTEXT`/`NODE_ENV === 'test'` is set. The schedule warms up once after 2.5 s
(`src/audit-schedule.mjs:253`), writes `data/fleet-audit-state.json`, refreshes provider credits, and
can post fleet-audit reports to the coordination inbox. The brief says a worktree `npm test` on
2026-11-28 started such servers and posted 24 audits to the operator's real inbox. The fix adds the
explicit audit-off flag to every `test/` spawn of `src/server.mjs` and adds a test that scans
`test/*.mjs` for a server spawn whose env omits the flag.

Note: three of the six spawn sites (`scan-async` and both `startup-responsive` workers) already had
`NODE_ENV: 'test'` at base, which already disabled the schedule; the flag is redundant there but is
required by the brief's "every place" scope and is what the new guard enforces. The sites that had
neither flag at base were `architecture-view:444`, `geo:166`, and `roles-routes:38`.

## Scope and diff

- `git diff --stat f6ec4f0 1fbe1d4` = **6 files, +40/−6**: five modified tests and one new test.
- `git diff --name-status f6ec4f0 1fbe1d4` = `M architecture-view`, `M geo`, `M roles-routes`,
  `M scan-async`, `M startup-responsive`, `A test-server-env.test.mjs`. Every path is in the brief's
  `Files:` allowlist; `test/agent-sessions.test.mjs` and `test/capacity.test.mjs` are in the list but
  only mention `server.mjs` as a string (no spawn), so leaving them unchanged matches the brief.
- No `src/` change, no assertion change, no formatting churn. Filtering the per-file diff to `+`/`-`
  lines shows only the six `A2M_FLEET_AUDIT: 'off'` env insertions (two in `startup-responsive`).
- `git diff --check f6ec4f0 1fbe1d4` is clean. `package.json`/lockfiles are unchanged; the diff adds
  no dependency and no secret. The new test imports only `node:assert/strict`, `node:fs`,
  `node:test`.
- `node --check` passes on all six changed files.

The six spawn sites and the inserted env value:

| File:line | Call | Flag placement |
|---|---|---|
| `test/architecture-view.test.mjs:444` | `spawn(process.execPath, ['src/server.mjs'], …)` | after `...process.env`, next to `A2M_ASSESSMENTS: 'off'` |
| `test/geo.test.mjs:166` | `spawn(process.execPath, ['--import', preload, 'src/server.mjs'], …)` | after `...process.env`, next to `A2M_ASSESSMENTS: 'off'` |
| `test/roles-routes.test.mjs:38` | `spawn(process.execPath, ['src/server.mjs'], …)` | after `...process.env`, next to `A2M_ASSESSMENTS: 'off'` |
| `test/scan-async.test.mjs:171` | `cp.spawn(process.execPath, ['--import', preload, 'src/server.mjs'], …)` | after `...process.env`, next to `A2M_ASSESSMENTS: 'off'` |
| `test/startup-responsive.test.mjs:226` | `cp.spawn(process.execPath, ['--import', preload, 'src/server.mjs'], …)` | after `...process.env`, next to `A2M_ASSESSMENTS: 'off'` |
| `test/startup-responsive.test.mjs:325` | `cp.spawn(process.execPath, ['--import', preload, 'src/server.mjs'], …)` | after `...process.env`, next to `A2M_ASSESSMENTS: 'off'` |

The explicit value comes after `...process.env` in every case, so an inherited `A2M_FLEET_AUDIT` in
the parent process cannot override it.

## Brief verification

| Brief item | Result | Evidence |
|---|---|---|
| Every `test/` spawn of `src/server.mjs` passes `A2M_FLEET_AUDIT: 'off'` | **pass** | A `spawn\|fork\|exec(File)(Sync)` grep over `test/` finds exactly the six calls above as server starts; each has the flag after the env spread. No test spawns a server through a helper, `bin/serve.sh`, or an `exec` string. |
| New test reads every `test/*.mjs` and finds spawn/fork/exec calls including `src/server.mjs` (or `'src', 'server.mjs'`) | **pass** | `test/test-server-env.test.mjs:19-25` reads each top-level `.mjs`, matches `spawn/fork/exec/execFile` (+`Sync`), balances the call, and tests the argument text for `src/server.mjs` or the joined `'src', 'server.mjs'` form. On the current tree it finds all six sites. |
| New test fails naming file:line when the env object lacks `A2M_FLEET_AUDIT` | **pass** | Head run: `node --test test/test-server-env.test.mjs` → 1 test, 1 pass, 0 fail. Base run (below) names all six. |
| New test fails on today's main before step 1 | **pass** | `git archive f6ec4f0` into a throwaway dir + the head test file → 1 test, 0 pass, 1 fail, listing `test/architecture-view.test.mjs:444`, `geo:166`, `roles-routes:38`, `scan-async:171`, `startup-responsive:226`, `startup-responsive:325` as missing `A2M_FLEET_AUDIT: 'off'`. |
| New test passes after step 1 | **pass** | Head run above: 1/1 pass. The scanner source is identical between the two runs; only the six env lines changed. |
| `npm test` green | **pass** | `1..1290`, `# tests 1290`, `# pass 1290`, `# fail 0`, `# cancelled 0`, `# skipped 0`, `# todo 0`, exit 0, 18.8 s. |
| Inbox line count unchanged after `npm test` | **pass** | `wc -l ~/.config/agent2mind/coordination-inbox.jsonl` = 4,145 before and 4,145 after. |
| No new dependency / no secret / no source change | **pass** | Six test files only; `package.json` unchanged; new test imports Node built-ins only; no key/token in the diff. |

Base failure output (throwaway archive of `f6ec4f0`, head test file copied in):

```text
not ok 1 - dashboard child processes explicitly disable the fleet audit schedule
  error: |-

    test/architecture-view.test.mjs:444 missing A2M_FLEET_AUDIT: 'off'
    test/geo.test.mjs:166 missing A2M_FLEET_AUDIT: 'off'
    test/roles-routes.test.mjs:38 missing A2M_FLEET_AUDIT: 'off'
    test/scan-async.test.mjs:171 missing A2M_FLEET_AUDIT: 'off'
    test/startup-responsive.test.mjs:226 missing A2M_FLEET_AUDIT: 'off'
    test/startup-responsive.test.mjs:325 missing A2M_FLEET_AUDIT: 'off'
```

Head run:

```text
# Subtest: dashboard child processes explicitly disable the fleet audit schedule
ok 1 - dashboard child processes explicitly disable the fleet audit schedule
1..1
# tests 1
# pass 1
# fail 0
```

## Runtime check

To confirm the flag actually stops the schedule (not just that the env string is present), I booted
`src/server.mjs` in a throwaway state/data/home with `NODE_ENV`/`NODE_TEST_CONTEXT` unset (so the
`NODE_ENV` fallback could not mask the result) and empty project roots:

- With `A2M_FLEET_AUDIT=off`: the child was alive after 4.5 s (past the 2.5 s warmup), and there was
  **no** `data/fleet-audit-state.json`, no `data/fleet-audit/`, and no `coordination-inbox.jsonl`.
- Control with `A2M_FLEET_AUDIT=on`: within 4.5 s the warmup wrote
  `data/fleet-audit-state.json` =
  `{"lastAuditAt":"2026-11-28T16:17:26.813Z","lastCreditsAt":"2026-11-28T16:17:26.813Z","lastStatus":{}}`
  plus `data/provider-credits.json`.

Both probes used an ephemeral `PORT=0`, temp `AGENT2MIND_*`, no keys, and no project roots; no
external network request was made. This isolates the schedule's warmup and shows the env flag, not
the test's `NODE_ENV`, is what suppresses it.

## Findings

No blocking findings. No should-fix findings. One note:

### N1 (note) — the guard is a literal-text scan: a script path held in a variable or split across a concatenation is skipped, and a spread-provided flag is a false positive

**File:** `test/test-server-env.test.mjs:25` (path match) and `:27` (flag match)

**Concrete scenario.** If a future test writes any of these forms, `line 25`'s regex
(`\bsrc\/server\.mjs\b|['"]src['"]\s*,\s*['"]server\.mjs['"]`) does not match, the loop `continue`s,
and the missing env is never reported:

```js
const SCRIPT = 'src/server.mjs';
spawn(process.execPath, [SCRIPT], { env: { ...process.env } });

spawn(process.execPath, ['src/' + 'server.mjs'], { env: { ...process.env } });
```

I probed the scanner with throwaway fixtures: both forms above were **not** flagged, while
`path.join('src', 'server.mjs')`, the array form `'src', 'server.mjs'`, and an
`exec('node src/server.mjs', …)` string **were** detected. Conversely, an env that gets the flag from
a spread (`env: { ...process.env, ...AUDIT_OFF }` where `AUDIT_OFF` contains
`A2M_FLEET_AUDIT: 'off'`) is flagged as missing — fail-closed noise, not a miss. There is also no
positive lower bound: if every server spawn in `test/` were refactored to a non-literal form, the
test would pass vacuously.

**Why this is a note, not blocking.** The brief explicitly permits a simple text scan ("text scan of
the call and the following ~15 lines is fine") and asks it to fail on today's main. No spawn form
used in `test/` today is missed: all six sites pass a literal `'src/server.mjs'`, and the base run
names exactly those six. The residual needs a form that does not exist yet. A cheap optional
hardening would be to assert a positive number of detected server spawns, or also fail when
`src/server.mjs` appears in a file without a detected spawn; neither is required by the brief.

## Karpathy guidelines (AGENTS.md "Current direction" rule 10)

1. **Think before coding.** The change is limited to the six spawn env objects plus one guard; the
   server condition (`src/server.mjs:381`) is used as the contract, and no source change or new
   config was introduced.
2. **Simplicity first.** The guard is a 34-line self-contained test with one small helper
   (`body`, a string/comment-aware delimiter matcher) and no new dependency or abstraction. It is
   slightly more than the brief's suggested ~15-line text scan but still small and local.
3. **Surgical changes.** Five one/two-line env insertions and one new test; no assertion, formatting,
   or adjacent-test edits; the two brief-listed files with no spawn are untouched.
4. **Goal-driven execution with a verify step.** The new test is the regression proof: it fails on
   base naming the six sites, passes on head, and the full suite plus the inbox invariant were run.

## Checks performed

- `git diff f6ec4f0 1fbe1d4` read in full; `--stat`/`--name-status`; `git diff --check`; scope is the
  brief's six `Files:` paths only.
- Every `spawn`/`fork`/`exec`/`execFile` (+`Sync`) call in `test/` enumerated; exactly six reference
  `src/server.mjs`, all literal; each now has `A2M_FLEET_AUDIT: 'off'` after `...process.env`.
- Per-file `+`/`-` diff filtered: only env additions; no assertion changes.
- `node --test test/test-server-env.test.mjs` on head → 1 pass, 0 fail.
- New test against a `git archive f6ec4f0` tree → 1 fail, naming all six spawn sites with `file:line`.
- Synthetic scanner probes for variable path, split literal, joined literal, exec string, and
  spread-provided flag (results in N1).
- Runtime probes for `A2M_FLEET_AUDIT=off` vs `on` with `NODE_ENV` unset (results above).
- `npm test` → 1,290 tests, 1,290 pass, 0 fail, 0 cancelled, 0 skipped, 0 todo, exit 0, 18.8 s.
- Inbox `wc -l` = 4,145 before and after `npm test`.
- `node --check` on all six changed files → OK.
- `package.json`/lockfiles unchanged; no new dependency or secret.
- No implementation file touched; `git status` clean except the two review report files. The
  pre-existing listeners on 7317/7417 were not started or touched; all test/probe servers used
  ephemeral ports; no external network.

## Unverified

- The implementer's own before/after transcript is not committed on the branch (the commit body is
  only the brief heading). All evidence above was reproduced independently, not copied from the
  implementer.
- The exact 2026-11-28 incident path into the operator's real inbox (e.g. whether
  `AGENT2MIND_COORDINATION_INBOX` was inherited from the parent shell) was not reconstructed. The
  suppression itself was proven directly at runtime; the incident reconstruction was not.
- Future non-literal spawn forms covered by N1 are untested by the guard; no current test uses them.
- Test runners or scripts outside this repo's `test/` that may spawn the dashboard were not audited;
  the brief scopes the fix to `test/`.

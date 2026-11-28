# Independent review: cli-lazy-scan (codex `2e44631` vs base `bac6d5a`)

- **Reviewer:** `dsh/deepseek-flash`
- **Task:** `cli-lazy-scan` (brief `tasks/agent-codex-cli-lazy-scan.md`, committed on main at `bac6d5a`)
- **Base:** `bac6d5a` (`tasks: follow-ups - notices T10d+, startup responsiveness (flaky scan-async + T13e), lazy CLI scan` — adds the brief)
- **Head:** `2e44631` (`agent(codex): agent/codex/cli-lazy-scan`)
- **Verdict:** **ACCEPT** — the module-level `scanAll()` is gone; every former use of `scan`/`strategy`/`health` is served by `getScan`/`getStrategy`/`getHealth`; commands that never use the scan provably never call `scanAll`; `audit` no longer passes a scan to `runFleetAudit` and its `home` fallback is byte-identical (`scanAll()` returns `home: P.HOME`); `plan`/`apply`/`lane`/`audit` output is unchanged; the new test fails on base and passes on head. No blocking or should-fix findings. Two notes record an `audit` name-resolution limitation and the non-memoised `getHealth`.
- Read-only review. Only the two report files were written. No implementation file touched, no server on 7317/7417, no external network. All probes used isolated temp `HOME`/`AGENT2MIND_*` state and were cleaned up.

## Context

The brief targets the T10a+ leftover recorded in the PRD (`docs/prd/2026-11-27-autonomous-loop.md:100`: "`cli.mjs` module-level `scanAll()` runs for every command and may write `cli-models.json`"). At base, `src/cli.mjs:56-60` runs `const scan = scanAll()`, then builds `rows`, `health` and `strategy` at module load, so `--help`, `key show`, `workplan list`, `provider add` and the `hermes`/`claude-hooks` early-exit commands all paid a full synchronous machine scan (and possible `cli-models.json` write) before doing anything. The brief asks to replace that with a memoised getter used at every current `scan` site, to stop commands that never use the scan from calling it, and to keep behaviour and output identical.

## Scope and diff

- `git diff --stat bac6d5a 2e44631` = **2 files, +143/−25**: `src/cli.mjs` (+45/−25) and new `test/cli-lazy-scan.test.mjs` (+98/−0).
- `git diff --name-status` = `M src/cli.mjs`, `A test/cli-lazy-scan.test.mjs`. Both are in the brief's `Files:` allowlist (`tasks/agent-codex-cli-lazy-scan.md:9-11`); no other file is touched. No new dependency, no secret, no `package.json` change.
- `git diff --check` is clean. `node --check src/cli.mjs` passes.
- The lead note about `gate-push` flagging the new test file is a **known `(new file)` false positive**: `test/cli-lazy-scan.test.mjs` is explicitly listed in the brief's `Files:` allowlist, so it is in scope.

## What changed

`src/cli.mjs:56-64` now holds:

```js
let cachedScan;
const getScan = () => (cachedScan ??= scanAll());
let cachedStrategy;
const getStrategy = () => (cachedStrategy ??= S.loadStrategy(getScan()));

function getHealth() {
  const rows = [];
  for (const p of getScan().projects) { try { rows.push(...parseRoutingLog(fs.readFileSync(path.join(p.dir, 'tasks', 'ROUTING-LOG.md'), 'utf8'))); } catch {} }
  return fleetHealth(rows);
}
```

Every former module-level use is routed through those getters (base line → head site):

| Base | Head | Command / scope |
|---|---|---|
| `:56-60` `scan`/`rows`/`health`/`strategy` | `:56-64` | module-level declarations replaced |
| `:63-69` `scan`, `health` | `:68-69` | `scan` command local `scan`/`health` |
| `:85`, `:96` | `:92`, `:103` | `plan`, `apply` → `getStrategy()`, `getScan()` |
| `:154-199` | `:159` (`const scan = getScan()`) | `lane` |
| `:224-227` | `:232`, `:236` | `audit`: name lookup via `getScan()`, `runFleetAudit` without `scan` |
| `:236` | `:243` | `sweeps` |
| `:334-380` | `:344`, `:373` | `assign` |
| `:498-633` | `:510`, `:527`, `:588`, `:635`, `:645` | `workplan` `fleetFor`/validate/gate |
| `:721-734` | `:733`, `:739`, `:748` | `bootstrap` |
| `:765-770` | `:779`, `:784` | `tooling` |
| `:827-828` | `:841` | `new` |
| `:842-850` | `:856-866` | `policy` |
| `:894-901` | `:911`, `:919` | `ladder` |
| `:925-926` | `:943` | `context` |
| `:960-1045` | `:979`, `:1007`, `:1058`, `:1065` | `provider list/show/remove/bind/env` |
| `:1053` | `:1073` | `export` |

A grep for bare `scan`/`strategy`/`health` at head shows only the local `const scan = getScan()` bindings, the `scan` parameter of `readLaneRunEvidence`, and `getScan`/`getStrategy`/`getHealth` calls — no dangling reference to the removed module-level bindings.

The `audit` block is the only structural refactor. Base resolved a project name with `path.resolve(arg ? ((scan.projects || []).find(...)?.dir || path.resolve(arg)) : process.cwd())`; head uses `arg && path.basename(arg) === arg ? getScan().projects.find(...) : null` and then `path.resolve(project?.dir || arg || process.cwd())` (`src/cli.mjs:232-233`). This preserves "a scan project name wins over a same-named local path" while letting a path-shaped argument skip the scan.

## Verification

### Brief "How to verify"

| Command | Result |
|---|---|
| `node --check src/cli.mjs` | **pass** (exit 0) |
| `node --test test/cli-lazy-scan.test.mjs` | **pass** — `1..4`, `# tests 4`, `# pass 4`, `# fail 0`, ~7.6 s |
| `npm test` | **pass** — `1..1346`, `# tests 1346`, `# pass 1346`, `# fail 0`, `# cancelled 0`, `# skipped 0`, `# todo 0`, exit 0, ~19.5 s |

### The new test is a real regression test

Running the head test file against a `git archive bac6d5a` tree (base `src/cli.mjs`, head test):

```text
not ok 1 - help, workplan list, and provider key show run with machine scans disabled
not ok 2 - audit scans for a project name and skips the scan for a directory
ok     3 - scan --json keeps the existing scan output
ok     4 - export reuses a single scan for strategy and health
# tests 4  # pass 2  # fail 2
```

The two failures are exactly the lazy-scan behaviours: on base, `--help`/`workplan list`/`provider key show` and `audit <dir>` throw `unexpected machine scan` from the module-level `scanAll()` (`base src/cli.mjs:56`). Tests 3 and 4 pass on base because base's one eager scan happens to consume the single allowed call. On head all four pass. This is the brief's acceptance check (test fails when `scanAll` is stubbed to throw for a no-scan command; `scan --json` still works).

### Scan-free commands provably never call `scanAll`

I repeated the test's technique independently across more commands: an `--import` preload registered a loader that replaces `src/scan.mjs` and makes `scanAll()` throw `unexpected machine scan`; commands ran in an isolated `HOME`/`AGENT2MIND_*` fixture with an empty `PATH`. Results:

- **No sentinel, command succeeded (scan-free):** `--help`/unknown command, `stacks`, `workplan list --json`, `workplan show <missing>`, `coordination --json`, `coordinate --type <invalid>` (exit 2 for the invalid type only), `key show`, `key aa show`, `hermes help`, `claude-hooks` (dry run), `provider add`, `provider key show`, `provider key rm`, `assign --complete`.
- **Sentinel raised (scan required, as intended):** `scan`, `plan`, `provider list --json`, `provider env`. `audit <project-name>` is allowed to scan (the committed test permits exactly 1 call).

This matches the brief's "check each: `hermes`, `claude-hooks`, `provider ...` vault-only subcommands, `workplan`, help/unknown". `hermes` (`src/cli.mjs:51`) and `claude-hooks` (`:52-54`) exit before the getters are defined/used, so they cannot scan.

### `audit` no longer passes `scan` — home fallback is identical

`runFleetAudit` uses the argument only for `home` (`src/audit-schedule.mjs:47`: `home: scan?.home ?? P.HOME`). `scanAll()` returns `home: P.HOME` (`src/scan.mjs:555`), so omitting `scan` falls back to exactly the same value. The audit JSON from base and head was byte-identical after normalizing its per-run `generatedAt` timestamp (see below). `readLaneRunEvidence` still passes `scan` to `runFleetAudit` for `lane --reverify`; that path is unchanged and correct.

### Output of `plan`/`apply`/`lane`/`audit` (and the rest) is unchanged

I ran base (`bac6d5a`) and head (`2e44631`) from separate `git archive` trees with identical isolated fixtures (`HOME`, `AGENT2MIND_DATA/STATE/PLANS/PROVIDERS/PROJECT_ROOTS/DISPATCH`, empty `PATH`, `TZ=UTC`) and diffed stdout/stderr/exit code:

- **Byte-identical:** `scan`, `plan`, `apply` (preview), `lane`, `export`, `context`, `provider list --json`, `workplan list --json`, `--help`, `key show`, `provider key show`, `apply --claude-md`, `bootstrap`, `bootstrap --all`, `tooling`, `policy`, `lane --json`, `stacks`, `provider add/bind/env/remove`, `sweeps --script`.
- **Difference only in inherent nondeterminism, not behaviour:** `audit`/`ladder`/`sweeps` differ only in the wall-clock `generatedAt`/`generated` field; `apply --yes` differs only in backup filenames (timestamp + UUID); `assign`/`coordination` differ only in random correlation UUIDs and `ageMs`; `new` differs only in the line number inside an error stack trace.

In particular, `plan`, `apply` (preview), `lane` and `audit` are unchanged, as the lead asked.

### AGENTS.md rule 10 (karpathy-guidelines)

- **Think before coding:** the audit name-vs-path decision is stated in a comment (`src/cli.mjs:230`), and the `home` fallback is safe because `scanAll()` already returns `P.HOME`.
- **Simplicity first:** three small memoised getters, no abstraction, no new dependency, no speculative feature.
- **Surgical changes:** only `src/cli.mjs` and the brief's new test; the only non-substitution change is the audit path/name split required to make `audit <dir>` scan-free.
- **Goal-driven:** the committed test is the acceptance check and fails on base.

## Scan-using commands (the brief asked for this list)

- **Uses the scan:** `scan` (`getScan`+`getHealth`); `plan`, `apply`, `export`; `lane`, `sweeps`; `audit <project-name>`; `assign <project>`; `workplan validate|gate|mark-dispatched`; `bootstrap`/`bootstrap --all`; `tooling`; `policy`; `ladder`, `context`; `provider list|show|remove|bind|env`; `new`.
- **Never uses the scan:** `hermes`, `claude-hooks`, `key`/`key aa ...`, `provider add`, `provider key show|set|rm`, `workplan list` and the workplan actions that do not call `fleetFor` (`draft`, `prepare`, `submit`, `review`, `authorize`, `cancel`, `accept`, `amend`, `skill`, `task-review`, `accept-task`), `assign --complete`, `coordination`, `coordinate`, `stacks`, help/unknown, and `audit` with no argument or a path-shaped argument (absolute, or containing a separator).

## Findings

No blocking findings. No should-fix findings. Two notes.

### N1 (note) — `audit <bare-relative-dir>` still calls `scanAll()`

**File:** `src/cli.mjs:232`

**Concrete scenario.** With cwd `/work` and an ordinary directory `/work/sample` (not a scan project), `node src/cli.mjs audit sample --json` evaluates `path.basename('sample') === 'sample'`, so it calls `getScan()` to look for a scan project named `sample`; finding none, it audits `path.resolve('sample')`. If the machine scan is slow or throws, this bare-relative-directory form pays/fails for a scan even though it is a directory. `node src/cli.mjs audit ./sample --json` (or an absolute path) skips the scan. This is **not a regression** — base always scanned — and the lookup is needed to keep the documented "a scan project name wins over a same-named local directory" precedence, so it is a limitation of the optimisation rather than a defect. The committed test covers the absolute-directory form (`test/cli-lazy-scan.test.mjs:86`) but not this relative form.

### N2 (note) — `getHealth()` recomputes instead of memoising

**File:** `src/cli.mjs:61`

**Concrete scenario.** `getScan` and `getStrategy` are memoised; `getHealth` is a plain function that re-reads every project's `tasks/ROUTING-LOG.md` and calls `fleetHealth(rows)` on each call. Today it is called at most once per invocation (`scan` at `:69`, `export` at `:1073`), so there is no repeated machine scan (it calls the cached `getScan()`) and output matches base exactly. A future command that calls `getHealth()` twice would repeat the routing-log read. Note only; no change needed for this brief.

## Unverified

- The implementer's own completion report/transcript and the brief's requested "which commands use the scan" list are **not committed on the branch** (the commit body repeats only the brief heading). This review independently derives the list above.
- The exact `gate-push` scope output was not reproduced (the scope tool was not available in this session); the lead's note identifies the `(new file)` false positive and the brief's `Files:` list confirms the test is in scope.
- The wall-clock speed-up of skipping a real machine scan was not measured; correctness of laziness is proven, not the magnitude of the saving.
- Output comparison used an isolated fixture with no installed agent CLIs and no session logs. A populated production home (many agents, session logs, credit files) was not exercised; the only `audit` input that changed (`home`) was proven equal.
- Commands that need the scan were compared structurally and in the fixture; a real `lane --reverify` run against live run evidence was not performed (it still passes `scan` to `runFleetAudit` as before).

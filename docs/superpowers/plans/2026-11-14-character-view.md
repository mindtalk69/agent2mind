# Character View Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an optional, state-driven Character view to each worker agent panel on the Architecture map, with per-agent and global toggles and a real task `category`.

**Architecture:** A pure module (`public/agent-character.js`) owns preferences, archetype assignment and the state → pose mapping; a small DOM controller in the same file applies its output as `data-*` attributes on the existing `<article data-arch-agent>`. CSS keyframes play loops from those attributes; GSAP plays one-shot reactions and the card ↔ character switch on separate wrapper elements. The backend adds `category` to live task records from a `Type:` line in the task brief.

**Tech Stack:** Node ≥20 ESM (`node --test`), vanilla browser scripts in the `(function (root) {…})` pattern, inline SVG, CSS keyframes, GSAP 3.12.5 core (already loaded). No new dependency.

**Spec:** `docs/superpowers/specs/2026-11-14-character-view-design.md`

## Global Constraints

- No new runtime dependency, CDN script, build step, WebGL or canvas for characters.
- Anime.js animates nothing in this feature. CSS and GSAP never target the same element.
- Animation code never writes to `LIVE_STORE`, `EXEC_MODEL` stores or task records, and no callback completes, delays or changes a task.
- Category comes only from a declared `Type:` / `taskType`; never from labels, branch names or output.
- Only existing glyphs in `public/logos.js` are used as provider marks.
- Workers only: Orchestrator, Hermes and JEV panels are unchanged.
- Panel outer width and height are identical in card and character view.
- Browser modules stay importable by `node:test` (no top-level `window`/`document` access).
- `npm test` green and `node --check` on every changed JS file before a task is called done.
- Work on branch `feat/character-view`. **Do not commit, push or merge unless the operator asks**; each task ends by reporting `git diff --stat` instead.
- Orchestrator exception (authorised by the operator 2026-11-14): record it with `node src/cli.mjs assign` before Task 1 and close it with `assign --complete` after Task 8.

## Review Focus

1. **Stale or disconnected source while a task was running** → character shows the unknown pose and a freshness label, never the working loop. (Task 2 test.)
2. **Corrupt, old-version or unavailable `localStorage`** → every agent shows the card and the page does not throw. (Task 2 test.)
3. **Agent removed from the fleet, then re-added** → same archetype, and its saved preference still applies. (Task 2 test.)
4. **Burst of state changes (queued → running → waiting → running inside 300 ms)** → one pose change at the end, at most one reaction, no flicker. (Task 5 test.)
5. **Tab hidden during a completion, then shown** → settled pose with no replayed success gesture. (Task 5 test.)

---

### Task 0: Branch and exception record

- [ ] **Step 1:** `git switch -c feat/character-view`.
- [ ] **Step 2:** Write `tasks/character-view.task.json` (task id `character-view`, `taskType: "ui"`, the `Files:` list = every file named in Tasks 1–8, verify `npm test`, limits as authorised by the operator) and run `node src/cli.mjs assign agent2mind --task tasks/character-view.task.json`. Expected: decision `orchestrator-exception` recorded. If the gate refuses, stop and report its output.

### Task 1: Task category in live and simulation records

**Files:**
- Modify: `src/live-state.mjs` (`taskBase`, `normalizeDispatchTask`, `normalizeOrcaTask`), `src/runs.mjs` (`listRuns`), `public/exec-model.js` (`ensureTask`, `baseScript`), `tasks/TEMPLATE.md`
- Test: `test/live-state.test.mjs`, `test/task-category.test.mjs` (new), `test/exec-model.test.mjs`

**Interfaces:**
- Produces: `categoryFor(taskType: string|null) → 'implementation'|'research'|'testing'|'review'|'documentation'|'integration'|null` exported from `src/live-state.mjs`; `parseBriefType(text: string) → string|null` exported from `src/runs.mjs`; every live and simulation task record gains `taskType: string|null`, `category: <as above>`, `categorySource: 'brief'|'orca'|'simulation'|null`.

- [ ] **Step 1: Write failing tests**

```js
// test/task-category.test.mjs
test('categoryFor maps declared types and nothing else', () => {
  for (const t of ['ui', 'api', 'core', 'perf', 'tail', 'migration']) assert.equal(categoryFor(t), 'implementation');
  assert.equal(categoryFor('research'), 'research');
  assert.equal(categoryFor('tests'), 'testing');
  assert.equal(categoryFor(' TESTS '), 'testing');
  assert.equal(categoryFor('review'), 'review');
  assert.equal(categoryFor('docs'), 'documentation');
  assert.equal(categoryFor('integration'), 'integration');
  for (const t of [null, undefined, '', 'fix the tests', 'unknown']) assert.equal(categoryFor(t), null);
});
test('parseBriefType reads only an explicit Type: line', () => {
  assert.equal(parseBriefType('# Brief\nType: tests\nFiles: a.js'), 'tests');
  assert.equal(parseBriefType('**Type:** docs'), 'docs');
  assert.equal(parseBriefType('Write tests for the type checker'), null);
  assert.equal(parseBriefType(''), null);
});
test('a dispatch run without a Type line has no category', () => {
  const t = normalizeDispatchTask({ id: 'p/x@1', project: 'p', worktree: 'x', state: 'running', agent: 'pi' });
  assert.equal(t.category, null); assert.equal(t.categorySource, null);
  const u = normalizeDispatchTask({ id: 'p/y@1', project: 'p', worktree: 'y', state: 'running', agent: 'pi', taskType: 'docs' });
  assert.equal(u.category, 'documentation'); assert.equal(u.categorySource, 'brief');
});
```

Add to `test/exec-model.test.mjs`: a `task.assigned` event with `category: 'testing'` yields `store.tasks[id].category === 'testing'` and `categorySource === 'simulation'`; without it, both are `null`.

- [ ] **Step 2:** Run `node --test test/task-category.test.mjs test/exec-model.test.mjs`. Expected: FAIL (`categoryFor` not exported).
- [ ] **Step 3:** Implement `categoryFor` (trim + lower-case, then the table in the spec) and thread `taskType`/`category`/`categorySource` through `taskBase`. `normalizeDispatchTask` passes `run.taskType` with source `'brief'`; `normalizeOrcaTask` passes `task.taskType` with source `'orca'`.
- [ ] **Step 4:** Implement `parseBriefType` (first line matching `/^\s*\**Type:\**\s*([a-z-]+)\s*$/im`) and have `listRuns` set `taskType` from `<worktree>/.agent-task.md` using the existing `readSafe`.
- [ ] **Step 5:** In `public/exec-model.js`, `ensureTask` stores `category` (validated against the six names) and `categorySource: 'simulation'`; give `baseScript` tasks T1 `implementation`, T2 `testing`, T3 `documentation`.
- [ ] **Step 6:** Add a `Type:` line with the allowed values to `tasks/TEMPLATE.md`.
- [ ] **Step 7:** Run `npm test`. Expected: all pass, count = previous + new tests.
- [ ] **Step 8:** Report `git diff --stat`; no commit.

### Task 2: Pure character module

**Files:**
- Create: `public/agent-character.js`
- Test: `test/agent-character.test.mjs` (new)

**Interfaces:**
- Consumes: task fields from Task 1.
- Produces (on `window.AGENT_CHARACTER`, and as the module's exports under `node:test`, same pattern as `public/agent-identity.js`):
  - `ARCHETYPES = ['orbital-drone','rounded-explorer','geometric-sentinel','floating-prism','compact-assistant']`
  - `archetypeFor(agentId: string, overrides?: Record<string,string>) → string`
  - `variantFor(attemptId: string|null) → 0|1|2`
  - `memoryStore()` and `createPrefs(storage?) → { viewFor(id) → 'card'|'character', setAgent(id, view), setAll(view), globalState(ids: string[]) → 'all'|'none'|'mixed', snapshot() }` with key `a2m-characters/v1` and shape `{ version: 1, default, agents }`
  - `poseFor(input) → { base, activity, variant, label, reasonText, count, known, showPass, showTool }` where `input = { state, known, freshnessLabel, lastResult, activeCount, category, attemptId, verification, tool, reason, stateLabel }`
  - `base ∈ 'unknown'|'idle'|'queued'|'working'|'paused'|'decision'|'settled'|'fault'`; `activity ∈ 'implementation'|'research'|'testing'|'review'|'documentation'|'integration'|'neutral'|null`
  - `reactionFor(prevBase, nextBase, { replay: boolean }) → 'acknowledge'|'success'|'fault'|'wind-down'|null`

- [ ] **Step 1: Write failing tests**

```js
test('archetype is a pure function of the id, stable under reordering and re-adding, overridable', () => {
  const ids = ['codex', 'pi', 'opencode', 'dsh', 'agy', 'muse'];
  const a = ids.map((id) => archetypeFor(id));
  const b = [...ids].reverse().map((id) => archetypeFor(id)).reverse();
  assert.deepEqual(a, b);
  assert.ok(a.every((x) => ARCHETYPES.includes(x)));
  assert.equal(archetypeFor('pi', { pi: 'floating-prism' }), 'floating-prism');
  assert.equal(archetypeFor('pi', { pi: 'not-a-shape' }), archetypeFor('pi'));
});
test('prefs: individual, global, mixed, overrides after global, new agents follow default', () => {
  const p = createPrefs(memoryStore());
  assert.equal(p.viewFor('pi'), 'card');
  p.setAgent('pi', 'character');
  assert.equal(p.globalState(['pi', 'codex']), 'mixed');
  p.setAll('character');
  assert.equal(p.globalState(['pi', 'codex']), 'all');
  assert.equal(p.viewFor('brand-new-agent'), 'character');
  p.setAgent('codex', 'card');
  assert.equal(p.globalState(['pi', 'codex']), 'mixed');
  assert.equal(p.viewFor('codex'), 'card');           // still card after codex leaves and returns
  p.setAll('card');
  assert.deepEqual(p.snapshot().agents, {});
  assert.equal(p.globalState([]), 'none');
});
test('prefs survive reload and tolerate corrupt, future-version or blocked storage', () => {
  const s = memoryStore(); createPrefs(s).setAgent('pi', 'character');
  assert.equal(createPrefs(s).viewFor('pi'), 'character');
  s.setItem('a2m-characters/v1', '{not json'); assert.equal(createPrefs(s).viewFor('pi'), 'card');
  s.setItem('a2m-characters/v1', JSON.stringify({ version: 99, default: 'character' })); assert.equal(createPrefs(s).viewFor('pi'), 'card');
  const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } };
  const t = createPrefs(blocked); t.setAgent('pi', 'character'); assert.equal(t.viewFor('pi'), 'character');
});
test('every execution state maps to its pose', () => {
  const pose = (o) => poseFor({ known: true, activeCount: 1, ...o });
  const table = { queued: 'queued', verifying_assignment: 'queued', dispatching: 'queued', assigned: 'queued', running: 'working',
    waiting: 'paused', blocked: 'paused', verifying: 'paused', awaiting_review: 'paused', cancelling: 'paused',
    awaiting_orchestrator: 'decision', awaiting_human: 'decision' };
  for (const [state, base] of Object.entries(table)) assert.equal(pose({ state }).base, base, state);
  assert.equal(poseFor({ known: true, activeCount: 0 }).base, 'idle');
  assert.equal(poseFor({ known: true, activeCount: 0, lastResult: 'completed' }).base, 'settled');
  assert.equal(poseFor({ known: true, activeCount: 0, lastResult: 'failed' }).base, 'fault');
  assert.equal(poseFor({ known: true, activeCount: 0, lastResult: 'cancelled' }).base, 'idle');
});
test('unknown source overrides everything and never shows work', () => {
  const p = poseFor({ known: false, state: 'running', activeCount: 2, category: 'testing', freshnessLabel: 'last update 2m ago' });
  assert.equal(p.base, 'unknown'); assert.equal(p.activity, null); assert.equal(p.label, 'last update 2m ago');
});
test('activity plays only while working and only from a declared category', () => {
  assert.equal(poseFor({ known: true, state: 'running', activeCount: 1, category: 'research' }).activity, 'research');
  assert.equal(poseFor({ known: true, state: 'running', activeCount: 1, category: null }).activity, 'neutral');
  assert.equal(poseFor({ known: true, state: 'waiting', activeCount: 1, category: 'research' }).activity, null);
});
test('evidence-bound details', () => {
  const run = { known: true, state: 'running', activeCount: 1, category: 'testing' };
  assert.equal(poseFor({ ...run, verification: 'pending' }).showPass, false);
  assert.equal(poseFor({ ...run, verification: 'passed' }).showPass, true);
  assert.equal(poseFor({ ...run, category: 'review', verification: 'passed' }).showPass, false);
  assert.equal(poseFor({ ...run, tool: { label: 'dependency setup' } }).showTool, true);
  assert.equal(poseFor(run).showTool, false);
});
test('paused and decision poses carry the real reason and label; count is passed through', () => {
  const p = poseFor({ known: true, state: 'blocked', activeCount: 3, reason: 'waiting for T1', stateLabel: 'Blocked' });
  assert.equal(p.reasonText, 'waiting for T1'); assert.equal(p.label, 'Blocked'); assert.equal(p.count, 3);
  assert.equal(poseFor({ known: true, state: 'awaiting_human', activeCount: 1, stateLabel: 'Awaiting human decision' }).label, 'Awaiting human decision');
});
test('variant is deterministic per attempt', () => {
  assert.equal(variantFor('t1#1'), variantFor('t1#1'));
  assert.ok([0, 1, 2].includes(variantFor('t1#2')));
  assert.equal(variantFor(null), 0);
});
test('reactions fire on real transitions only, never on replay or first sight', () => {
  assert.equal(reactionFor('idle', 'queued', { replay: false }), 'acknowledge');
  assert.equal(reactionFor('working', 'settled', { replay: false }), 'success');
  assert.equal(reactionFor('working', 'fault', { replay: false }), 'fault');
  assert.equal(reactionFor('working', 'idle', { replay: false }), 'wind-down');
  assert.equal(reactionFor('working', 'working', { replay: false }), null);
  assert.equal(reactionFor('working', 'settled', { replay: true }), null);
  assert.equal(reactionFor(undefined, 'settled', { replay: false }), null);
});
```

- [ ] **Step 2:** Run `node --test test/agent-character.test.mjs`. Expected: FAIL (module missing).
- [ ] **Step 3:** Implement the module. Hash: FNV-1a 32-bit over the string, shared by `archetypeFor` and `variantFor`. `createPrefs` keeps an in-memory copy so a throwing storage still works for the session. `setAll` sets `default` and empties `agents`.
- [ ] **Step 4:** Run `node --test test/agent-character.test.mjs` and `node --check public/agent-character.js`. Expected: PASS.
- [ ] **Step 5:** Report `git diff --stat`; no commit.

### Task 3: Prototype — one archetype in the panel (operator checkpoint)

**Files:**
- Create: `public/character-art.js`
- Modify: `public/app.js` (agent panel markup near line 1765; `execPatchCard` near 4656; init), `public/style.css`, `public/index.html` (script tags after `agent-identity.js`, line 442)
- Test: `test/architecture-view.test.mjs`

**Interfaces:**
- Consumes: Task 2 API; `panelExecStatus(card, summary)`; `world.dataset.zoomTier`; `--identity-accent`; `window.LOGOS`.
- Produces:
  - `window.CHARACTER_ART = { sheet() → string, has(archetype) → boolean }`; `sheet()` is one hidden `<svg>` holding shared gradients plus `<symbol id="char-<archetype>">` and `<symbol id="char-<archetype>-flat">`.
  - Panel markup: `<article … data-view="card|character" data-char-archetype data-char-base data-char-activity data-char-variant>` containing `<label class="char-toggle"><input type="checkbox" data-char-toggle="<id>"> Character view</label>` and `<div class="char-stage" aria-hidden="true"><div class="char-react"><svg class="char-body"><use href="#char-…"/></svg></div><span class="char-platform"></span><span class="char-badge"></span></div>`
  - `archApplyCharacter(el, status, primaryTask)` in `app.js`: builds the `poseFor` input and hands the pose to the controller; called at the end of `execPatchCard` and after `renderArchMap` paints.
  - `AGENT_CHARACTER.createController({ root, prefs }) → { setView(el, view, { animate }), destroy() }`

- [ ] **Step 1: Write failing tests** in `test/architecture-view.test.mjs`: the panel HTML for a card contains `data-char-toggle="<id>"`, a `.char-stage` with `aria-hidden="true"`, and exactly one `.agent-details` button and one `.state-chip` (the nameplate reuses the card's nodes); `index.html` loads `/character-art.js` and `/agent-character.js` with `defer` after `/agent-identity.js`.
- [ ] **Step 2:** Run that test file. Expected: FAIL.
- [ ] **Step 3:** Draw `rounded-explorer` (full + flat silhouette) in `character-art.js`: rounded body, visor, two short arms, floating base; shading via two shared `linearGradient`s and one `radialGradient` highlight that reference `var(--identity-accent)` and theme tokens. Original artwork only.
- [ ] **Step 4:** Add the markup, the checkbox handler (`prefs.setAgent` → `controller.setView`), and `archApplyCharacter`. Clicking `.char-stage` reaches the existing `.agent-hit`; Details is the existing button.
- [ ] **Step 5:** CSS: `[data-view="character"]` hides the card-only rows (metrics, exec strip, latest result) and shows the stage; the article keeps its existing width and gets an explicit `min-height` equal to the card's measured height so both views match. Add keyframes for `idle`, `queued`, `working` + `neutral`, `paused` only. Loops target inner `<g>`/`.char-body`; `.char-react` has no CSS animation.
- [ ] **Step 6:** `setView` toggles `data-view` and, when motion is allowed, runs one GSAP timeline (≤320 ms) on the two body wrappers; it never calls `renderArchMap` or any store function.
- [ ] **Step 7:** Run `npm test` and `node --check` on the three JS files. Expected: PASS.
- [ ] **Step 8: Browser check.** Start a second instance on a free port (`PORT=7399 npm start`), open the Architecture map in Simulation, toggle one agent, and capture dark + light screenshots to `docs/screenshots/`. Confirm with `getBoundingClientRect` that the article's width/height are equal in both views and that edge endpoints do not move.
- [ ] **Step 9: Stop.** Show the screenshots to the operator and wait for approval of the look before Task 4.

### Task 4: Full family, model badge, global control

**Files:**
- Modify: `public/character-art.js`, `public/agent-character.js`, `public/app.js` (panel markup, `renderArchInspector`, init), `public/index.html` (`.map-layout-pop`, line 348), `public/style.css`
- Test: `test/architecture-view.test.mjs`, `test/agent-character.test.mjs`

**Interfaces:**
- Consumes: Task 3 markup and controller.
- Produces: `badgeFor({ provider, model }, logos) → { glyph: string|null, text: string, neutral: boolean }` on `AGENT_CHARACTER`; global control `<input type="checkbox" data-char-all>` inside `.map-layout-pop` with help text exactly: `Applies to agents added later, until you change one individually.`

- [ ] **Step 1: Write failing tests**

```js
test('badge: known provider, unknown provider, no model', () => {
  const logos = { openai: '<path/>' };
  assert.deepEqual(badgeFor({ provider: 'openai', model: 'gpt-x' }, logos), { glyph: 'openai', text: 'gpt-x', neutral: false });
  assert.deepEqual(badgeFor({ provider: 'some-new-lab', model: 'm1' }, logos), { glyph: null, text: 'm1', neutral: true });
  assert.deepEqual(badgeFor({ provider: null, model: '' }, logos), { glyph: null, text: 'Model not configured', neutral: true });
});
test('art sheet has a full and flat symbol for every archetype', () => {
  for (const a of ARCHETYPES) { assert.ok(CHARACTER_ART.has(a)); assert.match(CHARACTER_ART.sheet(), new RegExp(`id="char-${a}-flat"`)); }
});
```

Plus view tests: `index.html` contains `data-char-all` and the exact help text; the inspector HTML for an agent in character view contains `Original illustration · not an official provider mascot`; the inspector HTML for a task shows `Category: testing (brief)` when declared and `Category: not declared` when `category` is `null`.

- [ ] **Step 2:** Run the two test files. Expected: FAIL.
- [ ] **Step 3:** Draw the other four archetypes with clearly different silhouettes (ring + core, tall faceted body, hovering prism, squat boxy helper), same gradients and stroke weights.
- [ ] **Step 4:** Implement `badgeFor` and render the badge; set `--char-trim` from the existing provider colour token so a model change alters only badge, text and trim.
- [ ] **Step 5:** Global control: `change` → `prefs.setAll`, then `setView` for every displayed worker; after any individual change recompute `checked`, `indeterminate` and `aria-checked="mixed"` from `prefs.globalState(displayedIds)`.
- [ ] **Step 6:** Run `npm test`, `node --check`. Expected: PASS.
- [ ] **Step 7:** Report `git diff --stat`; no commit.

### Task 5: Remaining poses, category activities, reactions

**Files:**
- Modify: `public/agent-character.js` (controller), `public/app.js` (effect call sites near 4114 and `execQueue`), `public/style.css`, `public/character-art.js` (accessory symbols)
- Test: `test/agent-character.test.mjs`

**Interfaces:**
- Consumes: `poseFor`, `reactionFor`.
- Produces: `createController({ root, prefs, schedule?, cancel?, play?, kill? })` gains `apply(el, pose, { replay: boolean })` — debounces pose writes 250 ms trailing per agent and plays at most one reaction per settled change — and `reset()`, which clears remembered poses (called on live ↔ simulation switch and on project switch). `schedule`/`cancel`/`play`/`kill` default to `setTimeout`/`clearTimeout`/GSAP and are injectable for tests.

- [ ] **Step 1: Write failing tests**, each building its own controller with a fake clock (`schedule`, `cancel`, `advance(ms)`), a fake element `{ dataset: { archAgent: 'pi' } }` and spies for `play` and `kill`:

```js
test('a burst settles to one pose and at most one reaction', () => {
  for (const base of ['queued', 'working', 'paused', 'working']) c.apply(el, { base }, { replay: false });
  advance(300);
  assert.equal(el.dataset.charBase, 'working'); assert.ok(play.calls.length <= 1);
});
test('replay sets the pose without a reaction (hidden tab, snapshot, reconnect)', () => {
  c.apply(el, { base: 'working' }, { replay: false }); advance(300); play.calls.length = 0;
  c.apply(el, { base: 'settled' }, { replay: true }); advance(300);
  assert.equal(el.dataset.charBase, 'settled'); assert.equal(play.calls.length, 0);
});
test('reset forgets poses so a source switch cannot carry state across', () => {
  c.apply(el, { base: 'working' }, { replay: false }); advance(300); c.reset(); play.calls.length = 0;
  c.apply(el, { base: 'settled' }, { replay: false }); advance(300);
  assert.equal(play.calls.length, 0);
});
test('destroy cancels timers and kills tweens', () => {
  c.apply(el, { base: 'working' }, { replay: false }); c.destroy();
  assert.equal(pendingTimers(), 0); assert.equal(kill.calls.length, 1);
});
```

- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement `apply`, `reset`, `destroy`. `replay` is true when the update came from a snapshot, a reconnect, or the first paint after `visibilitychange`.
- [ ] **Step 4:** CSS keyframes for `decision`, `settled`, `fault`, `unknown` and for the six activities × three variants (`[data-char-variant]` changes duration ±15 %, direction and one accessory). `fault` and `unknown` have no loop. Keep every transform inside the stage box.
- [ ] **Step 5:** GSAP reactions on `.char-react` only: acknowledge (nod, 220 ms), success (lift + settle, 380 ms), fault (single shake, 300 ms), wind-down (dim, 320 ms).
- [ ] **Step 6:** Call `controller.reset()` where the exec source and project change, and pass `replay` from the existing snapshot/patch distinction.
- [ ] **Step 7:** `npm test`, `node --check`. Expected: PASS. Report diff; no commit.

### Task 6: Zoom, themes, reduced motion, pausing, fallbacks

**Files:**
- Modify: `public/style.css`, `public/agent-character.js`, `public/app.js`
- Test: `test/agent-character.test.mjs`, `test/architecture-view.test.mjs`

**Interfaces:**
- Produces: `perfVerdict(frameMs: number[]) → 'ok'|'reduce'` (median > 24 → `'reduce'`; fewer than 30 samples → `'ok'`); root attribute `data-char-motion="full|static"`; per-panel `data-char-paused`.

- [ ] **Step 1: Write failing tests:** `perfVerdict` for sixty 16 ms samples (`ok`), sixty 30 ms samples (`reduce`), ten 30 ms samples (`ok`); a stylesheet test asserting `style.css` contains a `prefers-reduced-motion` block and a `[data-char-motion="static"]` rule that set `animation: none` under `.char-stage`, and a `[data-zoom-tier="overview"]` rule for `.char-stage`.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** CSS: overview tier swaps to the `-flat` symbol and hides badge detail, accessories and task summary while keeping name and chip; dark theme = one soft glow from the accent; light theme = contour stroke + drop shadow, no glow; static mode = pose via transforms with no animation.
- [ ] **Step 4:** Controller: one `IntersectionObserver` and one `visibilitychange` listener set `data-char-paused` (CSS `animation-play-state: paused`); on resume recompute with `replay: true`. Sample frame time for 2 s when characters are first shown; on `'reduce'` set `data-char-motion="static"` and show `Animation reduced for performance` in the layout menu. Honour the existing `a2m-motion` switch.
- [ ] **Step 5:** Fallback: wrap sheet injection and controller creation in `try`; on failure set every panel to `data-view="card"`, disable the checkboxes with title `Character view unavailable`, and `console.warn` once.
- [ ] **Step 6:** `npm test`, `node --check`. Expected: PASS. Report diff; no commit.

### Task 7: Simulation demo scenario and measurements

**Files:**
- Modify: `public/exec-model.js` (new scenario), `public/app.js` (scenario picker entry)
- Test: `test/exec-sim-scenarios.test.mjs`

**Interfaces:**
- Produces: simulation scenario id `characters` (labelled "Character demo") with at least four agents: one never assigned, one `implementation` that completes, one `testing` that waits then fails, one `research` still running; and a test-only helper that builds a 60-agent synthetic fleet.

- [ ] **Step 1: Write failing test:** stepping the `characters` scenario to the end yields a task that reached `completed`, one that reached `failed`, one that passed through `waiting`, one agent with no task, three distinct categories, every event with `source: 'simulation'`, and a live store that rejects those events.
- [ ] **Step 2:** Run. Expected: FAIL. **Step 3:** Implement. **Step 4:** `npm test`. Expected: PASS.
- [ ] **Step 5: Measure** in the browser on the second instance: median frame time with all characters on, for the real fleet and for the 60-agent synthetic fleet (simulation only). Record the numbers and the machine in `docs/HANDOFF.md`. If the 60-agent median exceeds 24 ms, confirm the static fallback engages and record that instead of tuning further.
- [ ] **Step 6:** Record the demo: play the `characters` scenario and save a short screen capture plus four stills (idle beside working, task-specific motion, completion, waiting/failure) to `docs/screenshots/`.

### Task 8: Verification sweep and documentation

**Files:**
- Modify: `README.md`, `GUIDE.md`, `docs/THIRD-PARTY.md`, `docs/HANDOFF.md`, `tasks/ROUTING-LOG.md`

- [ ] **Step 1: Browser checklist**, each with a screenshot or a one-line recorded result: individual checkbox; global on/off/mixed; reload keeps preferences; a new agent follows the default; model change updates badge only; every execution state (simulation); three categories; rapid transitions; two concurrent tasks show a count; selection, inspector and edges in both views; Dark, Light, System; reduced motion; forced art failure → cards; live source shows no simulation data.
- [ ] **Step 2:** Docs: what Character view is, the preference rules, the `Type:` brief line and category table, animation ownership. `docs/THIRD-PARTY.md`: character art is original to this repository under the repository licence; provider glyphs are the existing `logos.js` set; no new assets downloaded.
- [ ] **Step 3:** `npm test` and `node --check` on all changed JS. Expected: PASS; record the total.
- [ ] **Step 4:** Append one line to `tasks/ROUTING-LOG.md` (date | claude | ui | files | result | "orchestrator exception, operator-authorised") and run `node src/cli.mjs assign --complete character-view`.
- [ ] **Step 5:** Report to the operator: what was verified, what was not, measured numbers, and the uncommitted diff. Wait for the commit decision.

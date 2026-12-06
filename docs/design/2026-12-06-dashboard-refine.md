# Dashboard refine — design proposal (role-profiles R4)

- Plan: `tasks/role-profiles.plan.md`, rev 2, task R4 (design only, no code).
- Status: proposal for operator approval; R5 implements it.
- Scope guard: no file outside `docs/design/` changes in this task.

## Method and limits

- Inspected: `public/index.html` (665 lines, all seven tab panes), `public/app.js`
  (`renderProjects`, `projectOwnerCell`, `renderDashKPIs`, `renderDashAgents`,
  activity-feed handlers), `public/roles.js` (1296 lines: role cards, table view,
  `#orchestrator-profiles` pattern), `public/style.css` (tokens below),
  live instance read-only (`GET /` → 200; `GET /api/roles` → role shapes).
  Nothing was saved, applied, dispatched, or clicked beyond read-only GETs.
- Skills: `frontend-design`, `design:design-critique`, `design:accessibility-review`
  are **not listed** in this session's skill catalog, so they could not be loaded;
  this proposal uses the repo's own tokens/conventions instead. Accessibility notes
  are static/heuristic (marked as such), not assistive-tech runs.
- No screenshot/browser tool is available in this session, so there are no pixel
  screenshots; §4 holds the before/after wireframes (ASCII, under
  `docs/design/img/`).

## 1. Problem list, ranked by impact

P1 — Holds/runs/decisions needing the operator are buried, not surfaced.
Dashboard (`#tab-dashboard`: `#dash-kpis`, `#coord-list`, `#activity-feed`,
`renderDashKPIs`/`renderDashAgents` in `public/app.js`) shows aggregate KPIs,
while the actionable queues (awaiting review / orchestrator / human, failed runs,
JEV escalations) live in the Architecture gate (`#arch-gate-pending`) and the
notices popover (`#notices-btn`/`#notices-pop`). The operator's first screen does
not answer "what needs me". Impact: highest — the dashboard's core job.

P2 — Settings will quadruple the one-off pattern it already strains under.
`public/roles.js` renders five roles as cards (`#roles-panels`) plus a table view
(`#roles-table-wrap`), a flow strip (`#roles-overview`), a providers section
(`#roles-providers`), and exactly one profiles list (`#orchestrator-profiles`,
`.roles-profiles`/`.rp-table`/`.rp-form`). Adding decision profiles (4 providers ×
fallback chains), reviewer profiles (2 modes), and keeping Hermes single without a
shared pattern means three more bespoke UIs. Impact: highest for R5 cost.

P3 — Projects row overload: 9 columns, picker crammed under the name.
`renderProjects()` (`public/app.js:1976`) emits all-projects/stack/dispatches/
last/agents/lanes/docs/gaps/map; `projectOwnerCell()` (`public/app.js:1908`)
appends the owner `<select data-project-owner>` plus `<span class="tag
owner-badge">` inside the name cell. There is no room for the two further pickers
(decision, reviewer) R1/R3 require. Impact: high — blocks the plan's pickers.

P4 — "Pending Apply" is encoded three different ways.
Strategy-vs-fleet diff appears as `select.pending` + `.tag.owner-badge.pending`
(`public/app.js:1918-1922`) for the owner, and separately as
`.src.agent-source.pending` with the text "strategy · pending Apply"
(`public/app.js:1999-2013`) for agents. Same meaning, two styles, one row; the
Apply panel (`#save-strategy`/`#preview`/`#apply`, disabled until preview) is a
full section below, far from the rows it explains. Impact: high — operator error.

P5 — Decision engines are visually merged but logically separate.
`public/roles.js:37-40` renders JEV + MS Decision as one grouped card while the
compact table lists five roles; `ROLE_LABELS`/`ROLE_SHORT` disagree in naming
("Microsoft Decision" vs "MS Decision"). A merged decision-profiles list will
collide with this grouping. Impact: high for the Decision section.

P6 — Dashboard map panel dominates and its control row is a second toolbar.
`.geo-head` (`public/index.html:140-170`) holds 7 controls (`#geo-project`,
Globe/Flat seg, `#geo-motion`, `#geo-bg`, `#geo-sun`, `#geo-activity`,
`#geo-speed`) above `#geo-map-host`; `dash-grid` gives the map pride of place
while Live activity (`#coord-list` + `#activity-feed`, two stacked streams with
no stated difference) is squeezed aside. Impact: moderate — hierarchy.

P7 — Fleet tab: the field-guide `<details class="fleet-help">`
(`public/index.html:228-259`) is a 20+-row table inside the main flow; the add
form (`#addform`, 5 inputs + 3 buttons) plus `.provider-bar` plus coordinators
(`#coordinators`) plus cards (`#fleet`) plus models bank (`#fleet-models`, which
are models, not agents — the guide itself has to explain that) stack five jobs
vertically. Empty states (no agents / no providers: `#provider-summary` "no
providers registered") are one-line hints. Impact: moderate — density.

P8 — Providers tab: three views + directory + detail + raw result.
`#providers-catalog` / `#providers-list` / `#providers-routing` (toolbar
`[data-provider-view]`) plus `#providers-directory`, `<aside
id="provider-detail">`, `<pre id="providers-result">`
(`public/index.html:266-284`). View state, selection state, and plan output
compete; the routing matrix duplicates Fleet-lane information. Impact: moderate.

P9 — Keyboard/focus: good locally, unproven globally.
`roles.js` defines `:focus-visible` for cards/table/flow (`public/roles.js:66`)
and tabs are native `<button>`s (`.tab`, `data-tab`), but there is no roving
`tablist` arrow-key pattern, feed items (`#activity-feed`) and KPI buttons
(`[data-dash-attention]`) have no documented focus order, and modal-ish asides
(`#provider-detail`, `#tool-detail`, `#notices-pop`) have no stated focus trap or
return-focus. Heuristic only. Impact: moderate.

P10 — Contrast edge cases ride on translucent tokens.
Pending/attention amber (`--amber`/`--warning: #F5BE62` on dark) and faint text
(`--faint: #7E91B0`, `.hint`, `.geo-disclaimer`) sit on glass/ghost surfaces
(`--surface-glass`, `--button-ghost-bg`); light-theme mappings exist but the
smallest captions (11px mono scope chips `.roles-scope`, geo hints) are the
thinnest pairs. Heuristic — needs a contrast run in R5. Impact: moderate.

P11 — Mobile/narrow: 7-tab bar (`.tabs` + `#tab-indicator`), 9-column `#projects`
table, geo control row, and role cards have no visible collapse story in the
inspected markup (no hamburger/menu; tables have no sticky-column or card
fallback). At 360–768px the tabs and tables must scroll or stack, currently
unspecified. Impact: low–moderate (operator desktop-first, but "mobile width" was
asked).

P12 — Header weight and font payload.
`.top` packs brand + workspace + `#overall-status` + 3 theme radios + preset
select + notices + `#drift-chip` + Export + overflow menu
(`public/index.html:56-123`); the font link loads ~12 families. The header is
the tallest element on every tab and the font request is the heaviest static
cost. Impact: low (performance polish, R5 tail).

## 2. Settings redesign (main target)

### One profiles pattern every role uses

Structure per role section (Orchestrator, Decision, Reviewer; Hermes excepted):

1. **List** — table `.rp-table` (reuse): Name | Summary (agent/model or provider
   chain) | Fallback chips | Default ★ | State dot | Actions Edit/Delete.
   Default row is starred and undeletable; deleting the edited or default row is
   refused with an inline message (same rule as today's `default` profile).
2. **Add** — `.rp-form` beside/below the list (reuse, side-by-side ≥1100px,
   stacked below). Fields differ per role (tables below); name is immutable after
   create (today's `disabled` convention).
3. **Edit** — same form, Save/Cancel; Cancel restores `profileEditName = null`.
4. **Default** — "Make default" action per row; header shows "Default: \<name\>".
5. **Validation errors** — two layers, both already exist: field-level
   (new `.rp-field-error` + message under the field) and section status
   (`#profiles-status` / `.roles-gate` warn vs err). Blocking (unknown agent,
   duplicate name, empty fallback, bad endpoint/URL, MCP command missing) vs
   advisory (unverified model, stale evidence) — gate copy must say which.

Field tables (API mapping in parentheses, matching `/api/roles/*` shapes):

- Orchestrator (as shipped): name, agent, provider, model, reasoning effort.
- Decision (new, ONE list for all four providers):
  `provider ∈ {jev, ms-decision, laya-local, laya-service}`,
  `transport ∈ {http, mcp}` (Laya only; JEV/MS fixed),
  `endpoint` (http URL) or `mcp {command | url}` (mcp),
  `model`, `fallback[]` (ordered profile names, cycle-checked; JEV-today
  behaviour = empty fallback), per-profile Test button.
- Reviewer (new): `mode ∈ {lanes, dedicated}` toggle;
  `lanes` = today's behaviour (no further fields);
  `dedicated` reveals `agent` + `model` (+ optional effort).
- Hermes: **no profiles** — single provider+model+fallback form with the note
  "Hermes stays a single global setting (operator decision 2026-12-06)."

Decision section absorbs the grouped JEV/MS card (P5): the cards remain for
status/model-at-a-glance; profile management lives only in the new Decision
section, so there is exactly one place to add a Laya profile.

### Per-project picker (Projects tab) with pending Apply

- Replace the under-name owner select with one **Roles cell** containing three
  compact selects: O (owner → `policy.orchestrator`), D (decision →
  `policy.decision`), R (reviewer → `policy.reviewer`). First option of each is
  "default (\<profile\>)". Merging "last"+"dispatches" into one "runs" column
  funds the width (see `docs/design/img/projects-row-after.txt`).
- Pending rule (single encoding, P4 fix): compare strategy vs fleet per key; a
  changed select gets `.pending` (existing `var(--amber)` token); the row shows
  one amber dot on the project name; a saved-value badge `(i)` carries
  `title="Saved fleet: X — pending Apply"`. Bulk bar (`#project-agent-tools`)
  gains matching O/D/R defaults for "Assign to checked". The Apply panel stays
  the sole writer (Save → Preview → Apply); rows link to it ("Review in Apply ↓").

## 3. Overall layout

- **Nav:** keep the 7-tab order (operator muscle memory) but promote `.tabs` to
  a real `tablist` (roving tabindex, arrow keys, `aria-selected`), add small
  count badges where the data already exists (Attention n on Dashboard, pending n
  on Projects/Settings), and let the bar scroll horizontally with edge fades at
  narrow widths instead of wrapping.
- **Page shell:** slim `.top` to one line (brand-mark + status pill + notices +
  Save-state + overflow); move theme/preset/export into the overflow menu (P12).
  Every pane gets the same head: `h2 + .hint + primary actions right` (the
  Settings `.roles-head` is the model; Fleet/Providers/Projects already do this
  with local variations — converge them).
- **Dashboard operator strip (P1 fix):** a "Needs operator" panel ABOVE the KPIs
  with three linked counts — Holds (awaiting human/orchestrator/review, from the
  Architecture gate), Failed runs (dispatch store), Decisions (JEV
  escalate/unavailable + pending JEV checks). Each count deep-links (Architecture
  gate / notices / Providers). KPIs stay; the map collapses into a `<details>`
  or moves below Live activity; `#coord-list` and `#activity-feed` merge labels
  ("Coordination" vs "Task events") with an explicit empty state ("All idle —
  last event 12m ago") and error state ("Live feed disconnected — Retry").

## 4. Mockups + component/token list

Wireframes (ASCII, in `docs/design/img/`):

- `docs/design/img/settings-before.txt` — current Settings structure.
- `docs/design/img/settings-after.txt` — unified per-role profile sections.
- `docs/design/img/projects-row-before.txt` — current row + owner picker.
- `docs/design/img/projects-row-after.txt` — Roles cell (O/D/R) + unified pending.

Tokens/components to reuse (from `public/style.css`, no new palette):

- Colour: `--bg/--surface/--surface-raised`, `--text-primary/--text-secondary/
  --faint`, `--border/--line-soft/--line-strong`; states `--success/--warning/
  --error` with aliases `--ok/--warn/--bad`, `--amber` = pending (existing
  `.pending` convention), `--accent/--selection`; role accents
  `--orchestrator`, `--hermes-fg`, `--jev-fg`, `--reviewer-fg`; status chip
  pairs (`--status-*-fg/bg/border`).
- Type: `var(--font)` / `var(--mono)` (`--font-display/--font-sans/--font-mono`
  aliases); UI sizes already in use: 11px chips/labels, 12px hints/status,
  14px section heads.
- Space/radius: gaps 8/10/12/16px (existing rhythms), `--radius-xs/sm/6px,
  --radius/14px, --radius-lg/20px`; panels `var(--shadow-panel)`,
  `.panel-head` pattern, `.btn/.btn.ghost/.btn.mini/.btn.danger`,
  `.tag/.chip`, `.kpi`, `.tbl`, `.rp-table/.rp-form/.rp-field/.rp-actions/
  .rp-status`, `.roles-gate(.warn/.err)`, `.roles-unsaved`.
- New classes (only these): `.rp-chips`, `.rp-default`, `.rp-field-error`,
  `.needs-op` (dashboard strip), `.tabs` badge — everything else reuses.

## 5. R5 plan (each step = one brief; deps: R1, R3 merged; R4 approved)

1. **Shared profiles component + CSS.** Extract `#orchestrator-profiles`
   list/form/status into a role-agnostic renderer (options: columns, fields,
   validators). Files: `public/roles.js`, `public/style.css` (add the three new
   classes). Verify: `npm test`, Settings renders byte-identical.
2. **Decision profiles read path.** List + default + fallback chips from
   `/api/roles` (or new decision endpoint per R1); empty-state copy. Files:
   `public/roles.js`, `public/index.html` (section skeleton). Verify: with no
   profiles, page matches today.
3. **Decision add/edit/validate/test.** Transport http/mcp fields, endpoint/MCP
   validation, cycle check, per-profile Test. Files: `public/roles.js`,
   `src/role-validate.mjs` (messages only — no schema change). Verify: invalid
   endpoint/MCP/cycle shows field error; Test reports real result.
4. **Reviewer profiles (lanes/dedicated).** Mode toggle + dedicated fields;
   Hermes single-setting guard + note. Files: `public/roles.js`. Verify: mode
   switch reveals/hides fields; Hermes shows no list.
5. **Settings assembly.** Four sections, flow-strip state dots, gate summary
   copy (blocking vs advisory), table-view parity. Files: `public/roles.js`,
   `public/index.html`. Verify: keyboard walk cards→list→form; 360px stack.
6. **Projects Roles cell + unified pending.** O/D/R selects, runs-column merge,
   single pending encoding, bulk-bar defaults. Files: `public/app.js`
   (`renderProjects`, `projectOwnerCell` successor), `public/index.html`
   (thead), `public/style.css`. Verify: strategy/fleet diff → one dot + amber
   select; Apply writes all three keys.
7. **Dashboard operator strip.** Needs-operator panel + map demote + feed
   labels/empty/error states. Files: `public/app.js`, `public/index.html`,
   `public/style.css`. Verify: counts match Architecture gate; links jump.
8. **Shell + nav a11y pass.** Slim header, tablist arrows + badges, focus
   order, contrast check on amber/faint pairs (P10), narrow-width scroll.
   Files: `public/index.html`, `public/style.css`, `public/app.js` (small).
   Verify: `npm test`, tab-key walk, contrast tool numbers recorded.

## Acceptance trace

- §1–§5 present; wireframes for Settings + Projects row in `docs/design/img/`.
- No code changes: `git diff --stat main -- . ':!docs/design'` prints nothing
  (only `docs/design/2026-12-06-dashboard-refine.md` + 4 `img/*.txt` added).
- Verify: `test -s docs/design/2026-12-06-dashboard-refine.md`.

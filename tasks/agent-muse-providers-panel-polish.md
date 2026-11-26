# Task P1: Polish the Providers panel

Type: ui
Plan: providers-panel-polish / revision 1; task P1.
Base: current main HEAD (record your exact base before editing).

## Starting point
Screenshot of the current panel: /tmp/orca-paste-1795670237202-2c52e217-f61e-42f2-ad59-2c9bacb0ac7d.png (readable at /tmp; dark theme shown). Read it, then read the live code before editing.

## Goal (the user's spec, verbatim intent)
Polish the Providers panel. Make it easy to identify each provider, understand its status, and find the right action at a glance.

**Provider cards**
- Replace the small centered dots with a header that shows the provider logo and display name on the left and a labeled validation status on the right. Use approved brand assets for Azure OpenAI, OpenRouter, OpenAI, and OpenCode Go where available — the repo has `public/icons/providers/{azure,openai,openrouter,opencode-go,anthropic,sumopod,custom-openai}.svg` (verify on disk; do not invent new brand assets). Use the existing neutral provider icon (`custom-openai.svg` letter/icon fallback) for custom providers or missing assets.
- Place the endpoint below the header. Show the model count, authentication method, key state, and bound agents in a consistent order. Keep provider names visible if a logo fails to load, and keep long endpoints and agent names from breaking the layout (ellipsis/overflow per existing patterns).
- Align the action area across cards. Let actions wrap naturally at narrow widths and keep the selected provider visually distinct using the dashboard's existing accent and selection styles.

**Actions and tooltips**
- Use the dashboard's existing icon set (the inline SVG icons already used in the panel/tabs — follow the existing icon pattern in public/app.js; do not add a new icon library).
- Pair icons with short labels for the main actions: check-circle → Validate, refresh → Fetch models, users → Assign agents, key → Configure / Key, info-circle → Details, life-buoy → Support.
- Add a **Support** button to each provider card and expose the same action in List view. Link to the provider's official support page or documentation using a VERIFIED URL (the provider kinds' `docs`/`portalUrl` fields in src/provider-kinds.mjs are verified sources — azure: https://portal.azure.com or the learn.microsoft azure-openai docs, openrouter: https://openrouter.ai/docs, openai: https://help.openai.com, opencode-go: https://opencode.ai/docs — pick each kind's official docs/support page from those fields; do not invent URLs). For a custom provider without a support URL, show a short message explaining that no support link is configured. Indicate if a link opens in a new tab (visually and aria).
- One-line tooltips (starting points — VERIFY each against the real handler behavior before shipping, especially anything that saves/applies):
  - Validate — "Check whether the provider is reachable and the configured credentials work."
  - Fetch models — "Refresh the model list from this provider."
  - Assign agents — "Choose which agents use this provider."
  - Configure / Key — "Edit the endpoint and manage credentials."
  - Details — "View provider status, bindings, and findings."
  - Support — "Open help and documentation for this provider."
- Show tooltips on hover AND keyboard focus. Dismissible with Escape. Clamped within the viewport. Every icon-only control gets an accessible name. Main actions stay understandable on touch screens (labels visible).

**Theme and verification**
- Reuse the dashboard's active theme tokens (CSS custom properties in public/style.css) for surfaces, borders, text, icons, tooltips, focus rings. Pick logo variants or a theme-aware logo background so each mark stays legible on both themes; switching themes updates the panel immediately (no reload).
- Preserve the existing actions and the plan-before-apply workflow. Keep provider credentials out of tooltips and support links.

## Files
- public/app.js (Providers panel render + List view + modal wiring)
- public/catalog.js (if card primitives change)
- public/style.css (cards, actions, tooltips, focus rings — theme tokens only)
- public/index.html (only if a static shell piece must change)
- test/providers-panel-polish.test.mjs (new) + test/architecture-view.test.mjs (existing Providers assertions may need updating to the new header markup — keep their intent)

## Constraints
- Do not add dependencies or icon libraries; zero-build, plain JS/CSS like the rest of public/.
- Do not change any API or workflow behavior: Validate/Fetch/Assign/Configure/Details handlers keep their exact routes and confirm flows. This is presentation + a11y + Support.
- No credentials in tooltips, aria-labels, titles, or support URLs.
- Respect the letter-fallback test (architecture-view:752-756 pattern) — keep letter fallbacks working for kinds without SVGs.
- Verify in BOTH themes at desktop and narrow widths (the vm-based tests approximate DOM; also run the real checklist yourself) and with keyboard navigation (tooltips on focus, Escape).

## How to verify
```bash
PATH=/usr/bin:/bin node --test test/providers-panel-polish.test.mjs test/architecture-view.test.mjs
git diff --check
PATH=/usr/bin:/bin npm test
```
Record actual counts. Known pre-existing: test/architecture-view.test.mjs:432 can hit a 60s timeout under load — reproduces at base; do not delete/skip/weaken it; report if it reproduces (a hardening fix is in review separately).

## Delivery
Work only in your assigned worktree. No push, merge, restart. No live credential changes. Report changed files, actual test outputs, diff reference, questions. No autonomous retry (budget 0); return blockers to the lead.
Placement: this machine (local), this project's current execution host.

# Third-party tools: credits, sources and licences

agent2mind can **install or register** the tools below. They are independent projects. agent2mind
does not bundle them, does not control their code, and does not warrant or support them. Each
project's licence controls. This page is disclosure, **not legal advice**; consult counsel before a
commercial rollout.

The same manifest is used by the CLI, the HTTP API and the dashboard popup:
`src/third-party.mjs`. The notice is served at `GET /api/third-party`.

## The tools

### 1. RTK (Rust Token Killer)

- **Credit:** Created by Patrick Szymkowiak and the rtk-ai contributors.
- **Source:** <https://github.com/rtk-ai/rtk>
- **Licence:** Apache-2.0 for the CLI; BUSL-1.1 for the `rtk-engine` and `rtk-proxy` components.
  - Licence: <https://github.com/rtk-ai/rtk/blob/master/LICENSE>
  - Engine terms: <https://github.com/rtk-ai/rtk/blob/master/engine/LICENSE>
- **Commercial:** the CLI is Apache-2.0. The BUSL-1.1 components grant production use as part of
  `rtk`, but offering RTK itself (or a derivative) as a commercial product or service needs the
  licensor's permission. Review the BUSL Additional Use Grant.
- **What agent2mind does:** installs the official binary and writes the project Codex hook. It does
  not redistribute RTK.

### 2. jCodeMunch-MCP

- **Credit:** Created by J. Gravelle (jMunch LLC).
- **Source:** <https://github.com/jgravelle/jcodemunch-mcp>
- **Licence:** jCodeMunch-MCP Dual-Use License 1.2
  (<https://github.com/jgravelle/jcodemunch-mcp/blob/main/LICENSE>).
- **Use:** free for personal, academic, research and other **non-commercial** use. Commercial use
  requires a paid licence; see the project licence for current terms.
- **What agent2mind does:** installs the PyPI package with `uv` and registers the MCP server with the
  agent CLIs. It does not ship the package or a licence key.

### 3. TokenEconomizer

- **Credit:** Aaron J. Li, Weijia Xu, Chandan Singh, Zixiao Chen, Jeevana Priya Inala, Charlotte
  Siska, Acar Tamersoy, Bin Yu, Ion Stoica, Michel Galley and Jianfeng Gao — Microsoft Research and
  UC Berkeley.
- **Source:** <https://github.com/microsoft/TokenEconomizer>
- **Licence:** Apache-2.0 (<https://github.com/microsoft/TokenEconomizer/blob/main/LICENSE>).
- **Commercial:** permissive; retain the copyright and licence notices.
- **What agent2mind does:** clones the repository and registers its plugin with the agents that have
  a plugin. It does not vendor the clone.

### 4. uv (prerequisite)

- **Credit:** Created by Astral (astral-sh).
- **Source:** <https://github.com/astral-sh/uv>
- **Licence:** Apache-2.0 OR MIT (<https://github.com/astral-sh/uv#license>).
- **Commercial:** permissive; retain the notices.
- **What agent2mind does:** the bootstrap script may install `uv` so that `jcodemunch-mcp` can be
  installed in an isolated Python environment.

## Consent flow

- **Dashboard:** Tooling **Apply** first shows the third-party popup with the credit, source and licence for every tool. Nothing is written until the box is ticked and
  **Accept and continue** is pressed. The server also rejects `apply: true` without
  `acceptThirdParty: true` (HTTP 428).
- **CLI:** `tooling --yes` without `--accept-third-party` prints this notice and exits 2 before any
  write. Use `--yes --accept-third-party` only after review.
- **Bootstrap script:** `bin/install-tooling.sh --yes` is refused for the same reason; use
  `--yes --accept-third-party`.

## UI & Character view assets

No new runtime dependencies are added for the Architecture **Character view**:

- All five 2.5D robot archetypes (`orbital-drone`, `rounded-explorer`, `geometric-sentinel`,
  `floating-prism`, `compact-assistant`), flat zoom-tier silhouettes, workstation props (keyboard,
  desktop monitor, notebook), and `#char-badge-neutral` are original inline SVG artwork in
  `public/character-art.js` (`Original illustration · not an official provider mascot`).
- Provider badges on characters reuse the existing glyph paths in `public/logos.js`.

## Disclaimer

THESE THIRD-PARTY PROJECTS ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED,
INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND
NONINFRINGEMENT. agent2mind is not affiliated with, endorsed by, or sponsored by the authors. You are
responsible for reviewing and complying with each licence and your organization's policy. A consent
record makes the terms visible; it does not eliminate liability, transfer liability, or replace legal
advice. If you need a legal conclusion, ask counsel.

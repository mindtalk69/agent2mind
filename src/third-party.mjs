// Third-party tools that agent2mind can install or register. This is the one
// manifest used by the CLI, the HTTP API and the dashboard, so the consent text
// cannot drift between them. These projects are not part of agent2mind.
export const THIRD_PARTY = [
  {
    id: 'rtk',
    name: 'RTK (Rust Token Killer)',
    vendor: 'rtk-ai',
    credit: 'Created by Patrick Szymkowiak and the rtk-ai contributors.',
    source: 'https://github.com/rtk-ai/rtk',
    license: 'Apache-2.0 (CLI); BUSL-1.1 for the engine and proxy components',
    licenseUrl: 'https://github.com/rtk-ai/rtk/blob/master/LICENSE',
    commercial: 'The CLI is Apache-2.0. The engine/proxy are BUSL-1.1: production use with rtk is granted, but offering RTK itself as a commercial product or service needs the licensor’s permission.',
    install: 'brew install rtk, or the official install.sh from the repo',
    why: 'Compresses command output before it reaches the agent.'
  },
  {
    id: 'jcodemunch-mcp',
    name: 'jCodeMunch-MCP',
    vendor: 'jMunch LLC / J. Gravelle',
    credit: 'Created by J. Gravelle (jMunch LLC).',
    source: 'https://github.com/jgravelle/jcodemunch-mcp',
    license: 'jCodeMunch-MCP Dual-Use License 1.2',
    licenseUrl: 'https://github.com/jgravelle/jcodemunch-mcp/blob/main/LICENSE',
    commercial: 'Free for personal, academic, research and other non-commercial use. Any commercial use — including use inside a for-profit organization or internal tooling that supports revenue — requires a paid license (Builder $79 / Studio $349 / Platform $1,999). Put the key in ~/.code-index/config.jsonc or JCODEMUNCH_LICENSE_KEY.',
    install: 'uv tool install jcodemunch-mcp',
    why: 'MCP code-intelligence server; the primary code-context tool.'
  },
  {
    id: 'TokenEconomizer',
    name: 'TokenEconomizer',
    vendor: 'Microsoft Research / UC Berkeley',
    credit: 'Aaron J. Li, Weijia Xu, Chandan Singh, Zixiao Chen, Jeevana Priya Inala, Charlotte Siska, Acar Tamersoy, Bin Yu, Ion Stoica, Michel Galley and Jianfeng Gao.',
    source: 'https://github.com/microsoft/TokenEconomizer',
    license: 'Apache-2.0',
    licenseUrl: 'https://github.com/microsoft/TokenEconomizer/blob/main/LICENSE',
    commercial: 'Permissive; retain the copyright and license notices.',
    install: 'git clone https://github.com/microsoft/TokenEconomizer.git ~/TokenEconomizer',
    why: 'Per-agent plugin: micro-skills, tool pruning and a failure-loop guard.'
  },
  {
    id: 'uv',
    name: 'uv',
    vendor: 'Astral',
    credit: 'Created by Astral (astral-sh).',
    source: 'https://github.com/astral-sh/uv',
    license: 'Apache-2.0 OR MIT',
    licenseUrl: 'https://github.com/astral-sh/uv#license',
    commercial: 'Permissive; retain the notices.',
    install: 'curl -LsSf https://astral.sh/uv/install.sh | sh',
    why: 'Installs and runs jCodeMunch in an isolated Python environment.'
  }
];

export const THIRD_PARTY_NOTICE = [
  'THIRD-PARTY TOOLS',
  'agent2mind can install or register the tools below. They are independent projects:',
  'agent2mind does not bundle, control, warrant or support them. Each licence controls.',
  '',
  ...THIRD_PARTY.flatMap((t, i) => [
    `${i + 1}. ${t.name} — ${t.vendor}`,
    `   Credit:    ${t.credit}`,
    `   Source:    ${t.source}`,
    `   Licence:   ${t.license}`,
    `   Licence:   ${t.licenseUrl}`,
    `   Commercial:${t.commercial}`,
    ''
  ]),
  'By continuing you confirm that you have reviewed each licence and will comply with it.',
  'This notice is disclosure, not legal advice; it does not transfer or remove liability.',
  'Review docs/THIRD-PARTY.md before installing in a commercial environment.'
].join('\n');

export function thirdPartyPayload() {
  return {
    notice: 'Third-party tools require review and explicit acceptance before installation or registration.',
    licenceControls: 'Each project’s licence controls. agent2mind is not affiliated with, and does not warrant, these projects.',
    tools: THIRD_PARTY
  };
}

export function thirdPartyText() {
  return THIRD_PARTY_NOTICE;
}

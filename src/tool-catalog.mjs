// State resolution only: installation and attachment belong to tooling/apply.
export const TOOL_CATALOG = Object.freeze([
  {
    id: 'rtk', label: 'RTK', icon: 'terminal', kind: 'cli',
    scopeDefault: 'project', defaultOn: true,
    install: 'Install RTK using the platform-specific command from missingTooling() in src/tooling.mjs; run rtk init --codex in the project for Codex integration.',
    verify: 'Run rtk --version and rtk gain; inspect the project RTK.md and .codex/hooks.json, then confirm a session command invokes RTK.'
  },
  {
    id: 'jcodemunch', label: 'jCodeMunch', icon: 'search', kind: 'mcp',
    scopeDefault: 'project', defaultOn: false,
    install: 'uv tool install jcodemunch-mcp; register its MCP server with the target agent and initialize the project Code Exploration Policy.',
    verify: 'In the target agent session, call resolve_repo for the project through the jCodeMunch MCP server and inspect the returned repository identity and index status.'
  },
  {
    id: 'tokeneconomizer', label: 'TokenEconomizer', icon: 'gauge', kind: 'plugin',
    scopeDefault: 'user', defaultOn: false,
    install: 'Clone https://github.com/microsoft/TokenEconomizer.git and follow its installation instructions for the target agent.',
    verify: 'Inspect inspectTokeneconomizer() in src/tokeneconomizer.mjs for installed agent registrations and readiness; confirm the target session loads its registered plugin or hooks.'
  },
  {
    id: 'skills', label: 'Skills', icon: 'book', kind: 'skills',
    scopeDefault: 'agent', defaultOn: false,
    install: 'Install the selected SKILL.md package in the target agent supported skills directory using that agent installation instructions.',
    verify: 'Inspect the target session available-skills list for the installed package and confirm the session can read its SKILL.md.'
  }
].map((tool) => Object.freeze(tool)));

/** Agent and project values are true, false, or undefined (inherit). */
export function resolveEffective(toolId, { agentOverride, projectDefault, native = false } = {}) {
  const tool = TOOL_CATALOG.find((entry) => entry.id === toolId);
  if (!tool) throw new Error('unknown tool: ' + toolId);
  if (native) return { enabled: false, source: 'native', reason: 'app-managed' };
  if (agentOverride !== undefined) {
    return { enabled: agentOverride, source: 'agent-override', reason: 'explicit agent setting' };
  }
  if (projectDefault !== undefined) {
    return { enabled: projectDefault, source: 'project-default', reason: 'inherited project setting' };
  }
  return { enabled: tool.defaultOn, source: 'catalog-default', reason: 'inherited catalog setting' };
}

/** Maps are keyed by tool ID for one project and one agent. */
export function listState({ projectDefaults = {}, agentOverrides = {} } = {}) {
  return TOOL_CATALOG.map((tool) => ({
    ...tool,
    ...resolveEffective(tool.id, {
      agentOverride: agentOverrides[tool.id],
      projectDefault: projectDefaults[tool.id]
    })
  }));
}

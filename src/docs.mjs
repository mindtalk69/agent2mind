import fs from 'node:fs';
import path from 'node:path';

// The project-document contract, in one place. The scanner (cheap presence
// checks for /api/state) and the full context scan (facts + lint) must agree;
// they did not when `log` existed in one map and not the other.
export const DOC_KEYS = ['readme', 'claude', 'agents', 'context', 'log', 'ladder', 'fleet', 'decisions', 'envExample', 'policy'];

const exists = (dir, file) => {
  try { return !!fs.statSync(path.join(dir, file)); } catch { return false; }
};

export function docPresence(dir) {
  return {
    readme: exists(dir, 'README.md') || exists(dir, 'README'),
    claude: exists(dir, 'CLAUDE.md'),
    agents: exists(dir, 'AGENTS.md'),
    context: exists(dir, 'CONTEXT.md'),
    log: exists(dir, 'tasks/ROUTING-LOG.md'),
    ladder: exists(dir, 'docs/agents/LADDER.md'),
    fleet: exists(dir, 'docs/agents/fleet.json'),
    decisions: exists(dir, 'decisions.md'),
    envExample: exists(dir, '.env.example'),
    policy: exists(dir, 'docs/orchestration-policy.md')
  };
}

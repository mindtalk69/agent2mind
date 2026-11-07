import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { which } from './scan.mjs';
import { inspectTokeneconomizer, planTokeneconomizer, applyTokeneconomizer, findTeClone } from './tokeneconomizer.mjs';

const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const exists = (p) => { try { return fs.statSync(p); } catch { return null; } };
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

const POLICY = /^## Code Exploration Policy$/m;
const RTK_REF = /^@RTK\.md$/m;
const POINTER = `## Code Exploration Policy

The full jCodeMunch policy is in the global \`~/.claude/CLAUDE.md\`. This project keeps only this
pointer so the policy is not duplicated in every session; \`AGENTS.md\` carries the worker-facing
version.`;

// jCodeMunch appends its full policy to the end of CLAUDE.md. Claude already
// loads the global copy, so keep only a pointer there; AGENTS.md keeps the full
// text for worker agents. Cuts from the policy heading to EOF.
export function trimClaudePolicy(dir) {
  const file = path.join(dir, 'CLAUDE.md');
  const raw = read(file);
  if (!raw) return null;
  const m = raw.match(POLICY);
  if (!m) return null;
  const tail = raw.slice(m.index);
  if (!/jcodemunch/i.test(tail)) return null;
  if (tail.includes('This project keeps only this')) return null;
  const next = raw.slice(0, m.index).replace(/\s+$/, '') + '\n\n' + POINTER + '\n';
  if (next === raw) return null;
  const backupPath = `${file}.agent2mind.bak.${stamp()}`;
  fs.copyFileSync(file, backupPath);
  fs.chmodSync(backupPath, 0o600);
  fs.writeFileSync(file, next);
  return { file, backup: backupPath };
}

export function inspectTooling(dir, { home, python } = {}) {
  const agents = read(path.join(dir, 'AGENTS.md')) || '';
  const claude = read(path.join(dir, 'CLAUDE.md')) || '';
  const te = inspectTokeneconomizer({ home, python });
  return {
    rtk: !!exists(path.join(dir, 'RTK.md')),
    codexHook: !!exists(path.join(dir, '.codex', 'hooks.json')),
    agentsRtk: RTK_REF.test(agents),
    agentsPolicy: POLICY.test(agents),
    claudeRtk: RTK_REF.test(claude),
    claudePolicy: POLICY.test(claude),
    // TokenEconomizer is user-level, so every project reports the same state.
    // `te` stays a boolean for the dashboard chips; details are alongside.
    te: !!te.installed,
    teReady: !!te.ready,
    teAgents: te.installedAgents,
    teClone: te.clone,
    tokeneconomizer: te
  };
}

// The tools are required as installed commands. Prefer the installed binary:
// uvx re-downloads through uv's cache, which is read-only for some service
// accounts (and the fallback for older orca installs that predate --policy is
// handled by toolingApply's retry). uvx stays as the fallback when only uv is
// present, matching how Claude Code registers the MCP server.
export function findTooling() {
  const rtk = which('rtk');
  const jcm = which('jcodemunch-mcp');
  const uvx = which('uvx');
  // uvx is only a launcher: it execs the sibling `uv`. If uv is absent, use an
  // installed jcodemunch-mcp directly instead of failing inside uvx.
  const uv = which('uv');
  const canUvx = !!(uvx && uv);
  return {
    rtk,
    jcm,
    uv,
    uvx,
    jcmCmd: jcm || (canUvx ? uvx : null),
    jcmPrefix: jcm ? [] : ['jcodemunch-mcp']
  };
}

export function missingTooling({ platform = process.platform, tools = findTooling(), te = findTeClone() } = {}) {
  const out = [];
  if (!tools.rtk) {
    out.push({
      id: 'rtk',
      install: platform === 'darwin' ? 'brew install rtk'
        : platform === 'win32' ? 'winget install rtk-ai.rtk'
          : 'curl -fsSL https://raw.githubusercontent.com/rtk-ai/rtk/refs/heads/master/install.sh | sh',
      verify: 'rtk --version && rtk gain',
      url: 'https://github.com/rtk-ai/rtk'
    });
  }
  if (!tools.jcm) {
    out.push({
      id: 'jcodemunch-mcp',
      install: tools.uv ? 'uv tool install jcodemunch-mcp'
        : 'curl -LsSf https://astral.sh/uv/install.sh | sh && uv tool install jcodemunch-mcp',
      verify: 'jcodemunch-mcp --version',
      url: 'https://github.com/jgravelle/jcodemunch-mcp'
    });
  }
  if (!te) {
    out.push({
      id: 'TokenEconomizer',
      install: 'git clone https://github.com/microsoft/TokenEconomizer.git ~/TokenEconomizer',
      verify: '~/TokenEconomizer/plugin/scripts/te --help',
      url: 'https://github.com/microsoft/TokenEconomizer'
    });
  }
  return out;
}

export function toolingTarget(project, scan) {
  const p = (scan.projects || []).find((x) => x.name === project);
  if (!p) throw new Error('unknown project: ' + project);
  return p;
}

export function toolingPlan({ project, scan }) {
  const p = toolingTarget(project, scan);
  const tools = findTooling();
  return {
    project, dir: p.dir, tools, status: inspectTooling(p.dir),
    te: planTokeneconomizer(), install: missingTooling({ tools })
  };
}

function backup(file, stampValue) {
  if (!exists(file)) return null;
  const out = `${file}.agent2mind.bak.${stampValue}`;
  fs.copyFileSync(file, out);
  fs.chmodSync(out, 0o600);
  return out;
}

function run(cmd, args, { dir, env = {} }) {
  const r = spawnSync(cmd, args, {
    cwd: dir,
    encoding: 'utf8',
    timeout: 120000,
    input: '',
    env: { ...process.env, ...env }
  });
  return {
    cmd: [cmd, ...args].join(' '),
    status: r.status,
    signal: r.signal,
    stdout: String(r.stdout || '').trim(),
    stderr: String(r.stderr || '').trim()
  };
}

// Full project setup: RTK's own Codex initializer, then jCodeMunch's project
// policy. jCodeMunch's MCP registration and enforcement hooks are user-level,
// so `--client none` leaves client config alone; the global server is expected.
export function toolingApply({ dir, apply = false, env = {} }) {
  const tools = findTooling();
  const install = missingTooling({ tools });
  if (!tools.rtk) throw new Error(`rtk is not on PATH; install with: ${install.find((x) => x.id === 'rtk').install}`);
  if (!tools.jcmCmd) throw new Error(`jcodemunch-mcp is not on PATH and uvx is unavailable; install with: ${install.find((x) => x.id === 'jcodemunch-mcp').install}`);

  const stampValue = stamp();
  const backups = apply
    ? [backup(path.join(dir, 'AGENTS.md'), stampValue), backup(path.join(dir, 'CLAUDE.md'), stampValue)].filter(Boolean)
    : [];

  const results = [];
  if (apply) {
    results.push(run(tools.rtk, ['init', '--codex'], { dir, env }));
  }
  const jcmBase = [
    ...tools.jcmPrefix,
    'init',
    '--client', 'none',
    '--claude-md', 'project',
    '--yes',
    '--no-backup',
    ...(apply ? [] : ['--dry-run'])
  ];
  let jcmResult = run(tools.jcmCmd, [...jcmBase, '--policy'], { dir, env });
  // Older orca installs predate --policy. Retry without it; the status check
  // afterwards reports whether AGENTS.md still needs the policy.
  if (jcmResult.status !== 0 && /unrecognized arguments: --policy/.test(`${jcmResult.stdout}\n${jcmResult.stderr}`)) {
    jcmResult = run(tools.jcmCmd, jcmBase, { dir, env });
  }
  results.push(jcmResult);

  // TokenEconomizer is agent-level: install/register it once, then every
  // project's status reflects the same answer. The plan is printed on a dry
  // run and executed on --yes, so a project pass never silently skips it.
  const tePlan = planTokeneconomizer();
  const teOut = apply ? applyTokeneconomizer(tePlan, { env }) : { results: [], status: tePlan.status };
  results.push(...teOut.results);

  const trimmed = apply ? trimClaudePolicy(dir) : null;
  const status = inspectTooling(dir);
  const ok = results.every((x) => x.status === 0)
    && !!(status.rtk && status.codexHook && status.agentsPolicy && status.claudePolicy)
    && !!status.te;
  const failed = results.find((x) => x.status !== 0);
  return {
    dir, applied: !!apply, ok, backups, trimmed, results, status, te: teOut, tePlan,
    error: ok ? '' : (failed ? `${failed.cmd}: ${(failed.stderr || failed.stdout || 'exit ' + failed.status).slice(-400)}` : 'tooling checks are still incomplete')
  };
}

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { which } from './scan.mjs';

const read = (p) => { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } };
const exists = (p) => { try { return fs.statSync(p); } catch { return null; } };
const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

const POLICY = /^## Code Exploration Policy$/m;
const RTK_REF = /^@RTK\.md$/m;

export function inspectTooling(dir) {
  const agents = read(path.join(dir, 'AGENTS.md')) || '';
  const claude = read(path.join(dir, 'CLAUDE.md')) || '';
  return {
    rtk: !!exists(path.join(dir, 'RTK.md')),
    codexHook: !!exists(path.join(dir, '.codex', 'hooks.json')),
    agentsRtk: RTK_REF.test(agents),
    agentsPolicy: POLICY.test(agents),
    claudeRtk: RTK_REF.test(claude),
    claudePolicy: POLICY.test(claude)
  };
}

// The tools are required as installed commands. `uvx` is a fallback for
// jCodeMunch because that is how Claude Code itself registers the server.
export function findTooling() {
  const rtk = which('rtk');
  const jcm = which('jcodemunch-mcp');
  const uvx = jcm ? null : which('uvx');
  return {
    rtk,
    jcm,
    uvx,
    jcmCmd: jcm || uvx,
    jcmPrefix: jcm ? [] : ['jcodemunch-mcp']
  };
}

export function toolingTarget(project, scan) {
  const p = (scan.projects || []).find((x) => x.name === project);
  if (!p) throw new Error('unknown project: ' + project);
  return p;
}

export function toolingPlan({ project, scan }) {
  const p = toolingTarget(project, scan);
  return { project, dir: p.dir, tools: findTooling(), status: inspectTooling(p.dir) };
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
  if (!tools.rtk) throw new Error('rtk is not on PATH; install RTK for the agent user first');
  if (!tools.jcmCmd) throw new Error('jcodemunch-mcp is not on PATH and uvx is unavailable');

  const stampValue = stamp();
  const backups = apply
    ? [backup(path.join(dir, 'AGENTS.md'), stampValue), backup(path.join(dir, 'CLAUDE.md'), stampValue)].filter(Boolean)
    : [];

  const results = [];
  if (apply) {
    results.push(run(tools.rtk, ['init', '--codex'], { dir, env }));
  }
  const jcmArgs = [
    ...tools.jcmPrefix,
    'init',
    '--client', 'none',
    '--claude-md', 'project',
    '--policy',
    '--yes',
    '--no-backup',
    ...(apply ? [] : ['--dry-run'])
  ];
  results.push(run(tools.jcmCmd, jcmArgs, { dir, env }));

  return { dir, applied: !!apply, backups, results, status: inspectTooling(dir) };
}

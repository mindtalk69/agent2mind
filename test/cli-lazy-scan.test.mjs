import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { after, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-cli-scan-'));
after(() => fs.rmSync(root, { recursive: true, force: true }));
const project = path.join(root, 'projects', 'sample');
fs.mkdirSync(project, { recursive: true });

const cli = fileURLToPath(new URL('../src/cli.mjs', import.meta.url));
const scanModule = new URL('../src/scan.mjs', import.meta.url).href;
const loader = path.join(root, 'scan-loader.mjs');
const preload = path.join(root, 'preload.mjs');
fs.writeFileSync(preload, `
import cp from 'node:child_process';
import { register, syncBuiltinESMExports } from 'node:module';
// A real scan may probe installed agents even with an isolated PATH.
cp.execFileSync = () => { throw new Error('machine probe disabled in CLI tests'); };
syncBuiltinESMExports();
register('./scan-loader.mjs', import.meta.url);
`);
const realScanModule = JSON.stringify(`${scanModule}?real`);
const instrumentedScan = `
export * from ${realScanModule};
import { scanAll as realScanAll } from ${realScanModule};
let calls = 0;
export function scanAll() {
  if (++calls > Number(process.env.A2M_TEST_SCAN_LIMIT)) throw new Error('unexpected machine scan');
  return realScanAll();
}
`;
fs.writeFileSync(loader, `
export async function load(url, context, nextLoad) {
  if (url === ${JSON.stringify(scanModule)}) {
    return { format: 'module', shortCircuit: true, source: ${JSON.stringify(instrumentedScan)} };
  }
  return nextLoad(url, context);
}
`);

function runCli(args, scanLimit = 0) {
  const result = spawnSync(process.execPath, ['--import', preload, cli, ...args], {
    cwd: project,
    encoding: 'utf8',
    env: {
      ...process.env,
      AGENT2MIND_AGENT_HOME: root,
      AGENT2MIND_DATA: path.join(root, 'data'),
      AGENT2MIND_STATE: path.join(root, 'state'),
      AGENT2MIND_PLANS: path.join(root, 'plans.jsonl'),
      AGENT2MIND_PROVIDERS: path.join(root, 'data', 'providers.json'),
      AGENT2MIND_PROJECT_ROOTS: path.join(root, 'projects'),
      AGENT2MIND_DISPATCH: path.join(root, 'missing-dispatch'),
      PATH: root,
      A2M_TEST_PROVIDER_KEY: '',
      A2M_TEST_SCAN_LIMIT: String(scanLimit)
    }
  });
  assert.ifError(result.error);
  assert.equal(result.status, 0, `${args.join(' ')}: ${result.stderr}`);
  return result.stdout;
}

test('help, workplan list, and provider key show run with machine scans disabled', () => {
  assert.match(runCli(['--help']), /^usage: node src\/cli\.mjs /);
  assert.deepEqual(JSON.parse(runCli(['workplan', 'list', '--json'])).plans, []);

  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'providers.json'), JSON.stringify({
    providers: [{ id: 'fixture', kind: 'openrouter', auth: { envKey: 'A2M_TEST_PROVIDER_KEY' } }]
  }));
  assert.match(runCli(['provider', 'key', 'show', 'fixture']), /^fixture: no key$/m);
});

test('audit scans for a project name and skips the scan for a directory', () => {
  const fleetDir = path.join(project, 'docs', 'agents');
  fs.mkdirSync(fleetDir, { recursive: true });
  fs.writeFileSync(path.join(fleetDir, 'fleet.json'), JSON.stringify({ project: 'fixture', lanes: [] }));

  assert.equal(JSON.parse(runCli(['audit', '--json'])).project, 'fixture');
  assert.equal(JSON.parse(runCli(['audit', project, '--json'])).project, 'fixture');
  assert.equal(JSON.parse(runCli(['audit', 'sample', '--json'], 1)).project, 'fixture');
});

test('scan --json keeps the existing scan output', () => {
  const output = runCli(['scan', '--json'], 1);
  assert.ok(output.startsWith(`home ${root} · orca `));
  assert.match(output, /^failures: none$/m);
});

test('export reuses a single scan for strategy and health', () => {
  assert.match(runCli(['export'], 1), /^# Agent fleet strategy$/m);
});

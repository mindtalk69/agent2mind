import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const pathsSource = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'src', 'paths.mjs');

// paths.mjs decides from where it lives, so copy it to where an npm install would put it.
function dataDirFrom(location, env = {}) {
  const dir = path.join(location, 'src');
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(pathsSource, path.join(dir, 'paths.mjs'));
  const r = spawnSync(process.execPath, ['-e',
    "import(process.argv[1]).then((P) => console.log(JSON.stringify({ dir: P.DATA_DIR, installed: P.INSTALLED, strategy: P.DATA_FILE, providers: P.dataFile('providers.json') })))",
    path.join(dir, 'paths.mjs')], {
    encoding: 'utf8',
    env: { PATH: process.env.PATH, HOME: '/home/someone', ...env }
  });
  assert.equal(r.status, 0, r.stderr);
  return JSON.parse(r.stdout);
}

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-datadir-'));

test('a git checkout keeps its data in the repo, as before', () => {
  const root = path.join(tmp(), 'agent2mind');
  const got = dataDirFrom(root);
  assert.equal(got.installed, false);
  assert.equal(got.dir, path.join(root, 'data'));
  assert.equal(got.strategy, path.join(root, 'data', 'strategy.json'));
});

test('installed under node_modules, data moves to the state directory', () => {
  const root = path.join(tmp(), 'lib', 'node_modules', 'agent2mind');
  const got = dataDirFrom(root);
  assert.equal(got.installed, true);
  assert.equal(got.dir, '/home/someone/.config/agent2mind/data');
  assert.equal(got.providers, '/home/someone/.config/agent2mind/data/providers.json');
});

test('installed, AGENT2MIND_STATE gives each instance its own data', () => {
  const root = path.join(tmp(), 'node_modules', 'agent2mind');
  assert.equal(dataDirFrom(root, { AGENT2MIND_STATE: '/srv/a2m-orca' }).dir, '/srv/a2m-orca/data');
});

test('AGENT2MIND_DATA wins over both layouts', () => {
  const checkout = path.join(tmp(), 'agent2mind');
  const installed = path.join(tmp(), 'node_modules', 'agent2mind');
  assert.equal(dataDirFrom(checkout, { AGENT2MIND_DATA: '/var/lib/a2m' }).dir, '/var/lib/a2m');
  assert.equal(dataDirFrom(installed, { AGENT2MIND_DATA: '/var/lib/a2m' }).dir, '/var/lib/a2m');
});

test('no runtime code builds a data path from the package root except routing-policy.json', () => {
  const src = path.resolve(path.dirname(pathsSource));
  const offenders = [];
  for (const file of fs.readdirSync(src).filter((f) => f.endsWith('.mjs') && f !== 'paths.mjs')) {
    const text = fs.readFileSync(path.join(src, file), 'utf8');
    for (const m of text.matchAll(/path\.join\((?:P\.)?ROOT,\s*'data'[^)]*\)/g)) {
      if (!/routing-policy\.json/.test(m[0])) offenders.push(file + ': ' + m[0]);
    }
  }
  assert.deepEqual(offenders, []);
});

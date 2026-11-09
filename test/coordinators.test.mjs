import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { COORDINATORS, DEFAULT_AGENTS, EXCLUDED } from '../src/agents.mjs';
import { scanCoordinators } from '../src/scan.mjs';
import { DISCOVERABLE } from '../src/discovery.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

test('coordinators are a named set that can never enter the worker roster', () => {
  assert.deepEqual(COORDINATORS.map((c) => c.id), ['claude', 'hermes', 'jev']);
  assert.deepEqual([...EXCLUDED].sort(), ['claude', 'hermes', 'jev']);
  for (const c of COORDINATORS) {
    assert.ok(c.role, c.id + ' carries a display role');
    assert.ok(!DEFAULT_AGENTS.some((a) => a.id === c.id), c.id + ' is not a default worker');
    // Scan & register would otherwise offer the coordinator as a new worker.
    assert.ok(!DISCOVERABLE.some((a) => a.id === c.id), c.id + ' is not discoverable');
    if (c.bin) assert.ok(!DISCOVERABLE.some((a) => a.bin === c.bin), c.id + ' bin is not a worker bin');
  }
});

test('scanCoordinators reports PATH evidence without inventing a lane', () => {
  const seen = [];
  const list = scanCoordinators({
    whichFn: (bin) => { seen.push(bin); return bin === 'hermes' ? '/opt/hermes' : null; }
  });
  assert.deepEqual(seen.sort(), ['claude', 'hermes'], 'JEV has no CLI to resolve');
  const by = Object.fromEntries(list.map((c) => [c.id, c]));
  assert.equal(by.hermes.found, true);
  assert.equal(by.hermes.path, '/opt/hermes');
  assert.equal(by.hermes.role, 'Agent Coordinator');
  assert.equal(by.claude.found, false);
  assert.equal(by.claude.path, null);
  assert.equal(by.jev.bin, null);
  assert.equal(by.jev.found, false);
  for (const c of list) {
    assert.equal(c.lane, undefined, c.id + ' has no lane');
    assert.equal(c.dispatchable, undefined, c.id + ' is not dispatchable');
    assert.equal(c.model, undefined, c.id + ' has no worker model');
  }
});

test('scanAll carries coordinator facts and names the account that proved them', () => {
  const src = read('src/scan.mjs');
  assert.match(src, /coordinators: scanCoordinators\(\)/);
  assert.match(src, /account: accountName\(\)/);
  const cli = read('src/cli.mjs');
  assert.match(cli, /scan\.coordinators/);
  assert.match(cli, /observed, never workers/);
});

test('the Fleet renders coordinators as a read-only strip, not as cards', () => {
  const app = read('public/app.js');
  const html = read('public/index.html');
  const css = read('public/style.css');
  assert.match(html, /<div class="coordinators" id="coordinators"/);
  assert.match(app, /function renderCoordinators\(\)/);
  const start = app.indexOf('function renderCoordinators() {');
  assert.notEqual(start, -1);
  const end = app.indexOf('function renderFleet() {', start);
  assert.notEqual(end, -1, 'renderCoordinators sits before renderFleet');
  const strip = app.slice(start, end);
  assert.match(strip, /S\.scan\.coordinators/);
  assert.match(strip, /data-coordinator=/);
  // A coordinator is observed, never configured or removed from this strip.
  assert.doesNotMatch(strip, /data-pick|data-remove|pickerbtn|extraFlags|openPicker/);
  assert.match(app, /function renderFleet\(\) \{\s*\n\s*renderCoordinators\(\);/);
  assert.match(css, /\.coordinators\{/);
  assert.match(css, /\.coordinators\[hidden\]\{display:none\}/);
});

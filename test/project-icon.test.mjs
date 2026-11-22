import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findProjectIcon, readProjectIcon, MAX_ICON_BYTES } from '../src/project-icon.mjs';

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-icon-'));
const put = (root, rel, bytes = 10) => {
  const f = path.join(root, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, Buffer.alloc(bytes, 1));
  return f;
};

test('finds the best-named icon, preferring shallower files on a tie', () => {
  const d = tmp();
  put(d, 'static/img/logo.png');
  put(d, 'static/img/favicon.ico');
  put(d, 'apps/dash/src/app/favicon.svg');
  put(d, 'web/favicon.svg');
  assert.equal(findProjectIcon(d), 'web/favicon.svg');
});

test('ignores dependency, build and hidden folders, oversize files and projects without icons', () => {
  const d = tmp();
  put(d, 'node_modules/pkg/favicon.svg');
  put(d, 'dist/favicon.svg');
  put(d, '.next/favicon.svg');
  put(d, 'public/favicon.svg', MAX_ICON_BYTES + 1);
  assert.equal(findProjectIcon(d), null);
  put(d, 'public/logo.png');
  assert.equal(findProjectIcon(d), 'public/logo.png');
  assert.equal(findProjectIcon(tmp()), null);
});

test('readProjectIcon serves only image files inside the project', () => {
  const d = tmp();
  const outside = tmp();
  put(d, 'web/favicon.svg');
  put(d, 'README.md');
  put(outside, 'secret.png');
  fs.symlinkSync(path.join(outside, 'secret.png'), path.join(d, 'web', 'link.png'));
  const ok = readProjectIcon(d, 'web/favicon.svg');
  assert.equal(ok.type, 'image/svg+xml');
  assert.equal(ok.body.length, 10);
  assert.equal(readProjectIcon(d, 'README.md'), null, 'not an image type');
  assert.equal(readProjectIcon(d, '../' + path.basename(outside) + '/secret.png'), null, 'path escape');
  assert.equal(readProjectIcon(d, 'web/link.png'), null, 'symlink out of the project');
  assert.equal(readProjectIcon(d, 'web/missing.png'), null);
});

test('icon endpoint serves only the scanned path, sandboxed', () => {
  const server = fs.readFileSync(new URL('../src/server.mjs', import.meta.url), 'utf8');
  const route = server.slice(server.indexOf("url.pathname === '/api/projects/icon'"));
  const body = route.slice(0, route.indexOf('return res.end(icon.body);'));
  assert.match(body, /readProjectIcon\(project\.dir, project\.icon\)/);
  assert.match(body, /sandbox/);
  assert.match(body, /'x-content-type-options': 'nosniff'/);
});

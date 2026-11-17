/*
 * Acceptance test for capability evidence in the map's Details drawer (lead-written,
 * before the change). public/capability-view.js is a classic script that publishes
 * globalThis.A2M_CAPABILITY = { workerFor, inspectorHtml, markerFor }; app.js wires it.
 * Data: GET /api/capabilities/profiles (src/capability-registry.mjs).
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

await import('../public/capability-view.js');
const C = globalThis.A2M_CAPABILITY;
const html = fs.readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const app = fs.readFileSync(new URL('../public/app.js', import.meta.url), 'utf8');
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');

const desc = (over = {}) => ({
  configuredModel: 'm-config', observedModel: '', modelMatch: 'unknown', availability: 'ready',
  evidenceFreshness: 'catalog evidence is within its expiry',
  suitability: { testedOutcomes: 'none logged', missingTools: [], unknownTools: ['shell'] },
  limitations: [], userNote: null, ...over
});
const prof = (project, worker, d) => ({ project, worker, key: `${project}/${worker}`, modelMatch: d.modelMatch, description: d });
const snap = { version: 'abc123def456', refreshedAt: '2026-11-17T15:21:51.864Z', workers: [prof('p1', 'pi', desc({ modelMatch: 'differs', observedModel: 'm-seen' })), prof('p2', 'pi', desc({ configuredModel: 'other' }))] };

test('workerFor picks the profile of the selected project only', () => {
  assert.equal(C.workerFor(snap, 'p1', 'pi').description.observedModel, 'm-seen');
  assert.equal(C.workerFor(snap, 'p2', 'pi').description.configuredModel, 'other');
  assert.equal(C.workerFor(snap, null, 'pi'), null, 'no project: no profile, configurations differ per project');
  assert.equal(C.workerFor(snap, 'p1', 'codex'), null);
  assert.equal(C.workerFor(null, 'p1', 'pi'), null);
});

test('inspector block keeps availability, evidence and tested apart, with both models', () => {
  const out = C.inspectorHtml(C.workerFor(snap, 'p1', 'pi'), esc, { version: snap.version });
  assert.equal((out.match(/data-capability="/g) || []).length, 1);
  assert.match(out, /data-model-match="differs"/);
  assert.match(out, /data-cap-availability="ready"/);
  assert.match(out, /data-cap-evidence[^>]*>[^<]*within its expiry/);
  assert.match(out, /data-cap-tested[^>]*>[^<]*none logged/);
  assert.ok(out.includes('m-config') && out.includes('m-seen'));
  assert.ok(out.includes('abc123def456'), 'names the snapshot version it shows');
  assert.doesNotMatch(out, /\bverified\b/i);
});

test('unknown observed model reads "not observed"; unknown tools are not called missing', () => {
  const out = C.inspectorHtml(C.workerFor(snap, 'p2', 'pi'), esc, {});
  assert.match(out, /not observed/i);
  assert.match(out, /data-model-match="unknown"/);
  assert.doesNotMatch(out, /data-cap-missing/);
});

test('no profile gives an honest empty state, not a blank', () => {
  assert.match(C.inspectorHtml(null, esc, {}), /data-capability="none"/);
  assert.match(C.inspectorHtml(null, esc, { needsProject: true }), /pick a project/i);
});

test('catalog text and notes are escaped and bounded', () => {
  const evil = '<img src=x onerror=alert(1)>';
  const p = prof('p1', 'x', desc({ limitations: [evil, 'b', 'c', 'd', 'e', 'f'], userNote: evil, configuredModel: evil }));
  const out = C.inspectorHtml(p, esc, {});
  assert.ok(!out.includes(evil));
  assert.ok(out.includes(esc(evil)));
  assert.ok((out.match(/<li/g) || []).length <= 4, 'at most 4 limitations');
});

test('card marker only for a real configured/observed difference', () => {
  assert.match(C.markerFor(C.workerFor(snap, 'p1', 'pi'), esc), /data-cap-marker="differs"/);
  assert.equal(C.markerFor(C.workerFor(snap, 'p2', 'pi'), esc), '');
  assert.equal(C.markerFor(null, esc), '');
});

test('the dashboard loads the module and wires the drawer, the card and the fetch', () => {
  const mod = html.indexOf('capability-view.js');
  assert.ok(mod > -1 && mod < html.indexOf('app.js'), 'capability-view.js loads before app.js');
  assert.match(app, /\/api\/capabilities\/profiles/);
  const inspector = app.slice(app.indexOf('function archInspectorAgent'), app.indexOf('function archInspectorDockActions'));
  assert.match(inspector, /A2M_CAPABILITY\.inspectorHtml\(/);
  const card = app.slice(app.indexOf('function archAgentCard'), app.indexOf('function archAgentCard') + 6000);
  assert.match(card, /A2M_CAPABILITY\.markerFor\(/);
});

test('a matching model is marked ok; no snapshot at all is not called "no profile"', () => {
  const same = prof('p1', 'x', desc({ modelMatch: 'same', observedModel: 'm-config' }));
  assert.match(C.inspectorHtml(same, esc, {}), /class="ok"[^>]*>same</);
  const out = C.inspectorHtml(null, esc, { unavailable: true });
  assert.match(out, /data-capability="none"/);
  assert.match(out, /no snapshot/i);
  assert.doesNotMatch(out, /no capability evidence profile for this worker/i);
});

test('app.js: one fetch path with a shared in-flight promise, a timeout, and no await before the first render', () => {
  const load = app.slice(app.indexOf('async function load('), app.indexOf('async function load(') + 1500);
  assert.doesNotMatch(load, /await fetchCapabilities/, 'load() must not wait for the registry');
  const fetcher = app.slice(app.indexOf('function fetchCapabilities'), app.indexOf('function fetchCapabilities') + 2500);
  assert.match(fetcher, /AbortSignal\.timeout\(|AbortController/, 'the profiles request has a timeout');
  assert.match(fetcher, /CAP_INFLIGHT/, 'overlapping calls share one in-flight promise');
});

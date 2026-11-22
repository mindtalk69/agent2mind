import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readFleetObservations, regionFromCloud, shortOrg } from '../src/fleetgeo.mjs';
import { buildGeoSnapshot, observersOf } from '../src/geo.mjs';

function evidenceDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-fleetgeo-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const write = (name, results, observedAt = '2026-11-22T06:00:00.000Z') =>
    fs.writeFileSync(path.join(dir, name), JSON.stringify({ observedAt, platform: 'linux', results }));
  return { dir, write };
}
const edge = (ip, org) => ({ ip, asn: 13335, org, cloudRegion: null, plane: 'EDGE' });

test('reads the newest observation per agent and maps fleet-geo CLI names to agent ids', (t) => {
  const { dir, write } = evidenceDir(t);
  write('2026-11-22T06-00-00-000Z-w1.json', [{ lane: 'W1', cli: 'codex', startedAt: '2026-11-22T06:00:00.000Z', verdict: 'OBSERVED', exitCode: 0,
    hosts: [{ host: 'old.example.com', port: 443, via: ['proxy-connect'], up: 1, down: 1 }] }]);
  write('2026-11-22T07-00-00-000Z-w1.json', [{ lane: 'W1', cli: 'codex', startedAt: '2026-11-22T07:00:00.000Z', verdict: 'OBSERVED', exitCode: 0,
    hosts: [
      { host: 'ab.chatgpt.com', port: 443, via: ['proxy-connect'], up: 10, down: 10, ipLocations: [edge('104.18.1.1', 'CLOUDFLARENET')] },
      { host: 'chatgpt.com', port: 443, via: ['proxy-connect'], up: 100, down: 900, ipLocations: [edge('104.18.1.2', 'CLOUDFLARENET')] },
      { host: 'chatgpt.com', port: 39045, via: ['tls-sni'], up: 0, down: 0 },
      { host: 'bad host!', port: 443 },
    ] }]);
  write('2026-11-22T06-30-00-000Z-w3.json', [{ lane: 'W3', cli: 'antigravity', startedAt: '2026-11-22T06:30:00.000Z', verdict: 'OBSERVED', exitCode: 0,
    hosts: [{ host: 'daily-cloudcode-pa.googleapis.com', port: 443, up: 5, down: 5 }] }]);
  write('2026-11-22T06-40-00-000Z-b.json', [{ lane: 'B', cli: 'hermes', startedAt: '2026-11-22T06:40:00.000Z', verdict: 'LOCAL_GATEWAY', exitCode: 2, hosts: [], loopbackPorts: [34101],
    gateways: [{ port: 34101, pid: 1700, process: 'hermes', newConnections: [], preexisting: [{ ip: '2606:4700:10::1', port: 443 }] }] }]);
  fs.writeFileSync(path.join(dir, 'zz-broken.json'), '{not json');

  const o = readFleetObservations({ dir });
  assert.equal(o.available, true);
  assert.deepEqual(Object.keys(o.agents).sort(), ['agy', 'codex', 'hermes']);
  assert.equal(o.agents.codex.observedAt, '2026-11-22T07:00:00.000Z', 'newest run wins');
  assert.deepEqual(o.agents.codex.hosts.map((h) => h.host), ['chatgpt.com', 'ab.chatgpt.com'], 'deduped, invalid dropped, largest first');
  assert.equal(o.agents.codex.hosts[0].plane, 'EDGE');
  assert.equal(o.agents.codex.hosts[0].edgeOrg, 'CLOUDFLARENET');
  assert.equal(o.agents.codex.hosts[0].region, null, 'an edge never yields a region');
  assert.equal(o.agents.agy.hosts[0].plane, 'UNCLASSIFIED');
  assert.deepEqual(o.agents.hermes.loopbackPorts, [34101]);
  assert.deepEqual(o.agents.hermes.gateways, [{ port: 34101, process: 'hermes', newConnections: 0 }]);
});

test('a missing evidence directory is empty, not an error', () => {
  const o = readFleetObservations({ dir: path.join(os.tmpdir(), 'a2m-fleetgeo-does-not-exist') });
  assert.equal(o.available, false);
  assert.deepEqual(o.agents, {});
});

test('an address without ASN or cloud data is UNKNOWN whatever plane the file claims', (t) => {
  const { dir, write } = evidenceDir(t);
  write('a.json', [{ lane: 'C', cli: 'claude', startedAt: '2026-11-22T06:00:00.000Z',
    hosts: [{ host: 'api.anthropic.com', port: 443, up: 1, down: 1, ipLocations: [{ ip: '2607:6bc0::10', asn: null, org: null, cloudRegion: null, plane: 'ENDPOINT' }] }] }]);
  assert.equal(readFleetObservations({ dir }).agents.claude.hosts[0].plane, 'UNKNOWN');
});

test('snapshot: observed agents annotate endpoints; only an ENDPOINT in a published region places a pin', (t) => {
  const { dir, write } = evidenceDir(t);
  write('a.json', [
    { lane: 'W4', cli: 'pi', startedAt: '2026-11-22T06:00:00.000Z',
      hosts: [{ host: 'openrouter.ai', port: 443, up: 1, down: 1, ipLocations: [edge('104.18.3.115', 'CLOUDFLARENET')] }] },
    { lane: 'W9', cli: 'worker', startedAt: '2026-11-22T06:00:00.000Z',
      hosts: [{ host: 'inference.example.com', port: 443, up: 1, down: 1,
        ipLocations: [{ ip: '3.5.140.1', asn: 16509, org: 'AMAZON-02', cloudRegion: 'aws/eu-central-1', plane: 'ENDPOINT' }] }] },
  ]);
  const observations = readFleetObservations({ dir });
  const cache = path.join(dir, 'geo-cache.json');
  const s = buildGeoSnapshot({ file: cache, host: { hostname: 'h' }, observations, providers: [
    { id: 'or', endpoint: 'https://openrouter.ai/api/v1' },
    { id: 'inf', endpoint: 'https://inference.example.com/v1' },
    { id: 'quiet', endpoint: 'https://quiet.example.com/v1' },
  ] });
  const at = (id) => s.endpoints.find((e) => e.id === id);
  assert.deepEqual(at('or').observedBy.map((o) => [o.agent, o.plane]), [['pi', 'EDGE']]);
  assert.equal(at('or').status, 'unknown', 'an observed edge is not a location');
  assert.equal(at('inf').status, 'known');
  assert.equal(at('inf').source, 'observed-region');
  assert.equal(at('inf').accuracy, 'published-prefix');
  assert.equal(at('inf').location, 'eu-central-1');
  assert.equal(at('quiet').observedBy, undefined);
  assert.deepEqual(Object.keys(s.observed.agents).sort(), ['pi', 'worker']);
  assert.deepEqual(observersOf(observations, 'nobody.example.com'), []);
});

test('cloud region tokens map to known anchors only', () => {
  assert.equal(regionFromCloud('aws/us-east-1').label, 'us-east-1');
  assert.equal(regionFromCloud('gcp/asia-southeast9'), null);
  assert.equal(regionFromCloud(null), null);
});

test('network owner names are trimmed to the company', () => {
  assert.equal(shortOrg('CLOUDFLARENET - Cloudflare, Inc., US'), 'Cloudflare');
  assert.equal(shortOrg('GOOGLE - Google LLC, US'), 'Google');
  assert.equal(shortOrg('GOOGLE-CLOUD-PLATFORM - Google LLC, US'), 'Google');
  assert.equal(shortOrg('AMAZON-02 - Amazon.com, Inc., US'), 'Amazon');
  assert.equal(shortOrg('ANTHROPIC - Anthropic, PBC, US'), 'Anthropic');
  assert.equal(shortOrg('FACEBOOK - Facebook, Inc., US'), 'Meta');
  assert.equal(shortOrg('CLOUDFLARENET'), 'CLOUDFLARENET', 'no company part: keep the net name');
  assert.equal(shortOrg(null), null);
});

test('fleet-geo mapPins pass through validated: measured edge PoP, origin only when present', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'a2m-fleetgeo-pins-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, 'a.json'), JSON.stringify({ results: [{ lane: 'W7', cli: 'dsh', startedAt: '2026-11-22T08:00:00.000Z', hosts: [
    { host: 'api.deepseek.com', port: 443, up: 1, down: 1, edgePop: { pop: 'CGK', vendor: 'AWS CloudFront' },
      ipLocations: [{ ip: '3.173.21.63', asn: 16509, org: 'AMAZON-02 - Amazon.com, Inc., US', plane: 'EDGE' }],
      locate: { mapPins: { edge: { lat: -6.13, lon: 106.66, place: 'Jakarta', country: 'ID', iata: 'CGK', plane: 'EDGE', precision: 'pop', source: 'AWS CloudFront x-amz-cf-pop' }, origin: null } } },
    { host: 'bad.example', port: 443, up: 1, down: 0,
      locate: { mapPins: { edge: { lat: 500, lon: 0, plane: 'EDGE' }, origin: { lat: 1, lon: 2, plane: 'EDGE' } } } },
  ] }] }));
  const [good, bad] = readFleetObservations({ dir }).agents.dsh.hosts;
  assert.equal(good.edgePin.iata, 'CGK');
  assert.equal(good.edgePin.vendor, 'AWS CloudFront');
  assert.equal(good.originPin, null);
  assert.equal(bad.edgePin, null, 'out-of-range coordinates are dropped');
  assert.equal(bad.originPin, null, 'a pin on the wrong plane is dropped');
});

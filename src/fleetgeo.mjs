// Read fleet-geo observe_endpoints evidence (https://github.com/mindtalk69/fleet-geo-mcp).
//
// fleet-geo runs each lane's CLI once and records the hosts it really connected to, with
// each destination IP labelled EDGE (CDN/anycast), ENDPOINT (unicast) or UNKNOWN. This
// module only reads those files: no network, no subprocess, safe on the request path.
// Observed hosts are CONTROL-plane facts; only an ENDPOINT address inside a published
// cloud region may place a pin, never an edge.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLOUD_REGIONS } from './geo.mjs';

export const FLEETGEO_DIR = process.env.AGENT2MIND_FLEETGEO_DIR ||
  path.join(os.homedir(), 'projects', 'fleet-geo-mcp', 'observations');
// fleet-geo names lanes by CLI; agent2mind by agent id. Only the names that differ.
const CLI_TO_AGENT = { antigravity: 'agy', 'dsh-tui': 'dsh' };
const MAX_FILES = 200;
const MAX_HOSTS = 20;

const str = (v, max = 253) => (typeof v === 'string' && v.length <= max ? v : null);

// "CLOUDFLARENET - Cloudflare, Inc., US" -> "Cloudflare". Registry org strings are
// "<NETNAME> - <Company>, <suffix>, <CC>"; the company is the readable part.
const RENAMED = { facebook: 'Meta' };
export function shortOrg(org) {
  if (typeof org !== 'string' || !org.trim()) return null;
  const company = (org.includes(' - ') ? org.split(' - ').slice(1).join(' - ') : org).split(',')[0]
    .replace(/\.com$/i, '').replace(/\s+(LLC|Inc\.?|Corp\.?|Corporation|PBC|Ltd\.?|GmbH)$/i, '').trim();
  return RENAMED[company.toLowerCase()] || company || null;
}
const hostOk = (h) => typeof h === 'string' && /^[a-z0-9.-]{1,253}$/i.test(h);

/** "aws/us-east-1" (fleet-geo cloudRegion) -> a CLOUD_REGIONS anchor, or null. */
export function regionFromCloud(cloudRegion) {
  const token = String(cloudRegion || '').toLowerCase().split('/').pop();
  return token && CLOUD_REGIONS[token] ? CLOUD_REGIONS[token] : null;
}

/** A fleet-geo mapPin, validated: finite in-range coordinates and short strings only. */
function pinOf(p, plane, vendor) {
  if (!p || p.plane !== plane || !Number.isFinite(p.lat) || !Number.isFinite(p.lon) ||
    Math.abs(p.lat) > 90 || Math.abs(p.lon) > 180) return null;
  return {
    lat: p.lat, lon: p.lon,
    place: str(p.place, 80), country: str(p.country, 2),
    iata: typeof p.iata === 'string' && /^[A-Z]{3}$/.test(p.iata) ? p.iata : null,
    precision: str(p.precision, 20), source: str(p.source, 160), vendor: str(vendor, 60),
    ...(plane === 'ORIGIN' ? { confidence: str(p.confidence, 20), basis: str(p.basis, 40) } : {}),
  };
}

function normalizeHost(h) {
  if (!h || !hostOk(h.host)) return null;
  const locs = (Array.isArray(h.ipLocations) ? h.ipLocations : []).slice(0, 8).map((l) => {
    // An address with neither ASN nor cloud data is unclassified, whatever label it carries.
    const classified = l && (l.asn != null || l.cloudRegion);
    return {
      ip: str(l?.ip, 64),
      plane: classified && ['EDGE', 'ENDPOINT'].includes(l.plane) ? l.plane : 'UNKNOWN',
      org: str(l?.org, 120),
      cloudRegion: str(l?.cloudRegion, 60),
    };
  });
  const region = locs.filter((l) => l.plane === 'ENDPOINT').map((l) => regionFromCloud(l.cloudRegion)).find(Boolean) || null;
  const planes = [...new Set(locs.map((l) => l.plane))];
  return {
    host: h.host.toLowerCase(),
    port: Number.isInteger(h.port) ? h.port : null,
    via: (Array.isArray(h.via) ? h.via : []).map((v) => str(v, 40)).filter(Boolean),
    bytes: (Number(h.up) || 0) + (Number(h.down) || 0),
    plane: planes.length === 1 ? planes[0] : planes.includes('EDGE') ? 'EDGE' : planes.length ? 'MIXED' : 'UNCLASSIFIED',
    edgeOrg: shortOrg(locs.find((l) => l.plane === 'EDGE')?.org),
    region: region ? { label: region.label, lat: region.lat, lon: region.lon } : null,
    // Two-layer pins from fleet-geo: the measured CDN PoP, and an origin only once anchored.
    edgePin: pinOf(h.locate?.mapPins?.edge, 'EDGE', str(h.edgePop?.vendor, 60) || shortOrg(locs.find((l) => l.plane === 'EDGE')?.org)),
    originPin: pinOf(h.locate?.mapPins?.origin, 'ORIGIN', null),
  };
}

/**
 * Newest observation per agent from fleet-geo's observations directory.
 * Returns { source, agents: { <agentId>: { lane, cli, observedAt, verdict, exitCode, hosts[], loopbackPorts[] } } }.
 * A missing directory or malformed file is an empty result, never a page failure.
 */
export function readFleetObservations({ dir = FLEETGEO_DIR } = {}) {
  const agents = {};
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).sort().reverse().slice(0, MAX_FILES); }
  catch { return { source: dir, available: false, agents }; }
  for (const file of files) {
    let data;
    try { data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8')); } catch { continue; }
    for (const r of Array.isArray(data?.results) ? data.results : []) {
      const cli = str(r?.cli, 40);
      if (!cli || r.error) continue;
      const agent = CLI_TO_AGENT[cli] || cli;
      const observedAt = str(r.startedAt, 40) || str(data.observedAt, 40);
      // Files sort newest first, but compare times so a re-run always wins.
      if (agents[agent] && String(agents[agent].observedAt) >= String(observedAt)) continue;
      agents[agent] = {
        lane: str(r.lane, 16),
        cli,
        observedAt,
        verdict: str(r.verdict, 24),
        exitCode: Number.isInteger(r.exitCode) ? r.exitCode : null,
        hosts: (Array.isArray(r.hosts) ? r.hosts : []).map(normalizeHost).filter(Boolean)
          .filter((h, i, all) => all.findIndex((x) => x.host === h.host) === i)
          .sort((a, b) => b.bytes - a.bytes).slice(0, MAX_HOSTS),
        loopbackPorts: (Array.isArray(r.loopbackPorts) ? r.loopbackPorts : []).filter(Number.isInteger).slice(0, 10),
        // A CLI that hands off to a local gateway (hermes -> its own daemon): who listens,
        // and how many outbound connections that gateway opened during the run.
        gateways: (Array.isArray(r.gateways) ? r.gateways : []).slice(0, 4).filter((g) => Number.isInteger(g?.port)).map((g) => ({
          port: g.port,
          process: str(g.process, 60),
          newConnections: Array.isArray(g.newConnections) ? g.newConnections.length : 0,
        })),
      };
    }
  }
  return { source: dir, available: true, agents };
}

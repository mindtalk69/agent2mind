#!/usr/bin/env node
// Reproduces the Orca panel's read load against an agent2mind server.
//
// Cadences come from agent2mind-orca/vendor/agent2mind/app.js:
//   - /api/live/state?source=<s>&since=<seq>&boot=<bootId>: LIVE_POLL_ACTIVE=1500 ms
//     while tasks are active, LIVE_POLL_IDLE=4000 ms when idle, LIVE_POLL_HIDDEN=10000 ms
//     when hidden (app.js ~5899-6230). The next poll is scheduled after the answer
//     arrives (execPollingLoop schedules in `finally`).
//   - /api/capabilities/profiles + /api/notices: one setInterval(…, 60000) (~line 323).
//   - /api/state: no timer exists in the panel (app.js ~11293 loads it once at frame
//     init, ~35 action handlers reload it). This poller uses --state-ms (default 60000)
//     as a stand-in for "one panel-open fetch plus occasional operator actions" and
//     holds it constant across runs so only the live cadence differs.
//
// Usage:
//   node ql-perf-7317-panel-poller.mjs [--base http://127.0.0.1:7319] [--source orca]
//        [--live-ms 1500] [--state-ms 60000] [--caps-ms 60000] [--notices-ms 60000]
//        [--seconds 300] [--log runs.jsonl]
//
// One JSON line per request: { ep, at, ms, bytes, status, kind?, messages?, seq? }.

const args = {};
for (let i = 2; i < process.argv.length; i += 2) {
  const key = (process.argv[i] || '').replace(/^--/, '');
  args[key] = process.argv[i + 1];
}
const BASE = args.base || 'http://127.0.0.1:7319';
const SOURCE = args.source || 'orca';
const LIVE_MS = args['live-ms'] === 'none' ? Infinity : (Number(args['live-ms']) || 1500);
const STATE_MS = Number(args['state-ms']) || 60000;
const CAPS_MS = Number(args['caps-ms']) || 60000;
const NOTICES_MS = Number(args['notices-ms']) || 60000;
const SECONDS = Number(args.seconds) || 300;
const LOG = args.log || null;
const TOKEN = args.token || '';

import fs from 'node:fs';
const out = LOG ? fs.createWriteStream(LOG, { flags: 'w' }) : process.stdout;
const deadline = Date.now() + SECONDS * 1000;
let done = false;

function emit(row) {
  row.at = new Date().toISOString();
  out.write(JSON.stringify(row) + '\n');
}

async function timed(ep, path, timeoutMs) {
  const t0 = process.hrtime.bigint();
  let bytes = 0, status = 0, json = null, error = '';
  try {
    const headers = { accept: 'application/json' };
    if (TOKEN) headers.authorization = 'Bearer ' + TOKEN;
    const res = await fetch(BASE + path, { headers, signal: AbortSignal.timeout(timeoutMs) });
    status = res.status;
    const text = await res.text();
    bytes = Buffer.byteLength(text);
    json = text ? JSON.parse(text) : null;
  } catch (e) {
    error = String((e && e.message) || e).slice(0, 120);
  }
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  return { ep, path, ms: Math.round(ms * 10) / 10, bytes, status, json, error };
}

// Live loop: mirrors execPollingLoop — first read is a full snapshot, every later
// read carries since=<seq>&boot=<bootId>, and the next read is scheduled after the
// answer (not on a wall-clock timer), so a slow answer lengthens the cycle.
async function liveLoop() {
  if (!Number.isFinite(LIVE_MS)) return; // --live-ms none: live polling disabled
  let seq = null, boot = null, n = 0;
  while (!done) {
    const incremental = seq != null && boot;
    const path = `/api/live/state?source=${SOURCE}` + (incremental ? `&since=${seq}&boot=${boot}` : '');
    const r = await timed('live', path, 90000);
    const row = { ep: r.ep, ms: r.ms, bytes: r.bytes, status: r.status, error: r.error, poll: ++n, incremental };
    if (r.json && r.json.kind) {
      row.kind = r.json.kind;
      if (r.json.kind === 'patches') row.messages = (r.json.messages || []).length;
      row.seq = r.json.seq;
      if (r.json.kind === 'snapshot' && r.json.snapshot) {
        seq = r.json.snapshot.seq;
        boot = r.json.snapshot.bootId;
        row.tasks = (r.json.snapshot.tasks || []).length;
      } else if (r.json.seq != null) {
        seq = r.json.seq;
        boot = r.json.bootId || boot;
      }
    }
    emit(row);
    const wait = deadline - Date.now() >= 0 ? Math.max(0, deadline - Date.now()) : -1;
    if (wait === -1) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(LIVE_MS, wait)));
    if (Date.now() >= deadline) break;
  }
}

// Slow loops: /api/state once at init (the panel's frame-init load) then on an
// interval; capabilities + notices on their 60 s interval from the panel.
async function intervalLoop(ep, path, ms, timeoutMs) {
  let first = true;
  while (!done) {
    const r = await timed(ep, path, timeoutMs);
    emit({ ep: r.ep, ms: r.ms, bytes: r.bytes, status: r.status, error: r.error, first });
    first = false;
    const remain = deadline - Date.now();
    if (remain <= 0) break;
    await new Promise((resolve) => setTimeout(resolve, Math.min(ms, remain)));
    if (Date.now() >= deadline) break;
  }
}

const loops = [
  liveLoop(),
  intervalLoop('state', '/api/state', STATE_MS, 90000),
  intervalLoop('caps', '/api/capabilities/profiles', CAPS_MS, 8000),
  intervalLoop('notices', '/api/notices', NOTICES_MS, 8000)
];
setTimeout(() => { done = true; }, SECONDS * 1000);
await Promise.all(loops.map((p) => p.catch((e) => emit({ ep: 'loop-error', error: String((e && e.message) || e) }))));
if (LOG) out.end();

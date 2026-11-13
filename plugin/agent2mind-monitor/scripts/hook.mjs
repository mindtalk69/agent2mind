#!/usr/bin/env node
// agent2mind-monitor: forwards one Claude Code hook payload to the agent2mind
// dashboard. It must never slow down or fail a Claude Code session, so it has
// a short timeout, prints nothing and always exits 0 — also when the dashboard
// is not running.
//
//   A2M_URL    dashboard origin (default http://127.0.0.1:7317)
//   A2M_TOKEN  bearer token, only when the dashboard was started with one
const origin = (process.env.A2M_URL || 'http://127.0.0.1:7317').replace(/\/+$/, '');
const token = process.env.A2M_TOKEN || '';

async function main() {
  let body = '';
  process.stdin.setEncoding('utf8');
  for await (const chunk of process.stdin) {
    body += chunk;
    if (body.length > 1_000_000) return;
  }
  if (!body.trim()) return;
  const headers = { 'content-type': 'application/json' };
  if (token) headers.authorization = 'Bearer ' + token;
  await fetch(origin + '/api/hooks/claude', { method: 'POST', headers, body, signal: AbortSignal.timeout(1500) });
}

main().catch(() => {}).finally(() => process.exit(0));

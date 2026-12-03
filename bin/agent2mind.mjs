#!/usr/bin/env node
// The installed `agent2mind` command. `serve` and the service installer live here;
// every other command is the existing CLI (src/cli.mjs), which reads process.argv itself.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const entry = fileURLToPath(import.meta.url);
const [cmd, ...rest] = process.argv.slice(2);

const USAGE = `agent2mind - coding-agent fleet dashboard

  agent2mind serve [--port 7317] [--host 127.0.0.1] [--state <dir>]
      Run the dashboard in this terminal.

  agent2mind install-service [--port 7317] [--host 127.0.0.1] [--state <dir>]
                             [--name <unit>] [--dry-run]
      Keep it running: a systemd user unit (Linux) or a LaunchAgent (macOS).
      A host other than loopback gets a generated access token.

  agent2mind uninstall-service [--port 7317] [--name <unit>] [--dry-run]

  agent2mind install-service --a2a [--port 7318] [--host 127.0.0.1] [--dry-run]
      Install the separate A2A gateway systemd user unit (Linux).
  agent2mind uninstall-service --a2a [--dry-run]

  agent2mind scan | plan | apply | ladder | context | lane ...
      The fleet CLI.
`;

if (!cmd || cmd === 'help' || cmd === '--help' || cmd === '-h') {
  process.stdout.write(USAGE);
} else if (cmd === '--version' || cmd === '-v') {
  const pkg = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  console.log(pkg.version);
} else if (cmd === 'serve') {
  // Flags only override the environment the server already reads (PORT, HOST, AGENT2MIND_STATE).
  const { parseServiceArgs } = await import('../src/install-service.mjs');
  let opts;
  try { opts = parseServiceArgs(rest); } catch (e) { console.error(e.message); process.exit(2); }
  if (opts.a2a) {
    console.error('--a2a is only supported by install-service and uninstall-service');
    process.exit(2);
  }
  if (rest.includes('--port')) process.env.PORT = String(opts.port);
  if (rest.includes('--host')) process.env.HOST = opts.host;
  if (opts.state) process.env.AGENT2MIND_STATE = opts.state;
  await import('../src/server.mjs');
} else if (cmd === 'install-service' || cmd === 'uninstall-service') {
  const { runServiceCli } = await import('../src/install-service.mjs');
  process.exit(runServiceCli(cmd, rest, { entry }));
} else {
  await import('../src/cli.mjs');
}

#!/usr/bin/env node
import fs from 'node:fs';
import http from 'node:http';
import { addCaller, createAuditLog, createAuthenticator, listCallers, removeCaller } from '../src/a2a-auth.mjs';
import { A2A_PORT, LOOPBACK_HOSTS } from '../src/install-service.mjs';
import { STATE_DIR } from '../src/paths.mjs';

function callers([action, id, flag, projects, ...extra]) {
  const options = { stateDir: STATE_DIR };
  if (action === 'list' && id === undefined) {
    console.log(JSON.stringify(listCallers(options), null, 2));
  } else if (action === 'add' && id && flag === '--projects' && projects && extra.length === 0) {
    const token = addCaller(id, projects === '*' ? '*' : projects.split(','), options);
    console.log(token);
    console.log('The plaintext token is not stored and cannot be shown again.');
  } else if (action === 'remove' && id && flag === undefined) {
    if (!removeCaller(id, options)) {
      console.error(`No caller with id ${id}`);
      process.exitCode = 1;
    }
  } else {
    throw new Error('Usage: callers add <id> --projects <a,b|*> | callers remove <id> | callers list');
  }
}

async function serve() {
  if (process.env.A2M_A2A_GATEWAY !== 'on') {
    console.log('a2a gateway off (A2M_A2A_GATEWAY != on)');
    return;
  }
  const host = process.env.A2M_A2A_HOST ?? '127.0.0.1';
  const port = Number(process.env.A2M_A2A_PORT ?? A2A_PORT);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('A2M_A2A_PORT must be 1-65535');
  if (!LOOPBACK_HOSTS.has(host) && !listCallers({ stateDir: STATE_DIR }).some((caller) => !caller.disabled)) {
    throw new Error('a2a gateway requires an enabled caller to bind a non-loopback host');
  }
  const baseUrl = `http://${host.includes(':') ? `[${host}]` : host}:${port}`;
  const { version } = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const { createGateway } = await import('../src/a2a-gateway.mjs');
  const gateway = createGateway({
    stateDir: STATE_DIR, authenticate: createAuthenticator({ stateDir: STATE_DIR }), audit: createAuditLog({}),
    baseUrl, version, requireVersion: process.env.A2M_A2A_REQUIRE_VERSION === 'on'
  });
  const server = http.createServer(gateway.handle);
  server.on('error', (error) => {
    console.error(`a2a gateway: ${error.message}`);
    process.exitCode = 1;
  });
  const stop = () => {
    server.close(() => process.exit(0));
    server.closeAllConnections();
  };
  process.once('SIGTERM', stop);
  process.once('SIGINT', stop);
  server.listen(port, host, () => console.log(`a2a gateway listening on ${baseUrl}`));
}

const [command = 'serve', ...args] = process.argv.slice(2);
try {
  if (command === 'serve' && args.length === 0) await serve();
  else if (command === 'callers') callers(args);
  else throw new Error('Usage: node bin/a2a-gateway.mjs [serve | callers ...]');
} catch (error) {
  console.error(error.message);
  process.exitCode = 2;
}

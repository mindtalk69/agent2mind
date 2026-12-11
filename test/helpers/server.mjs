import { spawn } from 'node:child_process';

const ROOT = new URL('../..', import.meta.url);
const PORT_LINE = /^agent2mind\s+http:\/\/[^\s:]+:(\d+)/m;

// Start a dashboard on an OS-assigned port. Waiting for the server's own
// startup line (rather than probing a pre-picked port) makes the port race-free.
export async function startServer({ env = {}, args = [], cwd = ROOT, timeoutMs = 20000 } = {}) {
  const child = spawn(process.execPath, [...args, 'src/server.mjs'], {
    cwd,
    env: { ...process.env, HOST: '127.0.0.1', ...env, PORT: '0' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  let stdout = '';
  const collect = (text, isStdout) => {
    output += text;
    if (isStdout) stdout += text;
  };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (chunk) => collect(chunk, true));
  child.stderr.on('data', (chunk) => collect(chunk, false));
  const exited = () => child.exitCode !== null || child.signalCode !== null;
  let settle;
  const ready = new Promise((resolve, reject) => { settle = { resolve, reject }; });
  let settled = false;
  const cleanup = () => {
    clearTimeout(timer);
    child.removeListener('exit', onExit);
    child.removeListener('error', onError);
    child.stdout.removeListener('data', onStdout);
  };
  const onExit = () => fail('server exited before it reported a port');
  const onError = (error) => fail('server could not start: ' + error.message);
  const succeed = (port) => {
    if (settled) return;
    settled = true;
    cleanup();
    settle.resolve(port);
  };
  const fail = (reason) => {
    if (settled) return;
    settled = true;
    cleanup();
    settle.reject(new Error(reason + '\n' + output));
  };
  const onStdout = (chunk) => {
    const match = PORT_LINE.exec(stdout);
    if (match) succeed(Number(match[1]));
  };
  child.stdout.on('data', onStdout);
  child.on('exit', onExit);
  child.on('error', onError);
  const timer = setTimeout(() => {
    child.kill();
    fail('server did not report a port within ' + timeoutMs + 'ms');
  }, timeoutMs);

  const port = await ready;
  return {
    base: `http://127.0.0.1:${port}`,
    port,
    child,
    output: () => output,
    stop: async () => {
      if (exited()) return;
      await new Promise((resolve) => {
        child.once('exit', resolve);
        child.once('error', resolve);
        child.kill();
      });
    },
  };
}

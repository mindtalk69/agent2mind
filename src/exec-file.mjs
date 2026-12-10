import { spawn } from 'node:child_process';

export const GRACE_MS = 1000;

export function execFileAsync(file, args = [], options = {}) {
  return new Promise((resolve, reject) => {
    const { cwd, env, encoding = 'utf8', timeout = 0, killSignal = 'SIGTERM', maxBuffer = 1024 * 1024 } = options;
    if (typeof maxBuffer !== 'number' || !(maxBuffer >= 0)) {
      throw Object.assign(new RangeError('maxBuffer must be a nonnegative number'), { code: 'ERR_OUT_OF_RANGE' });
    }
    if (timeout != null && (!Number.isInteger(timeout) || timeout < 0)) {
      throw Object.assign(new RangeError('timeout must be a nonnegative integer'), { code: 'ERR_OUT_OF_RANGE' });
    }

    const child = spawn(file, args, { cwd, env, killSignal });
    let failure;
    let exitStatus;
    let timedOut = false;
    let graceTimer;
    let settled = false;
    const kill = () => {
      try { child.kill(killSignal); }
      catch (error) { failure ??= error; }
    };

    function collect(stream, name) {
      const chunks = [];
      let bytes = 0;
      stream.on('data', (chunk) => {
        const captured = chunk.subarray(0, maxBuffer - bytes);
        if (captured.length) {
          chunks.push(captured);
          bytes += captured.length;
        }
        if (captured.length < chunk.length && !failure) {
          failure = Object.assign(new RangeError(`${name} maxBuffer length exceeded`), {
            code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER'
          });
          kill();
        }
      });
      return () => {
        const buffer = Buffer.concat(chunks, bytes);
        return Buffer.isEncoding(encoding) ? buffer.toString(encoding) : buffer;
      };
    }

    const readStdout = collect(child.stdout, 'stdout');
    const readStderr = collect(child.stderr, 'stderr');
    child.on('error', (error) => { failure ??= error; });
    child.once('exit', (code, signal) => { exitStatus = { code, signal }; });

    const timer = timeout > 0 ? setTimeout(() => {
      timedOut = true;
      kill();
      // A late timeout can run before buffered output is read. Give the pipes time to drain,
      // even if a descendant keeps them open after the child has exited.
      graceTimer = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
        const { code, signal } = exitStatus ?? { code: null, signal: killSignal };
        settle(code, signal);
      }, GRACE_MS);
    }, timeout) : undefined;

    function settle(code, signal) {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearTimeout(graceTimer);
      const stdout = readStdout();
      const stderr = readStderr();
      if (!failure && code === 0 && signal === null) {
        resolve({ stdout, stderr });
        return;
      }

      const cmd = [file, ...args].join(' ');
      const error = failure ?? new Error(`Command failed: ${cmd}\n${stderr}`);
      reject(Object.assign(error, { code: error.code ?? code, killed: timedOut || child.killed, signal, cmd, stdout, stderr }));
    }

    child.once('close', settle);
  });
}

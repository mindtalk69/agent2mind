import { spawn } from 'node:child_process';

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
    const kill = () => {
      try { child.kill(killSignal); }
      catch (error) { failure ??= error; }
    };
    // A late timer may run before the pipes are read, even after the child has exited.
    // Keep draining both pipes and let close report the actual exit status.
    const timer = timeout > 0 ? setTimeout(kill, timeout) : undefined;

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
    child.once('close', (code, signal) => {
      clearTimeout(timer);
      const stdout = readStdout();
      const stderr = readStderr();
      if (!failure && code === 0 && signal === null) {
        resolve({ stdout, stderr });
        return;
      }

      const cmd = [file, ...args].join(' ');
      const error = failure ?? new Error(`Command failed: ${cmd}\n${stderr}`);
      reject(Object.assign(error, { code: error.code ?? code, killed: child.killed, signal, cmd, stdout, stderr }));
    });
  });
}

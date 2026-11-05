import fs from 'node:fs';
import path from 'node:path';
import * as P from './paths.mjs';

const BIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._@+-]{0,63}$/;
const isExecutable = (file) => {
  try {
    const st = fs.statSync(file);
    if (!st.isFile()) return false;
    fs.accessSync(file, fs.constants.X_OK);
    return true;
  } catch { return false; }
};
const canWriteDir = (dir) => {
  // Preview must not create directories. If the leaf exists it must be writable;
  // if absent, the nearest existing ancestor must be writable and apply creates it.
  let st = null;
  try { st = fs.statSync(dir); } catch {}
  if (st) {
    if (!st.isDirectory()) return false;
    try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch { return false; }
  }
  let d = path.dirname(dir);
  for (;;) {
    try { fs.accessSync(d, fs.constants.W_OK); return true; } catch {}
    const parent = path.dirname(d);
    if (parent === d) return false;
    d = parent;
  }
};

function searchDirs(home, root, extra = []) {
  const dirs = [
    ...extra,
    ...(process.env.PATH || '').split(':').filter(Boolean),
    path.join(home, '.local', 'bin'),
    path.join(root, '.agents', 'bin'),
    path.join(home, '.minimax-code', 'bin'),
    path.join(home, '.minimax', 'bin'),
    path.join(home, '.mcode', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.cargo', 'bin'),
    '/usr/local/bin', '/usr/bin', '/bin',
    '/home/orca/.local/bin', '/home/mlk/.local/bin'
  ];
  const nvm = path.join(home, '.nvm', 'versions', 'node');
  try { for (const v of fs.readdirSync(nvm)) dirs.push(path.join(nvm, v, 'bin')); } catch {}
  return [...new Set(dirs)];
}

// Plan only; never writes. A missing binary is reported, not guessed. A target
// that already exists is a conflict, not something we overwrite.
export function planOrcaSync(scan, strategy, { home = P.HOME, root = P.ROOT, extraDirs = [] } = {}) {
  const hasStrategy = !!(strategy && Array.isArray(strategy.agents));
  const enabled = new Set(
    (hasStrategy ? strategy.agents : [])
      .filter((a) => a && a.enabled).map((a) => a.id)
  );
  const dirs = searchDirs(home, root, extraDirs);
  const targets = [path.join(home, '.local', 'bin'), path.join(root, '.agents', 'bin')];
  const targetDir = targets.find(canWriteDir) || null;
  const out = [];
  for (const a of (scan && scan.agents) || []) {
    if (!a || !a.id || !BIN_NAME.test(String(a.bin || ''))) continue;
    if (hasStrategy && !enabled.has(a.id)) continue;
    if (a.ready) continue;
    const source = dirs.map((d) => path.join(d, a.bin)).find(isExecutable) || null;
    if (!source) {
      out.push({ agent: a.id, bin: a.bin, action: 'missing', reason: 'not found in known bin dirs' });
      continue;
    }
    if (!targetDir) {
      out.push({ agent: a.id, bin: a.bin, action: 'error', source, reason: 'no writable target bin dir' });
      continue;
    }
    const target = path.join(targetDir, a.bin);
    let existing = null;
    try { existing = fs.readlinkSync(target); } catch {}
    if (existing) {
      const resolved = path.resolve(path.dirname(target), existing);
      if (path.resolve(resolved) === path.resolve(source)) {
        out.push({ agent: a.id, bin: a.bin, action: 'skip', source, target, reason: 'already linked' });
      } else {
        out.push({ agent: a.id, bin: a.bin, action: 'error', source, target, reason: `target already links to ${existing}` });
      }
      continue;
    }
    if (fs.existsSync(target)) {
      out.push({ agent: a.id, bin: a.bin, action: 'error', source, target, reason: 'target exists and is not a symlink' });
      continue;
    }
    out.push({ agent: a.id, bin: a.bin, action: 'symlink', source, target });
  }
  return { targetDir, actions: out };
}

export function applyOrcaSync(plan) {
  const actions = (plan && plan.actions) || [];
  const done = [];
  for (const a of actions) {
    if (a.action !== 'symlink') continue;
    try {
      fs.mkdirSync(path.dirname(a.target), { recursive: true });
      fs.symlinkSync(a.source, a.target);
      done.push({ ...a, applied: true });
    } catch (e) {
      done.push({ ...a, applied: false, error: String((e && e.message) || e) });
    }
  }
  return done;
}

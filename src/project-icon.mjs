import fs from 'node:fs';
import path from 'node:path';

// A project's own app icon (favicon, app icon, logo), found by a bounded walk
// of its tree. Projects keep icons in many places (web/, static/img/,
// apps/<x>/src/app/), so a fixed path list misses most of them.

const SKIP = new Set(['node_modules', '.git', 'build', 'dist', 'out', 'coverage', '.next', '.nuxt',
  '.dart_tool', '.venv', 'venv', '__pycache__', 'vendor', 'Pods', '.gradle', 'target', '.cache', 'tmp']);
const MAX_DEPTH = 5;
const MAX_ENTRIES = 4000;
export const MAX_ICON_BYTES = 512 * 1024;
export const ICON_TYPES = {
  '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp'
};

// Lower rank wins; depth breaks ties (shallower first).
const RANKS = [
  /^favicon\.svg$/i,
  /^icon\.svg$/i,
  /^logo\.svg$/i,
  /^icon\.png$/i,
  /^apple-touch-icon.*\.png$/i,
  /^icon-(192|512).*\.png$/i,
  /^favicon\.png$/i,
  /^logo\.png$/i,
  /^(app_icon.*|ic_launcher)\.png$/i,
  /^favicon\.ico$/i
];
const rankOf = (name) => RANKS.findIndex((re) => re.test(name));

/** Relative path (forward slashes) of the best icon under `dir`, or null. */
export function findProjectIcon(dir) {
  let best = null;
  let seen = 0;
  const walk = (abs, rel, depth) => {
    let entries;
    try { entries = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (++seen > MAX_ENTRIES) return;
      if (e.isSymbolicLink()) continue;
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        if (depth < MAX_DEPTH && !SKIP.has(e.name) && !e.name.startsWith('.')) walk(path.join(abs, e.name), childRel, depth + 1);
        continue;
      }
      if (!e.isFile()) continue;
      const rank = rankOf(e.name);
      if (rank < 0) continue;
      if (!best || rank < best.rank || (rank === best.rank && depth < best.depth)) {
        try {
          const size = fs.statSync(path.join(abs, e.name)).size;
          if (size > 0 && size <= MAX_ICON_BYTES) best = { rel: childRel, rank, depth };
        } catch { /* vanished */ }
      }
    }
  };
  walk(dir, '', 0);
  return best ? best.rel : null;
}

// The scan runs on every state refresh; icons rarely change.
const cache = new Map();
const TTL_MS = 10 * 60e3;
export function projectIcon(dir, now = Date.now()) {
  const hit = cache.get(dir);
  if (hit && now - hit.at < TTL_MS) return hit.rel;
  const rel = findProjectIcon(dir);
  cache.set(dir, { rel, at: now });
  return rel;
}

/**
 * Read the icon at `rel` inside project `dir`. Refuses anything that resolves
 * outside the project (symlinks, ..), is not an image type, or is too large.
 * Returns { body, type } or null.
 */
export function readProjectIcon(dir, rel) {
  if (!dir || !rel) return null;
  const type = ICON_TYPES[path.extname(rel).toLowerCase()];
  if (!type) return null;
  try {
    const root = fs.realpathSync(dir);
    const file = fs.realpathSync(path.resolve(root, rel));
    if (!file.startsWith(root + path.sep)) return null;
    const st = fs.statSync(file);
    if (!st.isFile() || st.size > MAX_ICON_BYTES) return null;
    return { body: fs.readFileSync(file), type };
  } catch { return null; }
}

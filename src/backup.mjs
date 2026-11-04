import fs from 'node:fs';

// A generated timestamp is not a change; the same stamp is reused for every
// file touched by one operation. Backups can contain whatever the target did
// (including secrets), so they are always owner-only.
export const stamp = () => new Date().toISOString().replace(/[:.]/g, '-');

export function backupFile(file, stampValue = stamp()) {
  let stat;
  try { stat = fs.statSync(file); } catch { return null; }
  if (!stat.isFile()) return null;
  const out = `${file}.agent2mind.bak.${stampValue}`;
  fs.copyFileSync(file, out);
  fs.chmodSync(out, 0o600);
  return out;
}

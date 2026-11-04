import fs from 'node:fs';
import path from 'node:path';

const exists = (dir, file) => {
  try { return !!fs.statSync(path.join(dir, file)); } catch { return false; }
};

// One detector for the scanner and the project-doc generator. Precedence is
// deliberate: a repo can carry a package.json for tooling while its real
// application is Go or Python; the language manifest wins over the JS tooling.
export function detectStack(dir) {
  if (exists(dir, 'pubspec.yaml')) return 'flutter';
  if (exists(dir, 'go.mod')) return 'go';
  if (exists(dir, 'alembic.ini') || exists(dir, 'pyproject.toml') || exists(dir, 'requirements.txt') || exists(dir, 'manage.py')) return 'python';
  if (exists(dir, 'package.json')) return 'node';
  return 'other';
}

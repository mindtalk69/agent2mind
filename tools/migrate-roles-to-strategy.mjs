// One-shot migration: snapshot a roles document into the `balanced`
// strategy rev-1, verbatim (identical semantics). Registry/live drift is
// recorded as warnings in the revision provenance, not a refusal: the
// snapshot preserves what runs today, and the strict gate applies to every
// later revision. No project is bound, so behavior is unchanged until an
// assignment is made.
//
// Usage: node tools/migrate-roles-to-strategy.mjs [name] [sourceFile] [migratedFrom]
//   name         strategy name (default: balanced)
//   sourceFile   roles JSON to snapshot; defaults to the live global
//                data/roles.json via loadRoles(). B2: pass the exact committed
//                file (e.g. `git show HEAD:data/roles.json > /tmp/roles.json`)
//                so the artifact is built from the committed config, never
//                from uncommitted working-tree edits.
//   migratedFrom provenance label (default: sourceFile or data/roles.json).
// Never reads or writes the working-tree data/roles.json when a source file
// is given.
import fs from 'node:fs';
import { loadProviders } from '../src/provider-registry.mjs';
import { loadRoles } from '../src/role-config.mjs';
import { snapshotRolesAsRevision } from '../src/strategy-store.mjs';

const name = process.argv[2] || 'balanced';
const sourceFile = process.argv[3] || null;
const migratedFrom = process.argv[4] || sourceFile || 'data/roles.json';

let rolesDoc;
if (sourceFile) {
  rolesDoc = JSON.parse(fs.readFileSync(sourceFile, 'utf8'));
} else {
  rolesDoc = loadRoles();
}

const providers = loadProviders().providers;
const result = snapshotRolesAsRevision(name, rolesDoc,
  { description: 'Migrated from data/roles.json (global config).', providers, agents: [], scannedAgents: false, migratedFrom });
if (!result.ok) {
  console.error(`migration refused: ${(result.errors || []).join('; ')}`);
  process.exit(1);
}
console.log(`migrated ${name} rev-${result.revision} -> ${result.file}`);
for (const w of result.warnings || []) console.log(`warning: ${w}`);
console.log('note: native-provider and agent-readiness warnings need a live scan (Settings → Test all); registry warnings record roles/registry drift to reconcile.');

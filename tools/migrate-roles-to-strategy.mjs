// One-shot migration: snapshot the current global data/roles.json into the
// `balanced` strategy rev-1, verbatim (identical semantics). Registry/live
// drift is recorded as warnings in the revision provenance, not a refusal:
// the snapshot preserves what runs today, and the strict gate applies to
// every later revision. No project is bound, so behavior is unchanged until
// an assignment is made.
import { loadProviders } from '../src/provider-registry.mjs';
import { snapshotGlobalAsRevision } from '../src/strategy-store.mjs';

const name = process.argv[2] || 'balanced';
const providers = loadProviders().providers;
const result = snapshotGlobalAsRevision(name,
  { description: 'Migrated from data/roles.json (global config).', providers, agents: [], scannedAgents: false });
if (!result.ok) {
  console.error(`migration refused: ${(result.errors || []).join('; ')}`);
  process.exit(1);
}
console.log(`migrated ${name} rev-${result.revision} -> ${result.file}`);
for (const w of result.warnings || []) console.log(`warning: ${w}`);
console.log('note: native-provider and agent-readiness warnings need a live scan (Settings → Test all); registry warnings record roles/registry drift to reconcile.');

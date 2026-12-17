import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { ADAPTERS } from './provider-adapters.mjs';
import { defaultTarget, loadProviders, resolveBinding, resolveBindingRecords, realPathOf } from './provider-registry.mjs';
import { providerKeyFile, readProviderKey, testProviderCredential } from './provider-vault.mjs';
import { providerEnvKey } from './provider-kinds.mjs';
import { backupFile } from './backup.mjs';

const digest = (raw) => createHash('sha256').update(raw).digest('hex');
// A provider change may only write inside the home of the target it was rendered for
// (security review S-B1). plan() tags each provider change with `homeBound`; apply() enforces it,
// also when buildPlan merged the change into a strategy plan. Untagged changes (env.sh, project
// docs) are not provider writes and keep their own rules.
const insideDir = (dir, file) => {
  if (!dir || !path.isAbsolute(String(dir))) return false;
  const rel = path.relative(realPathOf(dir), realPathOf(file));
  return rel !== '' && !rel.startsWith('..') && !path.isAbsolute(rel);
};
const owned = (target) => target.account === os.userInfo().username && target.appliesItself !== false;
const read = (file) => {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
};

// Keep the env.sh write payload private. The plan carries the display text,
// and the original digest still guards against edits made after planning.
const envWrites = new WeakMap();
const maskSharedAzureKey = (text) => text.replace(/^([ \t]*export[ \t]+AZURE_OPENAI_API_KEY)=.*$/gm, '$1=<redacted>');

export function planEnvChange(file, before, after, retiredLines) {
  const dropped = [...new Set(retiredLines.values())];
  const beforePreview = before.split('\n').map((line) => {
    const name = retiredLines.get(line);
    return name ? `export ${name}` : line;
  }).join('\n');
  const change = {
    target: 'env', kind: 'env.sh', file,
    before: maskSharedAzureKey(beforePreview), after: maskSharedAzureKey(after),
    ...(dropped.length ? { dropped } : {})
  };
  if (change.before !== before || change.after !== after) {
    change.redacted = true;
    envWrites.set(change, { hash: digest(before), after });
  }
  return change;
}

// Planning reads records and target files only. Credentials never enter a plan.
export function plan({ targets = [defaultTarget()], agents = [], file, bindings = [] } = {}) {
  const result = { targets: [], pending: [], findings: [] };
  for (const target of targets) {
    const entry = { target, changes: [], skipped: [] };
    result.targets.push(entry);
    if (!owned(target)) result.pending.push({ target, reason: 'target must apply its own plan' });
    const registryFile = file || target.providersPath;
    const registry = loadProviders({ file: registryFile });
    const strategy = { targets, agents: agents.filter((a) => typeof a === 'object'), bindings };
    for (const agent of agents) {
      const id = typeof agent === 'string' ? agent : agent.id;
      if (agent.enabled === false) continue;
      try {
        const binding = resolveBinding(strategy, id, { target: target.id, file: registryFile });
        const resolved = resolveBindingRecords(binding, target, registry);
        const adapter = ADAPTERS[id];
        if (!adapter) { entry.skipped.push({ agent: id, reason: 'no provider adapter' }); continue; }
        // Codex keeps a profile for each fallback; other agents have one active config.
        const ids = [...new Set([binding.mode === 'provider' ? binding.providerId : null, ...(id === 'codex' ? binding.fallback : [])])];
        for (const pid of ids) {
          const provider = pid === binding.providerId ? resolved.provider : registry.providers.find((p) => p.id === pid);
          if (pid && !provider) throw new Error(`unknown provider: ${pid}`);
          const model = pid === binding.providerId ? resolved.model || agent.model : agent.providerModels?.[pid] || agent.model;
          // Render from the canonical home once, so a symlinked home flipped after validation cannot
          // redirect the write (T17a round-2 review S2); homeBound is that same canonical path.
          const home = realPathOf(target.home);
          const changes = adapter.render({ provider, model, target: { ...target, home } });
          if (changes.reason) entry.skipped.push({ agent: id, reason: changes.reason });
          for (const change of changes) {
            if (change.before !== change.after) entry.changes.push({ ...change, agent: id, homeBound: home });
          }
        }
      } catch (error) {
        result.findings.push({ target: target.id, agent: id, error: error.message });
      }
    }
  }
  return result;
}

export function apply(preview, { yes = false, force = false } = {}) {
  const result = { written: [], backups: [], pending: [...(preview.pending || [])], refused: [], errors: [] };
  if (!yes) return result;
  for (const entry of preview.targets || []) {
    if (!owned(entry.target)) {
      if (!result.pending.some((p) => p.target.id === entry.target.id)) result.pending.push({ target: entry.target, reason: 'target must apply its own plan' });
      continue;
    }
    for (const change of entry.changes) {
      const envWrite = envWrites.get(change);
      if (change.redacted && !envWrite) {
        result.refused.push({ file: change.file, reason: 'preview only' });
        continue;
      }
      if (change.homeBound && !insideDir(change.homeBound, change.file)) {
        result.refused.push({ file: change.file, reason: 'outside the target home' });
        continue;
      }
      try {
        const current = read(change.file);
        const { before, after, hash } = envWrite || change;
        if (!force && digest(current) !== (hash || digest(before ?? ''))) {
          result.refused.push({ file: change.file, reason: 'unmanaged drift' });
          continue;
        }
        fs.mkdirSync(path.dirname(change.file), { recursive: true });
        const backup = backupFile(change.file, `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`);
        if (backup) result.backups.push(backup);
        fs.writeFileSync(change.file, after, { mode: 0o600 });
        result.written.push({ file: change.file, bytes: Buffer.byteLength(after), backup,
          ...(change.dropped ? { dropped: change.dropped } : {}) });
      } catch (error) { result.errors.push({ file: change.file, error: error.message }); }
    }
  }
  return result;
}

// Optional options permit deterministic probes without changing process globals.
export async function verify(agent, target = defaultTarget(), options = {}) {
  if (!owned(target)) return { ok: false, skipped: 'target must verify its own credentials and endpoint' };
  try {
    const id = typeof agent === 'string' ? agent : agent.id;
    const file = options.file || target.providersPath;
    const binding = resolveBinding({ targets: [target], agents: typeof agent === 'object' ? [agent] : [] }, id, { target: target.id, file });
    const { provider } = resolveBindingRecords(binding, target, loadProviders({ file }));
    if (!provider) return { ok: false, skipped: 'native authentication is app-managed' };
    if (provider.auth?.mode === 'azure-cli') return { ok: false, skipped: 'Azure CLI / Entra authentication is app-managed' };
    const keyOptions = { stateDir: target.statePath, envKey: providerEnvKey(provider), env: options.env || process.env };
    const key = readProviderKey(provider.id, keyOptions);
    if (!key) return { ok: false, error: 'missing credential', file: providerKeyFile(provider.id, keyOptions) };
    return await testProviderCredential(provider, key, options);
  } catch (error) { return { ok: false, error: error.message }; }
}

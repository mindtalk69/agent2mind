import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash, randomUUID } from 'node:crypto';
import { ADAPTERS } from './provider-adapters.mjs';
import { defaultTarget, loadProviders, resolveBinding, resolveBindingRecords } from './provider-registry.mjs';
import { providerKeyFile, readProviderKey, testProviderCredential } from './provider-vault.mjs';
import { providerEnvKey } from './provider-kinds.mjs';
import { backupFile } from './backup.mjs';

const digest = (raw) => createHash('sha256').update(raw).digest('hex');
const owned = (target) => target.account === os.userInfo().username && target.appliesItself !== false;
const read = (file) => {
  try { return fs.readFileSync(file, 'utf8'); }
  catch (error) { if (error.code === 'ENOENT') return ''; throw error; }
};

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
          const changes = adapter.render({ provider, model, target });
          if (changes.reason) entry.skipped.push({ agent: id, reason: changes.reason });
          for (const change of changes) {
            if (change.before !== change.after) entry.changes.push({ ...change, agent: id });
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
      try {
        const current = read(change.file);
        if (!force && digest(current) !== (change.hash || digest(change.before ?? ''))) {
          result.refused.push({ file: change.file, reason: 'unmanaged drift' });
          continue;
        }
        fs.mkdirSync(path.dirname(change.file), { recursive: true });
        const backup = backupFile(change.file, `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomUUID()}`);
        if (backup) result.backups.push(backup);
        fs.writeFileSync(change.file, change.after, { mode: 0o600 });
        result.written.push({ file: change.file, bytes: Buffer.byteLength(change.after), backup });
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

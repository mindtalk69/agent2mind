import { registerAgentDispatch } from './runtimes/agent-dispatch.mjs';
import { createA2AAdapter, loadA2AConfig } from './runtimes/a2a.mjs';
import { readProviderKey } from './provider-vault.mjs';

const adapters = new Map();

// An adapter dispatches a task, reads its status, and requests cancellation.
// Status and cancellation are async. Dispatch may also return synchronously.
export function registerAdapter(adapter) {
  if (typeof adapter?.id !== 'string' || !adapter.id) throw new Error('runtime adapter requires an id');
  for (const method of ['dispatch', 'status', 'cancel']) {
    if (typeof adapter[method] !== 'function') throw new Error(`runtime adapter ${adapter.id} requires ${method}()`);
  }
  if (adapters.has(adapter.id)) throw new Error(`duplicate_runtime:${adapter.id}`);
  adapters.set(adapter.id, adapter);
}

export function getAdapter(lane = {}) {
  const id = lane.runtime || 'agent-dispatch';
  const adapter = adapters.get(id);
  if (!adapter) throw new Error(`unknown_runtime:${id}`);
  return adapter;
}

export function listAdapters() {
  return [...adapters.keys()];
}

registerAgentDispatch(registerAdapter);
const a2aConfig = loadA2AConfig({
  onInvalid: (_code, message) => console.error(`a2a runtime disabled: data/runtimes.json is invalid (${message})`)
});
if (a2aConfig !== null) {
  registerAdapter(createA2AAdapter({ endpoints: a2aConfig.endpoints, resolveToken: readProviderKey }));
}

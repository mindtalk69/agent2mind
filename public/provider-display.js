/*
 * Provider display names.
 *
 * Pure derivations only: turns a provider record into the label shown in
 * the dashboard. Never fetches, never mutates, never renames anything.
 *
 * With more than one Azure Foundry provider the stored id ("azure-openai-1")
 * cannot tell the operator which resource a lane uses, so Azure-kind
 * providers show their resource name (the first host label of the endpoint,
 * e.g. `malky-misqeot6-eastus2`) after the label. A custom-domain endpoint
 * carries no resource name, so it shows only the label.
 *
 * Browser code attaches to `window.PROVIDER_DISPLAY`; `node:test` imports it directly.
 */
(function (root) {
  'use strict';

  // First host label, lowercased. '' for empty, invalid or non-Azure hosts.
  function azureResourceName(endpoint) {
    if (typeof endpoint !== 'string' || !endpoint.trim()) return '';
    let host = '';
    try {
      host = new URL(endpoint.trim()).hostname || '';
    } catch {
      return '';
    }
    host = host.replace(/\.+$/, '').toLowerCase();
    if (!host || !host.endsWith('.azure.com')) return '';
    const first = host.split('.')[0] || '';
    return first && first !== 'azure' ? first : '';
  }

  function isAzureKind(provider) {
    if (!provider || typeof provider !== 'object') return false;
    return /azure/i.test(String(provider.kind || ''));
  }

  function resolveProvider(provider, providers) {
    if (provider && typeof provider === 'object') return provider;
    if (typeof provider === 'string' && Array.isArray(providers)) {
      const found = providers.find((p) => p && p.id === provider);
      if (found) return found;
      return { id: provider, label: provider };
    }
    return null;
  }

  // "label · resource" for Azure-kind providers with a resource name that
  // differs from the label; the plain label otherwise.
  function providerDisplayName(provider, providers) {
    const record = resolveProvider(provider, providers);
    if (!record) return String(provider == null ? '' : provider);
    const label = String(record.label || record.name || record.id || '');
    if (!isAzureKind(record)) return label;
    const resource = azureResourceName(record.endpoint);
    if (resource && resource !== label) return `${label} · ${resource}`;
    return label;
  }

  const api = {
    azureResourceName,
    providerDisplayName
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.PROVIDER_DISPLAY = api;
})(typeof window !== 'undefined' ? window : globalThis);

// Azure Foundry accepts different auth styles depending on the endpoint and
// API generation. Try the API-key header first (Goose's project/resource path),
// then standard Bearer (the OpenAI SDK / v1 path). Never retry on a 404: that is
// a wrong endpoint, not an auth failure.
export function authHeaderVariants(kind, key) {
  const value = String(key || '');
  if (kind === 'anthropic') return [{ 'x-api-key': value, 'anthropic-version': '2023-06-01' }];
  if (kind === 'openai' || kind === 'openrouter' || kind === 'custom-openai') {
    return [{ authorization: 'Bearer ' + value }];
  }
  if (kind === 'azure-openai' || kind === 'azure-foundry') {
    return [{ 'api-key': value }, { authorization: 'Bearer ' + value }];
  }
  return [{ authorization: 'Bearer ' + value }];
}

export async function fetchWithAuth(url, kind, key, { fetchImpl = fetch, timeoutMs = 15000, method = 'GET', body = undefined } = {}) {
  let last = null;
  for (const auth of authHeaderVariants(kind, key)) {
    // A JSON body without content-type is rejected (400/415) before the key
    // is even checked, which made a valid key look invalid.
    const headers = body === undefined ? auth : { 'content-type': 'application/json', ...auth };
    last = await fetchImpl(url, { method, headers, body, signal: AbortSignal.timeout(timeoutMs) });
    if (last.ok || (last.status !== 401 && last.status !== 403)) return last;
  }
  return last;
}

// Shared zero-build catalog primitives. Callers supply product-specific content.
(() => {
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icons = new Set(['openai', 'anthropic', 'azure', 'openrouter', 'opencode-go', 'sumopod', 'custom-openai', 'qwen', 'kimi', 'deepseek', 'gemini', 'zai', 'codebuddy', 'workbuddy', 'copilot']);
  function icon(kind, label) {
    if (kind === 'azure-openai' || kind === 'azure-foundry') kind = 'azure';
    const tile = `<span class="catalog-letter" aria-hidden="true">${escape(String(label || '?').slice(0, 1).toUpperCase())}</span>`;
    return `<span class="catalog-icon">${tile}${icons.has(kind) ? `<img src="/icons/providers/${kind}.svg" alt="" data-catalog-icon>` : ''}</span>`;
  }
  function card({ id, label, kind, body = '' }) {
    return `<article class="catalog-card">${icon(kind, label)}<h3>${escape(label)}</h3>${body}<button class="btn ghost" data-catalog-detail="${escape(id)}">Details</button></article>`;
  }
  function grid(cards) { return `<div class="catalog-grid">${cards.join('')}</div>`; }
  function detail(label, body) { return `<button class="btn ghost" data-catalog-close>Close details</button><h3>${escape(label)}</h3>${body}`; }
  document.addEventListener('error', (event) => {
    if (event.target.matches?.('[data-catalog-icon]')) event.target.remove();
  }, true);
  window.CATALOG = { escape, icon, card, grid, detail };
})();

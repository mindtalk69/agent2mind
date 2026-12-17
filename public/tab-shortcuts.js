(function (root) {
  'use strict';

  function shortcutIndex(event, ctx) {
    if (!ctx || ctx.shell !== true || !event || event.defaultPrevented || event.isComposing) return -1;
    if (event.shiftKey || event.altKey) return -1;
    let digit = -1;
    if (typeof event.code === 'string' && event.code !== '') {
      const row = /^Digit([1-9])$/.exec(event.code);
      if (!row) return -1;
      digit = Number(row[1]);
    } else {
      if (typeof event.key !== 'string' || !/^[1-9]$/.test(event.key)) return -1;
      digit = Number(event.key);
    }
    const hasModifier = ctx.platform === 'macos'
      ? event.metaKey && !event.ctrlKey
      : event.ctrlKey && !event.metaKey;
    return hasModifier && digit <= ctx.count ? digit - 1 : -1;
  }

  function shortcutLabel(platform, n) {
    return (platform === 'macos' ? '⌘' : 'Ctrl+') + n;
  }

  const api = { shortcutIndex, shortcutLabel };
  if (root) root.A2M_TABKEYS = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

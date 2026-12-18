(function (root) {
  'use strict';

  // One consistent outline set for the command palette entries. Every icon is
  // a single <svg> on the 24px grid with a 2px safe margin: no text, no
  // colour, round caps and joins, at most four shape elements each.
  var ATTRS = 'viewBox="0 0 24 24" fill="none" stroke="currentColor"' +
    ' stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"';

  var DOT = '<circle cx="12" cy="12" r="3.2"/>';

  var ICONS = {
    dashboard: '<rect x="3.5" y="3.5" width="7.5" height="7.5" rx="1.8"/>' +
      '<rect x="13" y="3.5" width="7.5" height="7.5" rx="1.8"/>' +
      '<rect x="3.5" y="13" width="7.5" height="7.5" rx="1.8"/>' +
      '<rect x="13" y="13" width="7.5" height="7.5" rx="1.8"/>',
    'needs-op': '<path d="M6 9.5a6 6 0 1 1 12 0c0 4.5 1.8 5.8 1.8 5.8H4.2S6 14 6 9.5"/>' +
      '<path d="M10 19.5a2 2 0 0 0 4 0"/>',
    'fleet-map': '<circle cx="12" cy="12" r="8.5"/>' +
      '<path d="M3.5 12h17"/>' +
      '<path d="M12 3.5c2.7 2.3 4.2 5.2 4.2 8.5s-1.5 6.2-4.2 8.5c-2.7-2.3-4.2-5.2-4.2-8.5S9.3 5.8 12 3.5Z"/>',
    'live-activity': '<path d="M2.5 12h4l2.5-6.5 4 13L15.5 12h6"/>',
    agents: '<circle cx="9" cy="8" r="3.2"/>' +
      '<path d="M3.5 19.5c.7-3.3 2.8-5.2 5.5-5.2s4.8 1.9 5.5 5.2"/>' +
      '<circle cx="16.8" cy="9" r="2.6"/>' +
      '<path d="M15.9 14.3c2.3.2 4 1.8 4.6 4.2"/>',
    'why-breaks': '<path d="M12 3.5 20.8 19H3.2Z"/>' +
      '<path d="M12 9.5v4.5"/>' +
      '<path d="M12 16.8h.01"/>',
    spend: '<path d="M4 4v15.5h16"/>' +
      '<path d="M8.5 15.5v-3.5"/>' +
      '<path d="M12.5 15.5V8"/>' +
      '<path d="M16.5 15.5v-5"/>',
    fleet: '<path d="M12 3.5 20.5 8 12 12.5 3.5 8Z"/>' +
      '<path d="M4.8 11.7 12 15.7l7.2-4"/>' +
      '<path d="M4.8 15.7 12 19.7l7.2-4"/>',
    providers: '<path d="M9 2.8V8"/>' +
      '<path d="M15 2.8V8"/>' +
      '<path d="M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0Z"/>' +
      '<path d="M12 17v3.5"/>',
    projects: '<path d="M3.5 6.8A1.8 1.8 0 0 1 5.3 5h4.4l2 2.6h7a1.8 1.8 0 0 1 1.8 1.8v8.8a1.8 1.8 0 0 1-1.8 1.8H5.3a1.8 1.8 0 0 1-1.8-1.8Z"/>',
    apply: '<path d="M12 3.5v10.5"/>' +
      '<path d="M7.8 10.2 12 14.4l4.2-4.2"/>' +
      '<path d="M4.5 17.5h15V20.5h-15Z"/>',
    tooling: '<path d="M14.8 5.2a4.2 4.2 0 0 0-5.6 5.2L3.8 15.8a1.9 1.9 0 1 0 2.7 2.7l5.4-5.4a4.2 4.2 0 0 0 5.2-5.6l-2.7 2.7-2.3-.7-.7-2.3Z"/>',
    architecture: '<circle cx="6.2" cy="6.2" r="2.6"/>' +
      '<circle cx="17.8" cy="6.2" r="2.6"/>' +
      '<circle cx="12" cy="17.8" r="2.6"/>' +
      '<path d="M8 8.2l2.6 6.6M16 8.2l-2.6 6.6M8.8 6.2h6.4"/>',
    settings: '<path d="M3.5 7.5h17"/>' +
      '<path d="M3.5 16.5h17"/>' +
      '<circle cx="9" cy="7.5" r="2.3"/>' +
      '<circle cx="15" cy="16.5" r="2.3"/>',
    roles: '<rect x="4" y="3.5" width="16" height="17" rx="2.5"/>' +
      '<circle cx="12" cy="9.8" r="2.7"/>' +
      '<path d="M7.6 17c.8-2.3 2.4-3.5 4.4-3.5s3.6 1.2 4.4 3.5"/>'
  };

  var names = Object.keys(ICONS);

  function svg(name) {
    var body = Object.prototype.hasOwnProperty.call(ICONS, name) ? ICONS[name] : DOT;
    return '<svg ' + ATTRS + '>' + body + '</svg>';
  }

  var api = { svg: svg, names: names };
  if (root) root.A2M_ICONS = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);

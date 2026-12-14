/* Desktop shell title bar (T3a). Classic script; no dependencies. */
(function (root) {
  'use strict';

  var INTERACTIVE = 'button, a, input, select, textarea, summary, label, [role="menu"], [role="menuitem"], [role="menuitemcheckbox"], [data-oa2m-nodrag]';
  var COMMANDS = {
    minimize: 'oa2m_window_minimize',
    toggleMaximize: 'oa2m_window_toggle_maximize',
    close: 'oa2m_window_close',
    startDrag: 'oa2m_window_start_drag',
    state: 'oa2m_window_state',
    changeServer: 'oa2m_change_server',
    forgetSaved: 'oa2m_forget_saved',
    chromeReady: 'oa2m_chrome_ready'
  };

  function platformOf(win) {
    var shell = win && win.__OA2M__;
    if (!shell || shell.shell !== true) return null;
    return shell.platform === 'windows' || shell.platform === 'linux' || shell.platform === 'macos' ? shell.platform : null;
  }

  function shouldDraw(win, storage) {
    var platform = platformOf(win);
    if (!platform) return false;
    return platform === 'macos' || !storage || storage.getItem('a2m-native-titlebar') !== '1';
  }

  function workspaceLabel(machineText, orcaText) {
    var host = String(machineText || '').trim();
    var path = String(orcaText || '').trim();
    return {
      host: !host || host === '—' ? 'workspace' : host,
      path: !path || path === '—' ? '' : path
    };
  }

  function closest(node, selector) {
    while (node) {
      if (typeof node.matches === 'function' && node.matches(selector)) return node;
      node = node.parentNode;
    }
    return null;
  }

  function isDragStart(event) {
    return !!event && event.button === 0 && event.detail === 1
      && !!closest(event.target, '[data-oa2m-drag]')
      && !closest(event.target, INTERACTIVE);
  }

  function createController(options) {
    options = options || {};
    var invoke = typeof options.invoke === 'function' ? options.invoke : null;
    var onError = typeof options.onError === 'function' ? options.onError : function () {};
    function call(kind) {
      return Promise.resolve().then(function () {
        if (!invoke) throw new Error('unavailable');
        return invoke(COMMANDS[kind]);
      }).then(function (value) {
        return kind === 'state' ? { ok: true, value: value } : true;
      }, function () {
        onError(kind);
        return kind === 'state' ? { ok: false, value: null } : false;
      });
    }
    return {
      minimize: function () { return call('minimize'); },
      toggleMaximize: function () { return call('toggleMaximize'); },
      close: function () { return call('close'); },
      startDrag: function () { return call('startDrag'); },
      state: function () { return call('state'); },
      changeServer: function () { return call('changeServer'); },
      forgetSaved: function () { return call('forgetSaved'); },
      chromeReady: function () { return call('chromeReady'); }
    };
  }

  function el(doc, tag, className) {
    var node = doc.createElement(tag);
    if (className) node.className = className;
    return node;
  }

  function button(doc, className, action, label, text) {
    var node = el(doc, 'button', className);
    node.type = 'button';
    if (action) node.setAttribute('data-action', action);
    if (label) node.setAttribute('aria-label', label);
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function item(doc, action, text, role) {
    var node = button(doc, 'oa2m-tb-item', action, null, text);
    node.setAttribute('role', role || 'menuitem');
    return node;
  }

  function glyph(doc, path) {
    var svg = doc.createElementNS ? doc.createElementNS('http://www.w3.org/2000/svg', 'svg') : el(doc, 'svg');
    svg.setAttribute('aria-hidden', 'true');
    svg.setAttribute('viewBox', '0 0 10 10');
    var line = doc.createElementNS ? doc.createElementNS('http://www.w3.org/2000/svg', 'path') : el(doc, 'path');
    line.setAttribute('d', path);
    svg.appendChild(line);
    return svg;
  }

  function fixedMessage(kind) {
    var messages = {
      changeServer: 'Could not change the server. Try again, or restart the app.',
      forgetSaved: 'Could not forget the saved token. Try again, or restart the app.',
      chromeReady: 'Could not enable the custom title bar.',
      minimize: 'Could not minimize the window. Try again.',
      toggleMaximize: 'Could not change the window size. Try again.',
      close: 'Could not close the window. Try again.',
      startDrag: 'Could not move the window. Try again.',
      state: 'Could not update the window state. Try again.'
    };
    return messages[kind] || 'Could not complete that action. Try again.';
  }

  function init(deps) {
    deps = deps || {};
    var win = deps.win || (typeof window !== 'undefined' ? window : null);
    var doc = deps.doc || (typeof document !== 'undefined' ? document : null);
    if (!win || !doc) return null;
    var platform = platformOf(win);
    if (!platform) return null;
    var html = doc.documentElement;
    var storage = deps.storage || win.localStorage;
    var reload = deps.reload || function () { win.location.reload(); };
    if (!shouldDraw(win, storage)) {
      if (html && typeof html.setAttribute === 'function') html.setAttribute('data-oa2m-chrome', 'off');
      if (platform !== 'macos' && storage && storage.getItem('a2m-native-titlebar') === '1') {
        var pop = doc.querySelector ? doc.querySelector('#header-menu .overflow-pop') : null;
        if (pop) {
          var back = button(doc, '', 'custom-titlebar', null, 'Use custom title bar');
          back.addEventListener('click', function () { storage.removeItem('a2m-native-titlebar'); reload(); });
          pop.appendChild(back);
        }
      }
      return { bar: null, controller: null };
    }
    var invoke = deps.invoke || (win.__TAURI__ && win.__TAURI__.core && win.__TAURI__.core.invoke);
    var now = deps.now || function () { return Date.now(); };
    var raf = deps.raf || win.requestAnimationFrame || function (fn) { return setTimeout(fn, 0); };
    if (doc.getElementById && doc.getElementById('oa2m-titlebar')) return null;
    var dead = false;
    var msg;
    var msgTimer;
    function showError(kind) {
      if (dead || !msg) return;
      msg.textContent = fixedMessage(kind);
      msg.hidden = false;
      if (msgTimer) clearTimeout(msgTimer);
      msgTimer = setTimeout(function () { msg.hidden = true; }, 5000);
    }
    var controller = createController({ invoke: invoke, onError: showError });
    var bar = el(doc, 'div', 'oa2m-titlebar');
    bar.id = 'oa2m-titlebar';
    bar.setAttribute('data-oa2m-drag', '');
    bar.setAttribute('data-platform', platform);
    bar.setAttribute('data-maximized', 'false');
    bar.setAttribute('data-focused', 'true');
    bar.setAttribute('aria-label', 'Window title bar');

    if (platform === 'macos') {
      var inset = el(doc, 'div', 'oa2m-tb-inset');
      inset.setAttribute('data-oa2m-drag', '');
      bar.appendChild(inset);
    }
    var brand = el(doc, 'div', 'oa2m-tb-brand');
    brand.setAttribute('data-oa2m-drag', '');
    var logo = el(doc, 'img', 'oa2m-tb-logo');
    logo.src = '/logo.svg'; logo.alt = ''; logo.width = 20; logo.height = 20;
    var name = el(doc, 'span', 'oa2m-tb-name'); name.textContent = 'agent2mind';
    brand.appendChild(logo); brand.appendChild(name); bar.appendChild(brand);

    var ws = el(doc, 'div', 'oa2m-tb-ws');
    var pill = button(doc, 'oa2m-tb-pill', null, null);
    pill.setAttribute('aria-haspopup', 'menu'); pill.setAttribute('aria-expanded', 'false');
    var wsHost = el(doc, 'span', 'oa2m-tb-ws-host');
    var wsPath = el(doc, 'span', 'oa2m-tb-ws-path');
    pill.appendChild(wsHost); pill.appendChild(wsPath);
    var wsMenu = el(doc, 'div', 'oa2m-tb-menu'); wsMenu.setAttribute('role', 'menu'); wsMenu.hidden = true;
    var current = item(doc, 'current', 'Current workspace'); current.disabled = true; current.setAttribute('aria-disabled', 'true');
    var change = item(doc, 'change-server', 'Change server…');
    wsMenu.appendChild(current); wsMenu.appendChild(change); ws.appendChild(pill); ws.appendChild(wsMenu); bar.appendChild(ws);

    var center = el(doc, 'div', 'oa2m-tb-center'); center.setAttribute('data-oa2m-drag', ''); center.setAttribute('data-slot', 'palette'); bar.appendChild(center);
    var status = el(doc, 'div', 'oa2m-tb-status'); bar.appendChild(status);
    var moved = [];
    ['#overall-status', '.notices-wrap', '#drift-chip'].forEach(function (selector) {
      var node = doc.querySelector && doc.querySelector(selector);
      if (node && node.parentNode) {
        moved.push({ node: node, parent: node.parentNode, next: node.nextSibling });
        status.appendChild(node);
      }
    });

    var more, moreMenu, nativeItem;
    if (platform !== 'macos') {
      var moreWrap = el(doc, 'div', 'oa2m-tb-more-wrap');
      more = button(doc, 'oa2m-tb-more', null, 'Window and server menu', '⋯');
      more.setAttribute('aria-haspopup', 'menu'); more.setAttribute('aria-expanded', 'false');
      moreMenu = el(doc, 'div', 'oa2m-tb-menu'); moreMenu.setAttribute('role', 'menu'); moreMenu.hidden = true;
      moreMenu.appendChild(item(doc, 'reload', 'Reload dashboard'));
      moreMenu.appendChild(item(doc, 'forget-saved', 'Forget saved token'));
      nativeItem = item(doc, 'native-titlebar', 'Use native title bar'); moreMenu.appendChild(nativeItem);
      moreWrap.appendChild(more); moreWrap.appendChild(moreMenu); bar.appendChild(moreWrap);
      var controls = el(doc, 'div', 'oa2m-tb-controls');
      [['minimize', 'Minimize', 'M1 5h8'], ['maximize', 'Maximize', 'M1 1h8v8H1z'], ['close', 'Close', 'M1 1l8 8M9 1L1 9']].forEach(function (entry) {
        var control = button(doc, 'oa2m-tb-btn', entry[0], entry[1]); control.appendChild(glyph(doc, entry[2])); controls.appendChild(control);
      });
      bar.appendChild(controls);
    }
    msg = el(doc, 'div', 'oa2m-tb-msg'); msg.setAttribute('role', 'status'); msg.setAttribute('aria-live', 'polite'); msg.hidden = true; bar.appendChild(msg);
    doc.body.insertBefore(bar, doc.body.firstChild);
    html.setAttribute('data-oa2m-chrome', 'on');

    function syncWorkspace() {
      var machine = doc.querySelector && doc.querySelector('#machine');
      var orca = doc.querySelector && doc.querySelector('#orca');
      var label = workspaceLabel(machine && machine.textContent, orca && orca.textContent);
      wsHost.textContent = label.host; wsPath.textContent = label.path; current.textContent = label.path ? label.host + ' · ' + label.path : label.host;
    }
    syncWorkspace();
    var observers = [];
    if (typeof MutationObserver !== 'undefined') {
      ['#machine', '#orca'].forEach(function (selector) { var node = doc.querySelector(selector); if (node) { var observer = new MutationObserver(syncWorkspace); observer.observe(node, { childList: true, characterData: true, subtree: true }); observers.push(observer); } });
    }
    var listeners = [];
    function tracked(target, type, fn) { target.addEventListener(type, fn); listeners.push([target, type, fn]); }

    var open = null;
    function enabled(menu) { return Array.prototype.filter.call(menu.querySelectorAll('[role="menuitem"], [role="menuitemcheckbox"]'), function (node) { return !node.disabled && node.getAttribute('aria-disabled') !== 'true'; }); }
    function closeMenu(menu) { if (!menu) return; menu.hidden = true; menu._trigger.setAttribute('aria-expanded', 'false'); if (open === menu) open = null; }
    function openMenu(menu) { if (open && open !== menu) closeMenu(open); menu.hidden = false; menu._trigger.setAttribute('aria-expanded', 'true'); open = menu; var nodes = enabled(menu); if (nodes[0]) nodes[0].focus(); }
    function toggleMenu(menu) { if (menu.hidden) openMenu(menu); else closeMenu(menu); }
    [ [pill, wsMenu], [more, moreMenu] ].forEach(function (pair) {
      var trigger = pair[0], menu = pair[1]; if (!trigger) return;
      menu._trigger = trigger;
      tracked(trigger, 'click', function () { toggleMenu(menu); });
      tracked(trigger, 'keydown', function (event) { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openMenu(menu); } });
      tracked(menu, 'keydown', function (event) {
        var nodes = enabled(menu); var index = nodes.indexOf(doc.activeElement);
        if (event.key === 'Escape') { event.preventDefault(); closeMenu(menu); trigger.focus(); return; }
        if (!nodes.length) return;
        var next = null;
        if (event.key === 'ArrowDown') next = nodes[(index + 1 + nodes.length) % nodes.length];
        else if (event.key === 'ArrowUp') next = nodes[(index - 1 + nodes.length) % nodes.length];
        else if (event.key === 'Home') next = nodes[0]; else if (event.key === 'End') next = nodes[nodes.length - 1];
        if (next) { event.preventDefault(); next.focus(); }
      });
    });
    tracked(doc, 'mousedown', function (event) { if (open && !closest(event.target, '.oa2m-tb-ws, .oa2m-tb-more-wrap')) closeMenu(open); });

    var forgetArmedAt = null, forgetTimer = null;
    function disarmForget(actionNode) {
      forgetArmedAt = null;
      if (forgetTimer) { clearTimeout(forgetTimer); forgetTimer = null; }
      if (actionNode) actionNode.textContent = 'Forget saved token';
      if (msg) msg.hidden = true;
    }
    tracked(bar, 'click', function (event) {
      var actionNode = closest(event.target, '[data-action]'); if (!actionNode) return;
      var action = actionNode.getAttribute('data-action');
      if (action === 'minimize') controller.minimize();
      else if (action === 'maximize') controller.toggleMaximize();
      else if (action === 'close') controller.close();
      else if (action === 'change-server') { closeMenu(wsMenu); controller.changeServer(); }
      else if (action === 'reload') { closeMenu(moreMenu); reload(); }
      else if (action === 'native-titlebar') { storage.setItem('a2m-native-titlebar', '1'); reload(); }
      else if (action === 'forget-saved') {
        closeMenu(moreMenu);
        if (forgetArmedAt !== null && now() - forgetArmedAt <= 4000) { disarmForget(actionNode); controller.forgetSaved(); }
        else {
          forgetArmedAt = now(); actionNode.textContent = 'Click again to forget the saved token'; msg.textContent = 'Click again to forget the saved token.'; msg.hidden = false;
          if (forgetTimer) clearTimeout(forgetTimer);
          forgetTimer = setTimeout(function () { forgetTimer = null; if (forgetArmedAt !== null && now() - forgetArmedAt >= 4000) disarmForget(actionNode); }, 4000);
        }
      }
    });
    tracked(bar, 'mousedown', function (event) { if (isDragStart(event)) controller.startDrag(); });
    tracked(bar, 'dblclick', function (event) { if (closest(event.target, '[data-oa2m-drag]') && !closest(event.target, INTERACTIVE)) controller.toggleMaximize(); });

    var inFlight = false, lastState = 0, pending = false, stateTimer = null;
    function applyState(result) {
      if (dead || !result || !result.ok || !result.value) return;
      var state = result.value; bar.setAttribute('data-maximized', state.maximized ? 'true' : 'false'); bar.setAttribute('data-focused', state.focused ? 'true' : 'false');
      var max = bar.querySelector('[data-action="maximize"]'); if (max) max.setAttribute('aria-label', state.maximized ? 'Restore' : 'Maximize');
    }
    function settleState() {
      if (dead) return;
      inFlight = false;
      if (pending) { pending = false; scheduleState(); }
    }
    function stateNow() {
      if (dead) return;
      if (inFlight) { pending = true; return; }
      inFlight = true;
      lastState = now();
      controller.state().then(applyState).then(settleState, settleState);
    }
    function scheduleState() { if (dead) return; var wait = Math.max(0, 100 - (now() - lastState)); if (inFlight) { pending = true; return; } if (wait) { if (!stateTimer) stateTimer = setTimeout(function () { stateTimer = null; stateNow(); }, wait); } else stateNow(); }
    ['resize', 'focus', 'blur'].forEach(function (type) { tracked(win, type, scheduleState); }); scheduleState();
    function teardown() {
      listeners.forEach(function (entry) { entry[0].removeEventListener(entry[1], entry[2]); });
      listeners.length = 0;
      observers.forEach(function (observer) { observer.disconnect(); });
      observers.length = 0;
      if (msgTimer) { clearTimeout(msgTimer); msgTimer = null; }
      if (stateTimer) { clearTimeout(stateTimer); stateTimer = null; }
      if (forgetTimer) { clearTimeout(forgetTimer); forgetTimer = null; }
    }

    function failHandshake() {
      if (dead) return;
      dead = true;
      teardown();
      if (bar.parentNode) bar.parentNode.removeChild(bar);
      moved.slice().reverse().forEach(function (entry) { entry.parent.insertBefore(entry.node, entry.next); });
      html.setAttribute('data-oa2m-chrome', 'off');
    }

    var handshakePending = false, handshakeQueued = false;
    var acknowledged = false, handshakeStopped = false;
    async function handshake() {
      if (dead || handshakeStopped) return;
      if (handshakePending) { handshakeQueued = true; return; }
      handshakePending = true;
      do {
        handshakeQueued = false;
        var ok;
        try {
          ok = await controller.chromeReady();
        } catch (_) {
          ok = false;
        }
        if (dead) return;
        if (!ok) {
          handshakeStopped = true;
          handshakeQueued = false;
          // An earlier acknowledgement may already have hidden the native title bar.
          if (!acknowledged) failHandshake();
          break;
        }
        acknowledged = true;
      } while (handshakeQueued);
      handshakePending = false;
    }

    tracked(win, 'pageshow', function (event) { if (event.persisted) handshake(); });
    handshake();
    return { bar: bar, controller: controller };
  }

  var api = { INTERACTIVE: INTERACTIVE, platformOf: platformOf, shouldDraw: shouldDraw, workspaceLabel: workspaceLabel, isDragStart: isDragStart, createController: createController, init: init };
  if (root) root.A2M_TITLEBAR = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (typeof window !== 'undefined' && typeof document !== 'undefined') init();
})(typeof globalThis !== 'undefined' ? globalThis : this);

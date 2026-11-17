/*
 * Original 2.5D SVG robot symbol sheet for Character view.
 *
 * Pure module: attaches `window.CHARACTER_ART` in the browser and exports
 * under `node:test`. No external assets, no provider mascots. Shading uses
 * shared gradients referencing `--identity-accent`, `--char-trim` and theme
 * surface/border tokens.
 */
(function (root) {
  'use strict';

  const DEFINED = new Set([
    'orbital-drone',
    'rounded-explorer',
    'geometric-sentinel',
    'floating-prism',
    'compact-assistant',
    'orchestrator',
    'hermes',
    'jev'
  ]);

  function defs() {
    return `<defs>
      <linearGradient id="char-grad-shell" x1="0" y1="0" x2="0.25" y2="1">
        <stop offset="0%" stop-color="color-mix(in srgb, var(--identity-accent, #79ADFF) 32%, var(--surface-2, #152038))"/>
        <stop offset="58%" stop-color="color-mix(in srgb, var(--identity-accent, #79ADFF) 14%, var(--surface, #0E1628))"/>
        <stop offset="100%" stop-color="color-mix(in srgb, #000 28%, var(--surface, #0E1628))"/>
      </linearGradient>
      <linearGradient id="char-grad-rim" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0%" stop-color="color-mix(in srgb, var(--identity-accent, #79ADFF) 78%, #ffffff)"/>
        <stop offset="55%" stop-color="var(--identity-accent, #79ADFF)"/>
        <stop offset="100%" stop-color="color-mix(in srgb, var(--identity-accent, #79ADFF) 42%, var(--line, #24324B))"/>
      </linearGradient>
      <radialGradient id="char-grad-spec" cx="0.34" cy="0.24" r="0.62">
        <stop offset="0%" stop-color="rgba(255,255,255,0.46)"/>
        <stop offset="48%" stop-color="color-mix(in srgb, var(--identity-accent, #79ADFF) 24%, transparent)"/>
        <stop offset="100%" stop-color="rgba(255,255,255,0)"/>
      </radialGradient>
    </defs>`;
  }

  function accessoryGroup() {
    return `<g class="char-part-accessory">
      <g transform="translate(2,18)"><g class="char-acc-desktop">
        <polygon points="0,4 22,0 22,18 0,22" fill="color-mix(in srgb, var(--surface, #0E1628) 88%, #020611)" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.25" stroke-linejoin="round"/>
        <polygon class="char-acc-screen-glow" points="2,5.6 20,2.2 20,16 2,19.4" fill="color-mix(in srgb, var(--char-trim, var(--identity-accent, #79ADFF)) 22%, transparent)"/>
        <line class="char-acc-code-1" x1="4" y1="7.5" x2="15" y2="5.5" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.2" stroke-linecap="round"/>
        <line class="char-acc-code-2" x1="4" y1="11" x2="18" y2="8.4" stroke="color-mix(in srgb, var(--char-trim, var(--identity-accent, #79ADFF)) 75%, #ffffff)" stroke-width="1.1" stroke-linecap="round"/>
        <line class="char-acc-code-3" x1="4" y1="14.5" x2="12" y2="13" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.1" stroke-linecap="round" opacity="0.8"/>
        <path d="M9,20.5 L12,25 L6,26.5 L16,24.5" fill="none" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.2" stroke-linecap="round" stroke-linejoin="round" opacity="0.85"/>
      </g></g>
      <g transform="translate(27,56)"><g class="char-acc-keyboard">
        <polygon points="4,0 38,0 42,8 0,8" fill="color-mix(in srgb, var(--surface-2, #152038) 90%, #050b16)" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.15" stroke-linejoin="round"/>
        <line class="char-acc-keys-row1" x1="6" y1="2.8" x2="36" y2="2.8" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.3" stroke-dasharray="2.5 2.5" stroke-linecap="round"/>
        <line class="char-acc-keys-row2" x1="5" y1="5.4" x2="37" y2="5.4" stroke="color-mix(in srgb, var(--char-trim, var(--identity-accent, #79ADFF)) 80%, #ffffff)" stroke-width="1.3" stroke-dasharray="3 2" stroke-linecap="round"/>
      </g></g>
      <g transform="translate(69,34)"><g class="char-acc-notebook">
        <polygon points="0,3 11,0 11,15 0,18" fill="color-mix(in srgb, var(--surface, #0E1628) 92%, #071020)" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.15" stroke-linejoin="round"/>
        <polygon points="11,0 23,3 23,18 11,15" fill="color-mix(in srgb, var(--surface-2, #152038) 92%, #09152a)" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.15" stroke-linejoin="round"/>
        <line x1="2.5" y1="6" x2="8.8" y2="4.3" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1" stroke-linecap="round"/>
        <line x1="2.5" y1="9.5" x2="8.8" y2="7.8" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1" stroke-linecap="round" opacity="0.8"/>
        <line x1="13.5" y1="4.5" x2="20.2" y2="6.2" stroke="color-mix(in srgb, var(--char-trim, var(--identity-accent, #79ADFF)) 80%, #ffffff)" stroke-width="1" stroke-linecap="round"/>
        <line x1="13.5" y1="8" x2="19.5" y2="9.6" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1" stroke-linecap="round" opacity="0.85"/>
        <line x1="13.5" y1="11.5" x2="17.8" y2="12.6" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1" stroke-linecap="round" opacity="0.7"/>
      </g></g>
      <circle class="char-acc-orb" cx="78" cy="16" r="3.2" fill="var(--char-trim, var(--identity-accent, #79ADFF))" opacity="0.85"/>
      <circle class="char-acc-scan" cx="77" cy="18" r="5.5" fill="none" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.35" stroke-dasharray="6 3"/>
      <g transform="translate(72,11)"><g class="char-acc-doc">
        <rect x="0" y="0" width="9" height="11" rx="1.5" fill="var(--surface, #0E1628)" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.2"/>
        <path d="M2.2 3.5h4.6M2.2 6h4.6M2.2 8.5h3" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1" stroke-linecap="round"/>
      </g></g>
      <g transform="translate(70,13)"><g class="char-acc-link">
        <circle cx="2.5" cy="5" r="2.4" fill="none" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.25"/>
        <circle cx="9" cy="5" r="2.4" fill="none" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.25"/>
        <line x1="4.9" y1="5" x2="6.6" y2="5" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.25"/>
      </g></g>
      <path class="char-acc-pass" d="M68 14 l3.2 3.2 l6.5 -6.5" fill="none" stroke="var(--status-completed-fg, #42d6a4)" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/>
      <g transform="translate(14,8)"><g class="char-acc-tool">
        <circle cx="5.5" cy="5.5" r="5" fill="var(--surface, #0E1628)" stroke="var(--identity-accent, #79ADFF)" stroke-width="1.2"/>
        <path d="M3.7 5.5h3.6M5.5 3.7v3.6" stroke="var(--identity-accent, #79ADFF)" stroke-width="1.3" stroke-linecap="round"/>
      </g></g>
      <g class="char-fx-rings" aria-hidden="true">
        <ellipse class="char-fx-ring char-fx-ring-a" cx="48" cy="63" rx="24" ry="5" fill="none" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.1" stroke-dasharray="7 4" opacity="0.8"/>
        <ellipse class="char-fx-ring char-fx-ring-b" cx="48" cy="63" rx="35" ry="7.5" fill="none" stroke="color-mix(in srgb, var(--char-trim, var(--identity-accent, #79ADFF)) 70%, #ffffff)" stroke-width="1" stroke-dasharray="4 5" opacity="0.55"/>
        <ellipse class="char-fx-shockwave" cx="48" cy="63" rx="20" ry="4.2" fill="none" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.4" opacity="0"/>
      </g>
      <g class="char-fx-sparks" aria-hidden="true">
        <g transform="translate(36,53)"><g class="char-fx-spark char-fx-spark-l">
          <path d="M0 0l-3 -1.6M0 0l-2.6 2M0 0l.4 3.2M0 0l3 -1" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.1" stroke-linecap="round"/>
          <circle cx="0" cy="0" r="1.1" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
        </g></g>
        <g transform="translate(60,53)"><g class="char-fx-spark char-fx-spark-r">
          <path d="M0 0l3 -1.6M0 0l2.6 2M0 0l-.4 3.2M0 0l-3 -1" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.1" stroke-linecap="round"/>
          <circle cx="0" cy="0" r="1.1" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
        </g></g>
        <g transform="translate(64,40)"><g class="char-fx-miniterm">
          <rect x="0" y="0" width="14" height="10" rx="1.5" fill="color-mix(in srgb, var(--surface, #0E1628) 88%, #020611)" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1"/>
          <line x1="2" y1="3" x2="9" y2="3" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1" stroke-linecap="round"/>
          <line x1="2" y1="5.5" x2="12" y2="5.5" stroke="color-mix(in srgb, var(--char-trim, var(--identity-accent, #79ADFF)) 75%, #ffffff)" stroke-width="1" stroke-linecap="round"/>
          <line x1="2" y1="8" x2="7" y2="8" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1" stroke-linecap="round" opacity="0.8"/>
        </g></g>
      </g>
      <g class="char-fx-laser" aria-hidden="true">
        <line class="char-fx-beam" x1="8" y1="38" x2="88" y2="38" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.4" stroke-linecap="round" stroke-dasharray="10 6" opacity="0"/>
        <circle class="char-fx-dot" cx="8" cy="38" r="1.6" fill="var(--char-trim, var(--identity-accent, #79ADFF))" opacity="0"/>
      </g>
    </g>`;
  }

  function orbitalDroneSymbol() {
    return `<symbol id="char-orbital-drone" viewBox="0 0 96 76">
      <g class="char-part-float">
        <g class="char-part-thruster">
          <ellipse cx="48" cy="63" rx="13" ry="3.2" fill="var(--identity-accent, #79ADFF)" opacity="0.26"/>
          <path d="M41 55 L44 60 L52 60 L55 55 Z" fill="url(#char-grad-rim)" opacity="0.68"/>
        </g>
        <g class="char-part-arm char-part-arm-l">
          <ellipse cx="22" cy="39" rx="7" ry="3.5" transform="rotate(-18 22 39)" fill="url(#char-grad-shell)" stroke="url(#char-grad-rim)" stroke-width="1.35"/>
          <circle cx="17" cy="40" r="1.8" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
        </g>
        <g class="char-part-arm char-part-arm-r">
          <ellipse cx="74" cy="39" rx="7" ry="3.5" transform="rotate(18 74 39)" fill="url(#char-grad-shell)" stroke="url(#char-grad-rim)" stroke-width="1.35"/>
          <circle cx="79" cy="40" r="1.8" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
        </g>
        <g class="char-part-torso">
          <ellipse cx="48" cy="39" rx="33" ry="10.5" transform="rotate(-11 48 39)" fill="none" stroke="url(#char-grad-rim)" stroke-width="2" stroke-dasharray="48 8"/>
          <circle cx="48" cy="36" r="19" fill="url(#char-grad-shell)" stroke="url(#char-grad-rim)" stroke-width="1.6"/>
          <ellipse cx="42" cy="27" rx="11" ry="6" fill="url(#char-grad-spec)"/>
        </g>
        <g class="char-part-head">
          <line x1="48" y1="17" x2="48" y2="10" stroke="url(#char-grad-rim)" stroke-width="1.6" stroke-linecap="round"/>
          <circle class="char-part-beacon" cx="48" cy="8" r="2.8" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
          <rect class="char-part-visor" x="35" y="29" width="26" height="13" rx="6.5" fill="#091120" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.3"/>
          <g class="char-part-eyes">
            <circle cx="48" cy="35.5" r="4.2" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
            <circle cx="46.8" cy="34.2" r="1.3" fill="#ffffff" opacity="0.9"/>
          </g>
        </g>
        ${accessoryGroup()}
      </g>
    </symbol>
    <symbol id="char-orbital-drone-flat" viewBox="0 0 96 76">
      <ellipse cx="48" cy="39" rx="31" ry="9" transform="rotate(-11 48 39)" fill="none" stroke="var(--identity-accent, #79ADFF)" stroke-width="2" opacity="0.65"/>
      <circle cx="48" cy="36" r="18" fill="url(#char-grad-shell)" stroke="var(--identity-accent, #79ADFF)" stroke-width="1.8"/>
      <circle cx="48" cy="36" r="5" fill="var(--identity-accent, #79ADFF)" opacity="0.85"/>
    </symbol>`;
  }

  function roundedExplorerSymbol() {
    return `<symbol id="char-rounded-explorer" viewBox="0 0 96 76">
      <g class="char-part-float">
        <g class="char-part-thruster">
          <ellipse cx="48" cy="63" rx="14" ry="3.6" fill="var(--identity-accent, #79ADFF)" opacity="0.28"/>
          <path d="M38 56 C40 61, 56 61, 58 56 Z" fill="url(#char-grad-rim)" opacity="0.72"/>
        </g>
        <g class="char-part-arm char-part-arm-l">
          <rect x="16" y="33" width="9" height="16" rx="4.5" fill="url(#char-grad-shell)" stroke="url(#char-grad-rim)" stroke-width="1.35"/>
          <circle cx="20.5" cy="46.5" r="2" fill="var(--char-trim, var(--identity-accent, #79ADFF))" opacity="0.85"/>
        </g>
        <g class="char-part-arm char-part-arm-r">
          <rect x="71" y="33" width="9" height="16" rx="4.5" fill="url(#char-grad-shell)" stroke="url(#char-grad-rim)" stroke-width="1.35"/>
          <circle cx="75.5" cy="46.5" r="2" fill="var(--char-trim, var(--identity-accent, #79ADFF))" opacity="0.85"/>
        </g>
        <g class="char-part-torso">
          <rect x="25" y="16" width="46" height="41" rx="20" fill="url(#char-grad-shell)" stroke="url(#char-grad-rim)" stroke-width="1.6"/>
          <ellipse cx="42" cy="24" rx="15" ry="7.5" fill="url(#char-grad-spec)"/>
          <path d="M33 49 H63" stroke="color-mix(in srgb, var(--identity-accent, #79ADFF) 45%, transparent)" stroke-width="1.2" stroke-linecap="round"/>
        </g>
        <g class="char-part-head">
          <line x1="48" y1="16" x2="48" y2="9" stroke="url(#char-grad-rim)" stroke-width="1.8" stroke-linecap="round"/>
          <circle class="char-part-beacon" cx="48" cy="7.5" r="3" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
          <rect class="char-part-visor" x="31" y="24" width="34" height="16" rx="8" fill="#091120" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.3"/>
          <g class="char-part-eyes">
            <rect x="37.5" y="29" width="6.5" height="6" rx="3" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
            <rect x="52" y="29" width="6.5" height="6" rx="3" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
            <circle cx="39.5" cy="30.8" r="1.1" fill="#ffffff" opacity="0.85"/>
            <circle cx="54" cy="30.8" r="1.1" fill="#ffffff" opacity="0.85"/>
          </g>
        </g>
        ${accessoryGroup()}
      </g>
    </symbol>
    <symbol id="char-rounded-explorer-flat" viewBox="0 0 96 76">
      <rect x="18" y="34" width="7" height="14" rx="3.5" fill="var(--identity-accent, #79ADFF)" opacity="0.55"/>
      <rect x="71" y="34" width="7" height="14" rx="3.5" fill="var(--identity-accent, #79ADFF)" opacity="0.55"/>
      <rect x="26" y="17" width="44" height="40" rx="19" fill="url(#char-grad-shell)" stroke="var(--identity-accent, #79ADFF)" stroke-width="1.8"/>
      <rect x="33" y="26" width="30" height="13" rx="6.5" fill="var(--identity-accent, #79ADFF)" opacity="0.85"/>
    </symbol>`;
  }

  function geometricSentinelSymbol() {
    return `<symbol id="char-geometric-sentinel" viewBox="0 0 96 76">
      <g class="char-part-float">
        <g class="char-part-thruster">
          <polygon points="40,58 56,58 52,64 44,64" fill="url(#char-grad-rim)" opacity="0.72"/>
        </g>
        <g class="char-part-arm char-part-arm-l">
          <polygon points="17,26 24,22 24,48 17,44" fill="url(#char-grad-shell)" stroke="url(#char-grad-rim)" stroke-width="1.35" stroke-linejoin="round"/>
        </g>
        <g class="char-part-arm char-part-arm-r">
          <polygon points="79,26 72,22 72,48 79,44" fill="url(#char-grad-shell)" stroke="url(#char-grad-rim)" stroke-width="1.35" stroke-linejoin="round"/>
        </g>
        <g class="char-part-torso">
          <polygon points="36,13 60,13 68,25 64,56 32,56 28,25" fill="url(#char-grad-shell)" stroke="url(#char-grad-rim)" stroke-width="1.6" stroke-linejoin="round"/>
          <polygon points="37,15 59,15 64,25 32,25" fill="url(#char-grad-spec)"/>
          <line x1="48" y1="38" x2="48" y2="53" stroke="color-mix(in srgb, var(--identity-accent, #79ADFF) 50%, transparent)" stroke-width="1.3"/>
        </g>
        <g class="char-part-head">
          <polygon class="char-part-beacon" points="48,5 52,11 44,11" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
          <polygon class="char-part-visor" points="32,24 64,24 61,35 35,35" fill="#091120" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.3" stroke-linejoin="round"/>
          <g class="char-part-eyes">
            <rect x="38" y="28" width="7" height="3.2" rx="1" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
            <rect x="51" y="28" width="7" height="3.2" rx="1" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
          </g>
        </g>
        ${accessoryGroup()}
      </g>
    </symbol>
    <symbol id="char-geometric-sentinel-flat" viewBox="0 0 96 76">
      <polygon points="36,14 60,14 68,26 64,56 32,56 28,26" fill="url(#char-grad-shell)" stroke="var(--identity-accent, #79ADFF)" stroke-width="1.8" stroke-linejoin="round"/>
      <polygon points="34,25 62,25 59,34 37,34" fill="var(--identity-accent, #79ADFF)" opacity="0.85"/>
    </symbol>`;
  }

  function floatingPrismSymbol() {
    return `<symbol id="char-floating-prism" viewBox="0 0 96 76">
      <g class="char-part-float">
        <g class="char-part-thruster">
          <ellipse cx="48" cy="64" rx="11" ry="2.8" fill="var(--identity-accent, #79ADFF)" opacity="0.28"/>
        </g>
        <g class="char-part-arm char-part-arm-l">
          <polygon points="19,28 25,36 19,46 14,36" fill="url(#char-grad-shell)" stroke="url(#char-grad-rim)" stroke-width="1.35" stroke-linejoin="round"/>
        </g>
        <g class="char-part-arm char-part-arm-r">
          <polygon points="77,28 82,36 77,46 71,36" fill="url(#char-grad-shell)" stroke="url(#char-grad-rim)" stroke-width="1.35" stroke-linejoin="round"/>
        </g>
        <g class="char-part-torso">
          <polygon points="48,12 70,36 48,60 26,36" fill="url(#char-grad-shell)" stroke="url(#char-grad-rim)" stroke-width="1.6" stroke-linejoin="round"/>
          <polygon points="48,14 66,36 48,36" fill="url(#char-grad-spec)"/>
          <line x1="26" y1="36" x2="70" y2="36" stroke="color-mix(in srgb, var(--identity-accent, #79ADFF) 42%, transparent)" stroke-width="1.1"/>
        </g>
        <g class="char-part-head">
          <circle class="char-part-beacon" cx="48" cy="7.5" r="2.6" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
          <polygon class="char-part-visor" points="48,24 59,36 48,48 37,36" fill="#091120" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.3" stroke-linejoin="round"/>
          <g class="char-part-eyes">
            <polygon points="48,30 53,36 48,42 43,36" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
            <circle cx="48" cy="35" r="1.4" fill="#ffffff" opacity="0.9"/>
          </g>
        </g>
        ${accessoryGroup()}
      </g>
    </symbol>
    <symbol id="char-floating-prism-flat" viewBox="0 0 96 76">
      <polygon points="48,13 70,36 48,59 26,36" fill="url(#char-grad-shell)" stroke="var(--identity-accent, #79ADFF)" stroke-width="1.8" stroke-linejoin="round"/>
      <polygon points="48,26 57,36 48,46 39,36" fill="var(--identity-accent, #79ADFF)" opacity="0.85"/>
    </symbol>`;
  }

  function compactAssistantSymbol() {
    return `<symbol id="char-compact-assistant" viewBox="0 0 96 76">
      <g class="char-part-float">
        <g class="char-part-thruster">
          <rect x="33" y="55" width="9" height="5" rx="2" fill="url(#char-grad-rim)" opacity="0.78"/>
          <rect x="54" y="55" width="9" height="5" rx="2" fill="url(#char-grad-rim)" opacity="0.78"/>
        </g>
        <g class="char-part-arm char-part-arm-l">
          <rect x="14" y="34" width="8" height="12" rx="3" fill="url(#char-grad-shell)" stroke="url(#char-grad-rim)" stroke-width="1.35"/>
        </g>
        <g class="char-part-arm char-part-arm-r">
          <rect x="74" y="34" width="8" height="12" rx="3" fill="url(#char-grad-shell)" stroke="url(#char-grad-rim)" stroke-width="1.35"/>
        </g>
        <g class="char-part-torso">
          <rect x="22" y="21" width="52" height="35" rx="9" fill="url(#char-grad-shell)" stroke="url(#char-grad-rim)" stroke-width="1.6"/>
          <rect x="25" y="23" width="46" height="10" rx="5" fill="url(#char-grad-spec)"/>
          <rect x="38" y="49" width="20" height="3" rx="1.5" fill="color-mix(in srgb, var(--identity-accent, #79ADFF) 55%, transparent)"/>
        </g>
        <g class="char-part-head">
          <line x1="36" y1="21" x2="33" y2="12" stroke="url(#char-grad-rim)" stroke-width="1.6" stroke-linecap="round"/>
          <circle class="char-part-beacon" cx="33" cy="10" r="2.8" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
          <rect class="char-part-visor" x="28" y="26" width="40" height="19" rx="5" fill="#091120" stroke="var(--char-trim, var(--identity-accent, #79ADFF))" stroke-width="1.3"/>
          <g class="char-part-eyes">
            <circle cx="40" cy="35.5" r="3.6" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
            <circle cx="56" cy="35.5" r="3.6" fill="var(--char-trim, var(--identity-accent, #79ADFF))"/>
            <circle cx="39" cy="34.3" r="1.1" fill="#ffffff" opacity="0.88"/>
            <circle cx="55" cy="34.3" r="1.1" fill="#ffffff" opacity="0.88"/>
          </g>
        </g>
        ${accessoryGroup()}
      </g>
    </symbol>
    <symbol id="char-compact-assistant-flat" viewBox="0 0 96 76">
      <rect x="22" y="22" width="52" height="34" rx="9" fill="url(#char-grad-shell)" stroke="var(--identity-accent, #79ADFF)" stroke-width="1.8"/>
      <rect x="29" y="28" width="38" height="15" rx="4" fill="var(--identity-accent, #79ADFF)" opacity="0.85"/>
    </symbol>`;
  }

  function commandCharacterSymbols() {
    const portrait = (id, body) => `<symbol id="char-${id}" viewBox="0 0 96 96">${body}</symbol>
      <symbol id="char-${id}-flat" viewBox="0 0 96 96">${body}</symbol>`;
    const skin = 'color-mix(in srgb, #d5a67f 82%, var(--surface-2, #152038))';
    const orchestrator = portrait('orchestrator', `
      <g class="command-character command-orchestrator">
        <ellipse cx="48" cy="89" rx="31" ry="5" fill="var(--identity-accent, #79ADFF)" opacity=".15"/>
        <path class="command-body" d="M25 91V66c0-13 10-20 23-20s23 7 23 20v25z" fill="#080b12" stroke="color-mix(in srgb, #fff 20%, var(--line, #24324B))" stroke-width="1.5"/>
        <path d="M27 65L43 50l5 20-15-8M69 65L53 50l-5 20 15-8" fill="#121722" stroke="#545b69" stroke-width="1.2"/>
        <path d="M43 50h10l-5 20z" fill="#f5f5f0"/>
        <path class="command-prop" d="M45 56l3 3 3-3 2 5-5 4-5-4z" fill="#050609" stroke="#9ca3af" stroke-width=".7"/>
        <rect x="23" y="68" width="15" height="20" rx="2" fill="#101520" stroke="var(--identity-accent, #79ADFF)" opacity=".86"/>
        <g class="command-head"><circle cx="48" cy="31" r="19" fill="${skin}" stroke="#3b2a24" stroke-width="1.4"/>
          <path d="M30 28c2-14 11-20 20-19 10 1 16 7 17 17-8-5-21-8-37 2z" fill="#17191e"/>
          <path d="M30 29c1 8 2 13 5 18M66 28c0 9-2 15-5 19" stroke="#17191e" stroke-width="3" stroke-linecap="round"/>
          <g class="command-glasses"><rect x="31" y="28" width="15" height="9" rx="3" fill="#05070b" stroke="#606b7a"/><rect x="50" y="28" width="15" height="9" rx="3" fill="#05070b" stroke="#606b7a"/><path d="M46 32h4" stroke="#606b7a"/><path d="M34 30l7-1" stroke="#fff" opacity=".3"/></g>
          <path d="M43 42q5 3 10 0" fill="none" stroke="#704e3c" stroke-width="1.2" stroke-linecap="round"/></g>
        <circle cx="62" cy="58" r="2.2" fill="var(--identity-accent, #79ADFF)"/>
      </g>`);
    const hermes = portrait('hermes', `
      <g class="command-character command-hermes">
        <ellipse cx="48" cy="89" rx="29" ry="5" fill="#B69AFF" opacity=".16"/>
        <path class="command-body" d="M24 91V67c0-13 11-21 24-21s24 8 24 21v24z" fill="color-mix(in srgb, #B69AFF 18%, var(--surface-2, #152038))" stroke="#B69AFF" stroke-width="1.5"/>
        <path d="M36 51l12 14 12-14" fill="#e8e4df" opacity=".92"/>
        <g class="command-arm"><path d="M62 66q12 1 16 10" fill="none" stroke="${skin}" stroke-width="7" stroke-linecap="round"/><rect class="command-prop" x="65" y="57" width="20" height="25" rx="3" transform="rotate(7 75 69)" fill="#171329" stroke="#B69AFF" stroke-width="1.4"/><path d="M70 63h10M70 68h8M70 73h11" stroke="#B69AFF" stroke-width="1"/></g>
        <g class="command-head"><circle cx="48" cy="30" r="19" fill="${skin}" stroke="#5d3c2e" stroke-width="1.4"/>
          <path d="M29 27C31 9 44 7 49 9c8-4 17 7 18 18-5-3-9-7-12-12-7 7-16 10-26 12z" fill="#493025"/>
          <g class="command-glasses"><rect x="31" y="28" width="14" height="9" rx="2" fill="none" stroke="#382329" stroke-width="2"/><rect x="51" y="28" width="14" height="9" rx="2" fill="none" stroke="#382329" stroke-width="2"/><path d="M45 32h6" stroke="#382329" stroke-width="2"/></g>
          <circle cx="38" cy="32" r="1.4" fill="#28202a"/><circle cx="58" cy="32" r="1.4" fill="#28202a"/><path d="M43 42q5 4 11 0" fill="none" stroke="#805743" stroke-width="1.2"/></g>
      </g>`);
    const jev = portrait('jev', `
      <g class="command-character command-jev">
        <ellipse cx="48" cy="89" rx="29" ry="5" fill="#48DDC5" opacity=".16"/>
        <path class="command-body" d="M24 91V67c0-13 11-21 24-21s24 8 24 21v24z" fill="color-mix(in srgb, #48DDC5 13%, var(--surface-2, #152038))" stroke="#48DDC5" stroke-width="1.5"/>
        <path d="M35 51l13 14 13-14" fill="#e8e4df" opacity=".9"/><path d="M48 64v27" stroke="#48DDC5" opacity=".5"/>
        <g class="command-arm"><path d="M34 69q-10 3-14 11" fill="none" stroke="${skin}" stroke-width="7" stroke-linecap="round"/><path class="command-prop" d="M8 62l18 4v22L8 84zM26 66l18-4v22l-18 4z" fill="#0f2022" stroke="#48DDC5" stroke-width="1.4"/><path d="M12 69l10 2M12 74l9 2M30 70l10-2M30 75l9-2" stroke="#48DDC5" stroke-width="1"/></g>
        <g class="command-head"><circle cx="48" cy="30" r="19" fill="${skin}" stroke="#665047" stroke-width="1.4"/>
          <path d="M29 29c-1-13 6-22 16-21 5-6 17 2 21 13 2 5 1 8 1 10-5-8-10-12-17-16-4 7-11 12-21 14z" fill="#d8d6d2" stroke="#8b8b89" stroke-width="1"/>
          <g class="command-glasses"><circle cx="39" cy="32" r="7" fill="none" stroke="#315d5a" stroke-width="2"/><circle cx="58" cy="32" r="7" fill="none" stroke="#315d5a" stroke-width="2"/><path d="M46 32h5" stroke="#315d5a" stroke-width="2"/></g>
          <circle cx="39" cy="32" r="1.4" fill="#243b3a"/><circle cx="58" cy="32" r="1.4" fill="#243b3a"/><path d="M44 42q4 2 9 0" fill="none" stroke="#805743" stroke-width="1.2"/></g>
      </g>`);
    return orchestrator + hermes + jev;
  }

  function neutralBadgeSymbol() {
    return `<symbol id="char-badge-neutral" viewBox="0 0 24 24">
      <polygon points="12,3 20,7.5 20,16.5 12,21 4,16.5 4,7.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/>
      <circle cx="12" cy="12" r="2.6" fill="currentColor"/>
    </symbol>`;
  }

  function has(archetype) {
    return DEFINED.has(String(archetype || ''));
  }

  function sheet() {
    return `<svg class="char-sprite-sheet" id="char-sprite-sheet" aria-hidden="true" focusable="false" width="0" height="0" style="position:absolute;width:0;height:0;overflow:hidden">${defs()}${orbitalDroneSymbol()}${roundedExplorerSymbol()}${geometricSentinelSymbol()}${floatingPrismSymbol()}${compactAssistantSymbol()}${commandCharacterSymbols()}${neutralBadgeSymbol()}</svg>`;
  }

  const SYMBOL_LOOKUP = {
    'orbital-drone': orbitalDroneSymbol,
    'rounded-explorer': roundedExplorerSymbol,
    'geometric-sentinel': geometricSentinelSymbol,
    'floating-prism': floatingPrismSymbol,
    'compact-assistant': compactAssistantSymbol,
    orchestrator: commandCharacterSymbols,
    hermes: commandCharacterSymbols,
    jev: commandCharacterSymbols
  };

  function render(archetype, opts) {
    const id = has(archetype) ? String(archetype) : 'rounded-explorer';
    const flat = !!(opts && opts.flat);
    const targetId = `char-${id}${flat ? '-flat' : ''}`;
    const raw = SYMBOL_LOOKUP[id]();
    const re = new RegExp(`<symbol id="${targetId}"[^>]*>([\\s\\S]*?)<\\/symbol>`);
    const m = raw.match(re);
    const inner = m ? m[1] : '';
    return `<use href="#${targetId}" width="0" height="0" opacity="0" aria-hidden="true"/>${inner}`;
  }

  const api = {
    has,
    sheet,
    render
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.CHARACTER_ART = api;
})(typeof window !== 'undefined' ? window : globalThis);

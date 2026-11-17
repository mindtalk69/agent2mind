/*
 * Capability evidence view components for the architecture map.
 * Pure rendering functions + data lookup (no DOM, no fetch).
 *
 * Exposes globalThis.A2M_CAPABILITY = { workerFor, inspectorHtml, markerFor }.
 *
 * Rules:
 * - Every string through the passed `esc` helper.
 * - At most 4 limitations.
 * - Observed model empty -> "not observed".
 * - No profile -> data-capability="none" block, with "Pick a project …" text when needsProject.
 * - Marker only when configured and observed models differ.
 * - Nothing may imply "verified".
 */
(function (root) {
  'use strict';

  function defaultEsc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function workerFor(snapshot, project, agentId) {
    if (!snapshot || !Array.isArray(snapshot.workers)) return null;
    const projectName = typeof project === 'object' && project !== null ? project.name : project;
    if (!projectName || !agentId) return null;
    return snapshot.workers.find((w) => w && w.project === projectName && w.worker === agentId) || null;
  }

  function markerFor(profile, esc) {
    if (!profile) return '';
    const match = (profile.description && profile.description.modelMatch) || profile.modelMatch;
    if (match !== 'differs') return '';
    const escape = typeof esc === 'function' ? esc : defaultEsc;
    return `<span class="cap-marker" data-cap-marker="differs" title="${escape('Configured and observed models differ')}"><i aria-hidden="true"></i>drift</span>`;
  }

  function inspectorHtml(profile, esc, options) {
    const escape = typeof esc === 'function' ? esc : defaultEsc;
    const { version, needsProject, unavailable } = options || {};

    if (!profile || !profile.description) {
      const msg = needsProject
        ? 'Pick a project on the orchestration map to see worker capability evidence.'
        : unavailable
          ? 'The capability registry has no snapshot yet. It will appear here once a scan is stored.'
          : 'No capability evidence profile for this worker in this project.';
      return `<div class="inspector-block cap-drawer-block" data-capability="none">
  <h4>Capability evidence</h4>
  <p>${escape(msg)}</p>
</div>`;
    }

    const d = profile.description;
    const modelMatch = d.modelMatch || profile.modelMatch || 'unknown';
    const availability = d.availability || 'unknown';
    const observedText = (d.observedModel && String(d.observedModel).trim()) ? escape(d.observedModel) : 'not observed';
    const configuredText = escape(d.configuredModel || 'none');
    const evidenceText = escape(d.evidenceFreshness || 'unknown');
    const suitability = d.suitability || {};
    const testedText = escape(suitability.testedOutcomes || 'none logged');
    const missing = Array.isArray(suitability.missingTools) ? suitability.missingTools : [];
    const limitations = Array.isArray(d.limitations) ? d.limitations.slice(0, 4) : [];
    const userNote = d.userNote ? escape(d.userNote) : '';
    const versionBadge = version ? `<span class="cap-version">${escape(version)}</span>` : '';

    const missingBlock = missing.length > 0
      ? `<div class="cap-row cap-missing" data-cap-missing="${escape(missing.join(', '))}"><span class="cap-lbl">Missing tools:</span> <span class="cap-val">${escape(missing.join(', '))}</span></div>`
      : '';

    const limBlock = limitations.length > 0
      ? `<div class="cap-limits"><span class="cap-lbl">Limitations:</span><ul class="cap-limit-list">${limitations.map((l) => `<li>${escape(l)}</li>`).join('')}</ul></div>`
      : '';

    const noteBlock = userNote
      ? `<div class="cap-row cap-user-note"><span class="cap-lbl">Note:</span> <span class="cap-val">${userNote}</span></div>`
      : '';

    return `<div class="inspector-block cap-drawer-block" data-capability="profile" data-model-match="${escape(modelMatch)}" data-cap-availability="${escape(availability)}">
  <div class="cap-header">
    <h4>Capability evidence</h4>${versionBadge}
  </div>
  <div class="inspector-fields cap-fields">
    <div class="inspector-field">
      <span>configured model</span>
      <b title="${configuredText}">${configuredText}</b>
    </div>
    <div class="inspector-field">
      <span>observed model</span>
      <b title="${observedText}">${observedText}</b>
    </div>
    <div class="inspector-field">
      <span>availability</span>
      <b class="${availability === 'ready' ? 'ok' : availability === 'not ready' ? 'warn' : ''}">${escape(availability)}</b>
    </div>
    <div class="inspector-field">
      <span>model match</span>
      <b class="${modelMatch === 'differs' ? 'warn' : modelMatch === 'same' ? 'ok' : ''}">${escape(modelMatch)}</b>
    </div>
  </div>
  <div class="cap-rows">
    <div class="cap-row"><span class="cap-lbl">Evidence:</span> <span class="cap-val" data-cap-evidence>${evidenceText}</span></div>
    <div class="cap-row"><span class="cap-lbl">Tested outcomes:</span> <span class="cap-val" data-cap-tested>${testedText}</span></div>
    ${missingBlock}
    ${limBlock}
    ${noteBlock}
  </div>
</div>`;
  }

  const api = {
    workerFor,
    inspectorHtml,
    markerFor
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root) root.A2M_CAPABILITY = api;
})(typeof window !== 'undefined' ? window : globalThis);

// Pure helpers for the Projects tab lane-health column (GET /api/projects/audit).
// The endpoint shape mirrors runFleetAudit in audit-schedule.mjs; app.js keeps
// its own copy of the laneHealthCell rule since public/ cannot import src/.

export function projectAuditSummary(report) {
  const lanes = Array.isArray(report && report.lanes) ? report.lanes : [];
  return {
    summary: (report && report.summary) || null,
    lanes: lanes.map((lane) => ({
      agent: lane.agent,
      lane: lane.lane,
      verdict: lane.verdict,
      findings: (Array.isArray(lane.findings) ? lane.findings : [])
        .filter((finding) => finding && finding.severity !== 'info')
        .map(({ code, severity, detail }) => ({ code, severity, detail }))
    }))
  };
}

// A failed runFleetAudit result maps to { error } so the cell can say so.
export function projectAuditEntry(result) {
  if (!result || !result.ok) return { error: (result && result.error) || 'audit failed' };
  return projectAuditSummary(result.report);
}

export function laneHealthCell(summary) {
  const ok = (summary && summary.ok) || 0;
  const stale = (summary && summary.stale) || 0;
  const blocked = (summary && summary.notRoutable) || 0;
  const parts = [];
  if (ok) parts.push(`${ok} ok`);
  if (stale) parts.push(`${stale} stale`);
  if (blocked) parts.push(`${blocked} blocked`);
  return { text: parts.length ? parts.join(' · ') : '—', cls: blocked ? 'bad' : stale ? 'warn' : 'ok' };
}

// Shared cache + in-flight coalescing for GET /api/projects/audit. One
// pending promise at a time: a cold or expired-cache get() awaits it instead
// of starting a second computation. A refresh that arrives while a
// computation started earlier is still running cannot be satisfied by it, so
// exactly one more computation runs right after it settles (at most one is
// ever queued). A compute that throws leaves the cache untouched.
export function createProjectsAuditCache({ compute, ttlMs = 5 * 60e3, now = Date.now }) {
  let hasCache = false;
  let cachedAt = 0;
  let cachedValue;
  let flight = null; // { promise, started }
  let queued = null; // promise of the single post-flight refresh run, if any

  function startCompute() {
    const entry = { started: now() };
    entry.promise = (async () => {
      try {
        const value = await compute();
        cachedAt = now();
        cachedValue = value;
        hasCache = true;
        return value;
      } finally {
        if (flight === entry) flight = null;
      }
    })();
    flight = entry;
    return entry;
  }

  function refreshAfter(entry) {
    if (!queued) {
      const run = () => startCompute().promise;
      queued = entry.promise.then(run, run).then(
        (value) => { queued = null; return value; },
        (error) => { queued = null; throw error; }
      );
    }
    return queued;
  }

  function get({ refresh = false } = {}) {
    const at = now();
    if (!refresh && hasCache && at - cachedAt < ttlMs) return Promise.resolve(cachedValue);
    if (!flight) return startCompute().promise;
    if (!refresh) return flight.promise;
    // A computation that started after the refresh arrived already covers it.
    if (flight.started > at) return flight.promise;
    return refreshAfter(flight);
  }

  return { get };
}

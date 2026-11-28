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

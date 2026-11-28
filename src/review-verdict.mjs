import path from 'node:path';

const VERDICTS = new Set(['accept', 'reject']);
const SEVERITIES = new Set(['blocking', 'should-fix', 'note']);
const SHA_RE = /^[0-9a-f]{7,40}$/i;

export function validateVerdict(obj) {
  const errors = [];
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) {
    return { ok: false, errors: ['verdict must be an object'] };
  }

  if (!VERDICTS.has(obj.verdict)) errors.push('verdict must be accept or reject');
  const reviewerSeparator = typeof obj.reviewer === 'string' ? obj.reviewer.indexOf('/') : -1;
  if (reviewerSeparator <= 0 || !obj.reviewer.slice(reviewerSeparator + 1).trim()
      || !obj.reviewer.slice(0, reviewerSeparator).trim()) {
    errors.push('reviewer must be an agent/model string');
  }
  if (typeof obj.task !== 'string' || !obj.task.trim()) errors.push('task must be a non-empty string');
  for (const field of ['base', 'head']) {
    if (typeof obj[field] !== 'string' || !SHA_RE.test(obj[field])) {
      errors.push(`${field} must be a 7-40 character git SHA`);
    }
  }
  if (!Array.isArray(obj.findings)) {
    errors.push('findings must be an array');
  } else {
    const ids = new Set();
    let hasBlocking = false;
    for (const [index, finding] of obj.findings.entries()) {
      const label = `findings[${index}]`;
      if (!finding || typeof finding !== 'object' || Array.isArray(finding)) {
        errors.push(`${label} must be an object`);
        continue;
      }
      if (typeof finding.id !== 'string' || !finding.id.trim()) {
        errors.push(`${label}.id must be a non-empty string`);
      } else if (ids.has(finding.id)) {
        errors.push(`${label}.id must be unique`);
      } else {
        ids.add(finding.id);
      }
      if (!SEVERITIES.has(finding.severity)) {
        errors.push(`${label}.severity must be blocking, should-fix, or note`);
      } else if (finding.severity === 'blocking') {
        hasBlocking = true;
      }
      if (typeof finding.file !== 'string' || !finding.file || finding.file.startsWith('/') || finding.file.split('/').includes('..')) {
        errors.push(`${label}.file must be a relative path without .. segments`);
      }
      if (finding.line !== null && !Number.isInteger(finding.line)) {
        errors.push(`${label}.line must be an integer or null`);
      }
      if (typeof finding.summary !== 'string' || !finding.summary.trim() || /[\r\n]/.test(finding.summary)) {
        errors.push(`${label}.summary must be a non-empty single line`);
      }
    }
    if (obj.verdict === 'reject' && !hasBlocking) errors.push('reject verdict requires a blocking finding');
    if (obj.verdict === 'accept' && hasBlocking) errors.push('accept verdict cannot have a blocking finding');
  }
  for (const field of ['checks', 'unverified']) {
    if (!Array.isArray(obj[field])) {
      errors.push(`${field} must be an array`);
    } else if (obj[field].some((item) => typeof item !== 'string' || !item.trim())) {
      errors.push(`${field} must contain only non-empty strings`);
    }
  }
  return { ok: errors.length === 0, errors };
}

export function parseVerdict(text) {
  if (typeof text !== 'string') {
    return { ok: false, verdict: null, errors: ['verdict JSON must be a string'] };
  }
  let verdict;
  try {
    verdict = JSON.parse(text);
  } catch (error) {
    return { ok: false, verdict: null, errors: [`invalid JSON: ${error.message}`] };
  }
  const result = validateVerdict(verdict);
  return { ...result, verdict };
}

export function verdictPathFor(reportPath) {
  const { dir, name } = path.parse(reportPath);
  return path.join(dir, `${name}.verdict.json`);
}

export function isCleanAccept(verdict) {
  return Boolean(verdict && verdict.verdict === 'accept'
    && Array.isArray(verdict.findings)
    && !verdict.findings.some((finding) => finding && finding.severity === 'blocking'));
}

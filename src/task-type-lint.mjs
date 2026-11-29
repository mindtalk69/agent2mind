import { TYPES } from './ladder.mjs';

export const FILE_RULES = [
  { type: 'ui', patterns: [/^public\//, /(^|\/)[^/]+\.css$/, /(^|\/)[^/]+\.html$/] },
  { type: 'tests', patterns: [/^test\//, /(^|\/)[^/]+\.test\.[^/]+$/] },
  { type: 'docs', patterns: [/^docs\//, /(^|\/)[^/]+\.md$/] },
  { type: 'migration', patterns: [/^migrations\//] }
];

const KNOWN_TYPES = [...new Set([...TYPES.map((type) => type.id), 'security'])];

function declaredTypes(task) {
  const values = [];
  if (task.taskType !== undefined && task.taskType !== null) values.push(task.taskType);
  if (Array.isArray(task.capabilities)) values.push(...task.capabilities);
  return [...new Set(values.filter((value) => typeof value === 'string' && value.trim().length > 0))];
}

function impliedType(files) {
  if (!files.length || files.some((file) => typeof file !== 'string')) return null;
  const matches = files.map((file) => [...new Set(FILE_RULES
    .filter((rule) => rule.patterns.some((pattern) => pattern.test(file)))
    .map((rule) => rule.type))]);
  if (matches.some((types) => types.length !== 1)) return null;
  return matches.every((types) => types[0] === matches[0][0]) ? matches[0][0] : null;
}

export function lintTaskTypes(tasks) {
  if (!Array.isArray(tasks)) return [];
  const valid = tasks
    .filter((task) => task && typeof task === 'object' && !Array.isArray(task))
    .map((task) => ({
      ...task,
      files: Array.isArray(task.files) ? task.files : []
    }));
  const findings = [];

  for (const task of valid) {
    const declared = declaredTypes(task);
    const unknown = declared.filter((value) => !KNOWN_TYPES.includes(value));
    if (unknown.length) {
      const names = unknown.map((value) => `"${value}"`).join(', ');
      findings.push({
        code: 'task-type-unknown',
        severity: 'blocking',
        detail: `Unknown task type${unknown.length === 1 ? '' : 's'} ${names}; known types: ${KNOWN_TYPES.join(', ')}`,
        taskId: task.id ?? null
      });
    }
    if (declared.includes('review')) continue;
    const implied = impliedType(task.files);
    if (implied && !declared.includes(implied)) {
      findings.push({
        code: 'task-type-mismatch',
        severity: 'advisory',
        detail: `${task.id} touches only ${implied} files but is typed ${declared.join(', ') || '(none)'}`,
        taskId: task.id ?? null
      });
    }
  }

  if (valid.length >= 3 && valid.every((task) => {
    const declared = declaredTypes(task);
    return declared.length === 1 && declared[0] === 'core';
  })) {
    findings.push({
      code: 'task-type-concentration',
      severity: 'advisory',
      detail: 'Classify tasks by their code surface instead of typing every task as core.',
      taskId: null
    });
  }

  return findings;
}

// A project-private dispatcher is a supported route (`bin/agent-project
// --dispatcher`, `runtime.dispatcher`). The shared `/usr/local/bin/agent-dispatch`
// is root-owned, so this module only transforms a copy of it — nothing here
// writes the shared file. The kimi branch mirrors HEADLESS.kimi (`kimi -p
// "$prompt"`) and adds `--auto`, which kimi 2.4.1 documents as "Never Ask mode",
// so an unattended dispatch cannot sit on an approval prompt. An operator can
// override the flags with KIMI_FLAGS.
export const KIMI_BRANCH = '    kimi)     need kimi;     kimi ${KIMI_FLAGS:---auto} -p "$prompt" </dev/null ;;';
export const PATH_MARK = '# agent2mind: shared CLI dir (kimi lives in .agents/bin)';

// Anchors in the current dispatcher. If the shared script is restructured,
// fail loudly instead of writing a half-patched file.
const GOOSE_BRANCH = /^\s*goose\)/;
const RUN_AGENT_FALLBACK = /^\s*\*\)[^\n]*unknown agent/;
const WHITELIST = /case \$agent in .*codex\|opencode.*\)\s*;;/;
const BRANCH = /^\s*kimi\)/;

function insertBranch(lines, branch) {
  const gooseAt = lines.findIndex((l) => GOOSE_BRANCH.test(l));
  if (gooseAt === -1) throw new Error('no `goose)` branch under run_agent() to anchor the kimi branch');
  const fallbackAt = lines.findIndex((l, i) => i > gooseAt && RUN_AGENT_FALLBACK.test(l));
  if (fallbackAt === -1) throw new Error('no `*) die "unknown agent …"` fallback after the goose branch');
  if (!/codex\|opencode/.test(lines[fallbackAt])) throw new Error('the `*)` fallback after goose does not look like run_agent()');

  const whitelistAt = lines.findIndex((l) => WHITELIST.test(l));
  if (whitelistAt === -1) throw new Error('no `case $agent in codex|…|goose)` whitelist in cmd_run()');
  if (!/\|goose\)/.test(lines[whitelistAt])) throw new Error('the cmd_run() whitelist has no `|goose)` entry to extend');

  const out = lines.slice();
  out[whitelistAt] = out[whitelistAt].replace(/\|goose\)/, '|goose|kimi)');
  out[fallbackAt] = out[fallbackAt].replace(/\|goose\)/, '|goose|kimi)');
  out.splice(fallbackAt, 0, branch);
  return { lines: out, whitelist: out[whitelistAt] };
}

// A private copy is often run by the service account, whose PATH does not carry
// the repo's .agents/bin. Prepend it in the copy only, so `need kimi` resolves.
function insertPath(lines, dir) {
  const value = String(dir || '').trim().replace(/\/+$/, '');
  if (!value) return null;
  if (/[\n"]/.test(value)) throw new Error('--path cannot contain a newline or a double quote');
  if (lines.some((l) => l.includes(PATH_MARK))) return null;
  const at = lines[0] && lines[0].startsWith('#!') ? 1 : 0;
  const line = `export PATH="${value}:$PATH"`;
  lines.splice(at, 0, PATH_MARK, line);
  return line;
}

export function patchKimiDispatcher(text, { branch = KIMI_BRANCH, pathPrepend = '' } = {}) {
  const src = String(text == null ? '' : text);
  if (!src.trim()) throw new Error('dispatcher source is empty');
  const lines = src.split('\n');
  const hadBranch = lines.some((l) => BRANCH.test(l));

  const out = hadBranch ? lines.slice() : insertBranch(lines, branch).lines;
  const pathLine = insertPath(out, pathPrepend);
  const changed = !hadBranch || !!pathLine;

  const patched = out.join('\n');
  if (!/^\s*kimi\)/m.test(patched)) throw new Error('kimi branch was not inserted');
  if (!/\|goose\|kimi\)/.test(patched)) throw new Error('cmd_run() whitelist was not extended');
  return {
    text: changed ? patched : src,
    changed,
    already: !changed,
    branch: hadBranch ? undefined : branch,
    pathLine: pathLine || undefined
  };
}

// Cline's CLI takes the prompt as a positional argument, so the flags must come
// first: `cline --yolo --json ${CLINE_FLAGS:-} "$prompt"`.
export const CLINE_BRANCH = '    cline)    need cline;    cline --yolo --json ${CLINE_FLAGS:-} "$prompt" </dev/null ;;';

export function patchClineDispatcher(text, { branch = CLINE_BRANCH, pathPrepend = '' } = {}) {
  const src = String(text == null ? '' : text);
  if (!src.trim()) throw new Error('dispatcher source is empty');
  const lines = src.split('\n');
  const hadBranch = lines.some((l) => /^\s*cline\)/.test(l));
  const out = lines.slice();

  if (!hadBranch) {
    // Prefer inserting after kimi when it exists (current shared file), else goose.
    const anchor = ['kimi', 'goose'].find((id) => out.some((l) => new RegExp('^\\s*' + id + '\\)').test(l)));
    if (!anchor) throw new Error('no kimi) or goose) branch to anchor the cline branch');
    const anchorAt = out.findIndex((l) => new RegExp('^\\s*' + anchor + '\\)').test(l));
    const fallbackAt = out.findIndex((l, i) => i > anchorAt && /^\s*\*\)[^\n]*unknown agent/.test(l));
    if (fallbackAt === -1) throw new Error(`no \`*)\` fallback after the ${anchor}) branch`);
    if (!/codex\|opencode/.test(out[fallbackAt])) throw new Error('the `*)` fallback does not look like run_agent()');

    const whitelistAt = out.findIndex((l) => WHITELIST.test(l));
    if (whitelistAt === -1) throw new Error('no `case $agent in codex|…|goose)` whitelist in cmd_run()');
    const marker = `|${anchor})`;
    if (!out[whitelistAt].includes(marker)) throw new Error(`the cmd_run() whitelist has no \`${marker}\` entry to extend`);

    out[whitelistAt] = out[whitelistAt].replace(marker, `|${anchor}|cline)`);
    out[fallbackAt] = out[fallbackAt].replace(marker, `|${anchor}|cline)`);
    out.splice(fallbackAt, 0, branch);
  }

  const pathLine = insertPath(out, pathPrepend);
  const changed = !hadBranch || !!pathLine;
  const patched = out.join('\n');
  if (!/^\s*cline\)/m.test(patched)) throw new Error('cline branch was not inserted');
  if (!/\|(kimi|goose)\|cline\)/.test(patched)) throw new Error('cmd_run() whitelist was not extended');
  return {
    text: changed ? patched : src,
    changed,
    already: !changed,
    branch: hadBranch ? undefined : branch,
    pathLine: pathLine || undefined
  };
}

export const RUN_TEMPLATE_HEADER = /^[ \t]*run_template\(\)/m;
export const RUN_TEMPLATE = [
  '# agent2mind: an agent without its own branch runs the argv template A2M_RUN_<ID> from env.sh',
  "# (written by agent2mind; word-split, never eval'd). Always returns 0 so set -e never trips on it.",
  'run_template() {',
  '  local id v',
  '  [[ $1 =~ ^[a-z][a-z0-9_-]{1,24}$ ]] || return 0',
  '  id=$(printf %s "$1" | tr \'a-z-\' \'A-Z_\'); v="A2M_RUN_$id"',
  '  printf %s "${!v:-}"; return 0',
  '}'
].join('\n');

const GENERIC_RUN_COMMAND = '       need "${tpl%% *}"; $tpl ${!fv:-} "$prompt" </dev/null ;;';
const NO_GLOB = '       local -; set -f';

export const GENERIC_RUN_AGENT_FALLBACK = [
  '    *) local tpl fv; tpl=$(run_template "$agent")',
  '       [[ -n $tpl ]] || die "unknown agent \'$agent\' (no $agent) branch and no A2M_RUN_ template in env.sh)"',
  '       fv="$(printf %s "$agent" | tr \'a-z-\' \'A-Z_\')_FLAGS"',
  NO_GLOB,
  GENERIC_RUN_COMMAND
].join('\n');

export const GENERIC_CMD_RUN_FALLBACK = '*) [[ -n $(run_template "$agent") ]] || die "unknown agent \'$agent\'";;';
const RUN_AGENT_EXPORT = '  export -f run_agent need die';
const GENERIC_RUN_AGENT_EXPORT = RUN_AGENT_EXPORT + ' run_template';

export function patchGenericDispatcher(text) {
  const src = String(text == null ? '' : text);
  if (!src.trim()) throw new Error('dispatcher source is empty');
  const lines = src.split('\n');
  const hadTemplate = RUN_TEMPLATE_HEADER.test(src);
  const runAgentAt = lines.indexOf('run_agent() {');
  if (runAgentAt === -1) throw new Error('no `run_agent() {` definition to anchor run_template()');
  const runAgentEnd = lines.indexOf('}', runAgentAt + 1);
  const cmdRunAt = lines.indexOf('cmd_run() {');
  const cmdRunEnd = lines.indexOf('}', cmdRunAt + 1);
  const exportAt = lines.findIndex((line, i) => cmdRunAt !== -1 && i > cmdRunAt && i < cmdRunEnd &&
    (line === RUN_AGENT_EXPORT || (hadTemplate && line === GENERIC_RUN_AGENT_EXPORT)));
  if (exportAt === -1) throw new Error('no `export -f run_agent need die` in cmd_run()');
  if (lines[exportAt] === GENERIC_RUN_AGENT_EXPORT) return { text: src, already: true };
  lines[exportAt] = GENERIC_RUN_AGENT_EXPORT;

  // Copies made by the previous generic patch already have the helper and both fallbacks.
  if (hadTemplate) {
    const commandAt = lines.indexOf(GENERIC_RUN_COMMAND, runAgentAt + 1);
    if (commandAt === -1 || commandAt >= runAgentEnd) throw new Error('no generic template command in run_agent()');
    lines.splice(commandAt, 0, NO_GLOB);
    return { text: lines.join('\n'), already: false };
  }

  const fallbackAt = lines.findIndex((line, i) =>
    i > runAgentAt && i < runAgentEnd && /^    \*\) die "unknown agent '\$agent' \(codex\|opencode[^)]*\)" ;;$/.test(line));
  if (fallbackAt === -1) throw new Error('no run_agent() `*) die "unknown agent …"` fallback');

  const whitelistFallback = '*) die "unknown agent \'$agent\'";;';
  const whitelistAt = lines.findIndex((line, i) =>
    i > cmdRunAt && i < cmdRunEnd && WHITELIST.test(line) &&
    line.endsWith(whitelistFallback + ' esac'));
  if (whitelistAt === -1) throw new Error('no cmd_run() whitelist with the expected unknown-agent fallback');

  lines[fallbackAt] = GENERIC_RUN_AGENT_FALLBACK;
  lines[whitelistAt] = lines[whitelistAt].replace(whitelistFallback, GENERIC_CMD_RUN_FALLBACK);
  const helperAt = lines[runAgentAt - 1]?.startsWith('# shellcheck disable=SC2086') ? runAgentAt - 1 : runAgentAt;
  lines.splice(helperAt, 0, RUN_TEMPLATE, '');
  return { text: lines.join('\n'), already: false };
}

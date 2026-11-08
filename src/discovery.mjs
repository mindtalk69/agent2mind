import { AGENTS, DEFAULT_AGENTS, EXCLUDED } from './agents.mjs';
import { which, probeBin } from './scan.mjs';
import { HEADLESS } from './headless.mjs';

// CLIs we are willing to auto-discover. This is deliberately a short, curated
// list, not a scan of every executable on PATH: registering an unknown binary as
// a coding agent would put a stranger on the roster. Kimi, Cline, Freebuff and
// MiniMax Code are included because they are installed locally, but stay
// non-dispatchable until agent-dispatch grows branches for them; Goose has a
// branch, so it is dispatchable — its branch just does not pass GOOSE_FLAGS yet.
export const DISCOVERABLE = [
  ...DEFAULT_AGENTS.map((a) => ({ ...a, dispatchable: true })),
  {
    id: 'kimi', bin: 'kimi', lane: 'review & second opinion', catalog: null,
    flag: '--model', flagVerified: false, headless: HEADLESS.kimi,
    flagNote: 'no verified model flag yet; agent-dispatch has no kimi branch',
    openrouter: 'vendor', orNote: 'Kimi Code CLI — installed, not dispatchable yet',
    dispatchable: false
  },
  {
    id: 'goose', bin: 'goose', lane: 'core implementation', catalog: null,
    flag: '--model', flagVerified: true, headless: HEADLESS.goose,
    flagNote: 'goose run takes --model/--provider; provider and auth still live in ~/.config/goose',
    openrouter: 'vendor',
    orNote: 'Block Goose — provider/model in Goose config; dispatcher branch present, but it runs `goose run -t` without GOOSE_FLAGS',
    dispatchable: true
  },
  {
    id: 'cline', bin: 'cline', lane: 'core implementation', catalog: null,
    flag: '--model', flagVerified: true, headless: HEADLESS.cline,
    flagNote: 'cline --help: -m/--model; provider and auth are configured with cline auth',
    openrouter: 'vendor', orNote: 'Cline — headless `cline --yolo --json`; no Orca id or dispatcher branch',
    dispatchable: false
  },
  {
    id: 'freebuff', bin: 'freebuff', lane: 'core implementation', catalog: null,
    flag: '', flagVerified: false,
    flagNote: 'Freebuff is an interactive TUI; no headless command or model flag yet',
    openrouter: 'vendor', orNote: 'Freebuff — manual TUI; no Orca agent id or dispatcher branch',
    dispatchable: false
  },
  {
    id: 'minimax-code', bin: 'mcode', lane: 'core implementation', catalog: null,
    flag: '--model', flagVerified: false,
    flagNote: 'MiniMax Code needs mcode login/provider setup; agent-dispatch has no mcode branch',
    openrouter: 'vendor', orNote: 'MiniMax Code — install as orca; no dispatcher branch',
    dispatchable: false
  }
];

function candidateOf(k, probe, path) {
  const modelFlag = probe.modelFlag || (k.flag != null ? k.flag : '--model');
  const verified = !!probe.modelFlag;
  return {
    ...k,
    flag: modelFlag,
    flagVerified: verified,
    flagNote: verified
      ? `discovered ${probe.modelFlag}; verify the default model`
      : 'no model flag found; set it up manually',
    source: 'scan',
    addedAt: new Date().toISOString(),
    dispatchable: k.dispatchable !== false,
    found: true,
    path: probe.path || path,
    version: probe.version || null,
    providerLine: probe.providerLine || ''
  };
}

// Only installed agents that are not already in data/agents.json are returned.
// The roster is checked at scan time; removing an agent is not a permanent
// tombstone, so an installed binary can be offered again on a later scan.
export function discoverAgents({ roster = AGENTS, known = DISCOVERABLE, whichFn = which, probeFn = probeBin } = {}) {
  const have = new Set(roster.map((a) => a.id));
  const seenBins = new Set(roster.map((a) => a.bin));
  const out = [];
  for (const k of known) {
    if (!k || EXCLUDED.has(k.id) || have.has(k.id) || seenBins.has(k.bin)) continue;
    const path = whichFn(k.bin);
    if (!path) continue;
    let probe = { found: true, path, modelFlag: null, effortFlag: null, version: null, providerLine: '' };
    try { probe = probeFn(k.bin, k.headless ? { helpArgs: k.headless.helpArgs } : undefined) || probe; } catch {}
    out.push(candidateOf(k, probe, path));
    seenBins.add(k.bin);
  }
  return out;
}

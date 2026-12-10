import { AGENTS, DEFAULT_AGENTS, EXCLUDED } from './agents.mjs';
import { which, probeBin } from './scan.mjs';
import { HEADLESS } from './headless.mjs';

// CLIs we are willing to auto-discover. This is deliberately a short, curated
// list, not a scan of every executable on PATH: registering an unknown binary as
// a coding agent would put a stranger on the roster. Only CLIs that can take a
// headless prompt belong here — an interactive-only TUI (Freebuff) or a CLI with
// no dispatcher contract (MiniMax Code) is not offered at all, so the Fleet never
// shows a candidate it could not run. Kimi and Goose have dispatcher branches;
// Qwen Code and Cline are detected but stay non-dispatchable until one exists.
export const DISCOVERABLE = [
  ...DEFAULT_AGENTS.map((a) => ({ ...a, dispatchable: true })),
  {
    id: 'kimi', bin: 'kimi', lane: 'review & second opinion', catalog: null,
    flag: '--model', flagVerified: false, headless: HEADLESS.kimi,
    flagNote: 'kimi --help: -m/--model; -p/--prompt for headless',
    openrouter: 'vendor', orNote: 'Kimi Code CLI — shared dispatcher branch installed 2026-11-10; no Orca id',
    dispatchable: true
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
    id: 'qwen', bin: 'qwen', lane: 'core implementation', catalog: null, modelsCmd: ['--list-models'],
    flag: '--model', flagVerified: true, headless: HEADLESS.qwen,
    flagNote: 'qwen --help: -m/--model; positional query or -p/--prompt for headless',
    openrouter: 'vendor', orNote: 'Qwen Code CLI — own auth; no Orca id or dispatcher branch',
    dispatchable: false
  },
  {
    id: 'copilot', bin: 'copilot', lane: 'core implementation', catalog: null,
    flag: '--model', flagVerified: true, headless: HEADLESS.copilot,
    flagNote: 'copilot --help: --model; -p/--prompt headless, -s prints only the response',
    openrouter: 'vendor',
    orNote: 'GitHub Copilot CLI — GitHub-account auth (copilot login); plan tiers gate the model catalog; pinned fusion (Free plan = Fusion Standard); re-pin when the plan changes',
    modelsCmd: null,
    dispatchable: false
  },
  {
    id: 'aider', bin: 'aider', lane: 'core implementation', catalog: null,
    flag: '--model', flagVerified: true, headless: HEADLESS.aider,
    flagNote: 'aider --help: --model; --message runs one prompt and exits; provider keys come from the environment (litellm): azure/<deployment> with AZURE_API_KEY, AZURE_API_BASE=https://<resource>.openai.azure.com (bare resource URL, no /openai/v1, not services.ai.azure.com) and AZURE_API_VERSION=2024-12-01-preview',
    openrouter: 'vendor',
    orNote: 'aider-chat — no Orca id; agent-dispatch has an aider branch that passes AIDER_FLAGS before --message',
    dispatchable: true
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

// Known non-interactive contracts for CLIs that need more than top-level --help.
// These are documentation facts, not proof of local auth or a model response.
export const HEADLESS = {
  kilocode: {
    helpArgs: ['run', '--help'],
    required: ['--auto'],
    command: 'kilocode run --auto "$prompt"',
    run: ['kilocode', 'run', '--auto'],
    docs: 'kilo run --help (7.8.40)'
  },
  aider: {
    helpArgs: ['--help'],
    required: ['--message', '--yes-always'],
    command: 'aider --yes-always --no-auto-commits --no-pretty --no-stream --message "$prompt"',
    run: ['aider', '--yes-always', '--no-auto-commits', '--no-pretty', '--no-stream', '--message'],
    docs: 'https://aider.chat/docs/scripting.html'
  },
  goose: {
    helpArgs: ['run', '--help'],
    required: ['-t', '--no-session'],
    command: 'goose run --no-session --quiet -t "$prompt"',
    env: ['GOOSE_MODE=auto', 'GOOSE_CONTEXT_STRATEGY=summarize'],
    docs: 'https://goose-docs.ai/docs/tutorials/headless-goose/'
  },
  kimi: {
    helpArgs: ['--help'],
    required: ['-p', '--prompt'],
    command: 'kimi -p "$prompt"',
    docs: 'https://moonshotai.github.io/kimi-code/'
  },
  cline: {
    helpArgs: ['--help'],
    required: ['--yolo', '--json'],
    command: 'cline --yolo --json "$prompt"',
    // agent-dispatch runs `cline -y $CLINE_FLAGS "$prompt"`; the probe matches it.
    probe: ['cline', '-y', '{flags}', '{prompt}'],
    docs: 'https://docs.cline.bot/usage/cli-overview'
  },
  // Qwen Code 0.26.1: the positional query is one-shot by default; -p/--prompt
  // still works but is deprecated. --approval-mode yolo is the long form of -y.
  qwen: {
    helpArgs: ['--help'],
    required: ['--approval-mode', 'yolo'],
    command: 'qwen --approval-mode yolo "$prompt"',
    docs: 'https://github.com/QwenLM/qwen-code'
  },
  // GitHub Copilot CLI 1.0.115: -p/--prompt is non-interactive; -s prints only
  // the response. --yolo bypasses permission prompts (like qwen/cline). Auth is
  // the GitHub account (copilot login); plan tiers (Free/Pro/Team/Business)
  // decide which models the account can pick. Models list only in /model, so
  // no modelsCmd: the roster never invents a catalog.
  copilot: {
    helpArgs: ['--help'],
    required: ['--yolo'],
    command: 'copilot -sp --yolo "$prompt"',
    probe: ['copilot', '-s', '--yolo', '{flags}', '-p', '{prompt}'],
    docs: 'https://docs.github.com/en/copilot/get-started/cli-quickstart'
  },
  // Three different things, verified against `grok help` on grok 1.0.62:
  //   -p/--single      one-shot prompt, prints the answer and exits  (dispatch uses this)
  //   grok agent …     the ACP server with no interactive UI (stdio / serve / headless
  //                    over the WebSocket relay); it speaks a protocol, it is not a prompt
  //   --agent <NAME>   picks an agent profile; the TUI stays interactive
  grok: {
    helpArgs: ['--help'],
    required: ['-p', '--single', '--output-format'],
    command: 'grok --always-approve -p "$prompt"',
    docs: '~/.grok/docs/user-guide/14-headless-mode.md'
  },
  // pi's -p/--print is a switch: the prompt is positional, so the default
  // [prefix, ...flags, prompt] order works. No run template: dispatch uses
  // agent-dispatch's own pi branch.
  pi: {
    helpArgs: ['--help'],
    probe: ['pi', '-p']
  }
};

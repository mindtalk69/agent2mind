// Known non-interactive contracts for CLIs that need more than top-level --help.
// These are documentation facts, not proof of local auth or a model response.
export const HEADLESS = {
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
    docs: 'https://docs.cline.bot/usage/cli-overview'
  }
};

// Which slash commands the app handles itself. Every other command goes to the
// CLI, and a command the CLI does not offer here gets an answer, never silence.

import type { CommandInfo } from './types.ts'

export type NativeCommand =
  | 'voice' | 'connection' | 'resume' | 'clear' | 'settings' | 'appearance' | 'rules' | 'hooks' | 'memory' | 'mcp' | 'plugins' | 'skills' | 'agents' | 'changes' | 'tasks' | 'plan'
  | 'side' | 'fork' | 'rewind' | 'add-dir' | 'cd' | 'rename' | 'copy' | 'export' | 'stop' | 'exit' | 'model' | 'effort' | 'style' | 'usage' | 'stats' | 'status' | 'help' | 'shortcuts' | 'reload' | 'restart' | 'notifications'

export interface AppCommand {
  name: string
  aliases?: string[]
  action: NativeCommand
  description: string
  hint?: string
  /** With words after it, the CLI knows better what to do. */
  argsToCli?: boolean
}

export const APP_COMMANDS: AppCommand[] = [
  { name: 'voice', action: 'voice', description: 'Dictate a message using Windows speech recognition' },
  { name: 'ssh', action: 'connection', description: 'Open a CLI session on an SSH host' },
  { name: 'wsl', action: 'connection', description: 'Open a CLI session in Windows Subsystem for Linux' },
  { name: 'remote-control', aliases: ['rc'], action: 'connection', description: 'Start Claude Remote Control for a folder' },
  { name: 'resume', aliases: ['continue'], action: 'resume', description: 'Open an earlier chat', hint: '[title]' },
  { name: 'clear', aliases: ['new', 'reset'], action: 'clear', description: 'Start a new chat in this folder; this one stays in the list' },
  { name: 'config', aliases: ['settings'], action: 'settings', description: 'Open the settings' },
  { name: 'theme', action: 'appearance', description: 'Light, dark or like Windows' },
  { name: 'permissions', aliases: ['allowed-tools'], action: 'rules', description: 'See and change what Claude may do without asking' },
  { name: 'hooks', action: 'hooks', description: 'See the hooks that run in this folder' },
  { name: 'memory', action: 'memory', description: 'See and edit instructions and memory' },
  { name: 'mcp', action: 'mcp', description: 'See MCP servers and their state', argsToCli: true },
  { name: 'plugin', aliases: ['plugins', 'marketplace'], action: 'plugins', description: 'Find, install and switch plugins' },
  { name: 'skills', action: 'skills', description: 'See the skills available here' },
  { name: 'agents', action: 'agents', description: 'See the subagents available here' },
  { name: 'diff', action: 'changes', description: 'Open the Changes pane' },
  { name: 'tasks', aliases: ['bashes', 'workflows'], action: 'tasks', description: 'Open the Background tasks pane' },
  { name: 'plan', action: 'plan', description: 'Switch to Plan mode, or open the plan', hint: '[open | what to plan]' },
  { name: 'btw', aliases: ['side'], action: 'side', description: 'Ask a side question that stays out of this chat', hint: '[question]' },
  { name: 'fork', aliases: ['branch'], action: 'fork', description: 'Copy this chat and go on in the copy', hint: '[message]' },
  { name: 'rewind', aliases: ['checkpoint', 'undo'], action: 'rewind', description: 'Go back to an earlier message, with or without the files' },
  { name: 'add-dir', action: 'add-dir', description: 'Give this chat another folder', hint: '[path]' },
  { name: 'cd', action: 'cd', description: 'Go on in another folder', hint: '[path]' },
  { name: 'rename', action: 'rename', description: 'Rename this chat', hint: '[name]' },
  { name: 'copy', action: 'copy', description: 'Copy the last answer', hint: '[n]' },
  { name: 'export', action: 'export', description: 'Save this chat as a file' },
  { name: 'stop', action: 'stop', description: 'Stop the current turn' },
  { name: 'exit', aliases: ['quit'], action: 'exit', description: 'Close this chat' },
  { name: 'model', action: 'model', description: 'Choose the model', hint: '[model]' },
  { name: 'effort', action: 'effort', description: 'Choose how hard the model thinks', hint: '[level]' },
  { name: 'output-style', action: 'style', description: 'Choose how answers are written', argsToCli: true },
  { name: 'cost', aliases: ['stats', 'tokens'], action: 'stats', description: 'Tokens and cost of this chat, per model' },
  { name: 'usage', aliases: ['rate-limit-options'], action: 'usage', description: 'See how much of your limits is used' },
  { name: 'status', action: 'status', description: 'Versions, folder, model and account' },
  { name: 'help', action: 'help', description: 'List all commands' },
  { name: 'shortcuts', aliases: ['keybindings'], action: 'shortcuts', description: 'List the keyboard shortcuts' },
  { name: 'reload-plugins', aliases: ['reload-skills'], action: 'reload', description: 'Load changed plugins and skills into this chat' },
  { name: 'restart', aliases: ['update'], action: 'restart', description: 'Restart the CLI process of this chat' },
  { name: 'notifications', action: 'notifications', description: 'Choose when Windows notifies you' }
]

/** Commands that only mean something in a terminal or on claude.ai, with what to do instead. `first` wins over the CLI's own answer. */
export const ELSEWHERE: Record<string, { text: string; terminal?: string; first?: boolean }> = {
  login: { text: 'MultiCode uses the login Claude Code already has. To renew a login, run “cswap login <number>” in a terminal; to change accounts, use the account menu at the bottom left.', terminal: 'cswap list' },
  logout: { text: 'Signing out is done in a terminal with “claude auth logout”. It also signs out the terminal and every chat here.', terminal: 'claude' },
  'setup-token': { text: 'Long-lived tokens are made in a terminal with “claude setup-token”. MultiCode never handles tokens.', terminal: 'claude setup-token' },
  upgrade: { text: 'Plans are changed on claude.ai, in Settings, Billing.' },
  'usage-credits': { text: 'Usage credits are set on claude.ai, in Settings, Usage.', first: true },
  'extra-usage': { text: 'Usage credits are set on claude.ai, in Settings, Usage.', first: true },
  passes: { text: 'Guest passes are shared from the terminal.', terminal: 'claude' },
  'privacy-settings': { text: 'Privacy settings are on claude.ai, in Settings, Privacy.' },
  access: { text: 'Verification programs are listed in the terminal.', terminal: 'claude' },
  ide: { text: 'This connects a terminal session to an editor. Here, right-click a file and choose Open in.' },
  'terminal-setup': { text: 'This sets up Shift+Enter in terminals. In MultiCode, Shift+Enter already adds a line.' },
  tui: { text: 'This changes how the terminal version draws itself.' },
  'scroll-speed': { text: 'This changes scrolling in the terminal version.' },
  focus: { text: 'This hides details in the terminal version. Here, Ctrl+O changes how much a chat shows.', first: true },
  color: { text: 'This colours the prompt bar of the terminal version. Here, use groups and pins to tell chats apart.', first: true },
  statusline: { text: 'The status line belongs to the terminal version. Here, the row under the message box shows folder, model and context.', terminal: 'claude' },
  vim: { text: 'Vim keys are for the terminal version. The message box here uses the usual Windows keys.' },
  chrome: { text: 'Claude in Chrome is set up from the terminal. MultiCode has its own Browser pane (Ctrl+Shift+B).', terminal: 'claude' },
  desktop: { text: 'You are already in a desktop app. The chat stays in Claude Code’s own files, so the Claude app can open it too.' },
  app: { text: 'You are already in a desktop app.' },
  share: { text: 'Reports to Anthropic are sent from the terminal, where you can see what goes along.', terminal: 'claude' },
  peers: { text: 'Ask Claude which other chats it can see, or look at the sidebar.' },
  teleport: { text: 'Cloud sessions are not part of MultiCode.', terminal: 'claude --teleport' },
  tp: { text: 'Cloud sessions are not part of MultiCode.', terminal: 'claude --teleport' },
  'remote-env': { text: 'Cloud environments are not part of MultiCode.' },
  'web-setup': { text: 'Cloud sessions are not part of MultiCode.' },
  'autofix-pr': { text: 'This starts a cloud session. Here, turn on Auto-fix in the menu of the pull request in the session details.' },
  ultrareview: { text: 'This review runs in the cloud and is billed. Start it from the terminal, or use /code-review here.', terminal: 'claude ultrareview', first: true },
  ultraplan: { text: 'This command was removed. Use Plan mode instead.' },
  'big-bets': { text: 'This starts a cloud session, which MultiCode does not have.' },
  mobile: { text: 'This shows a code for the phone app. MultiCode has no phone app.' },
  ios: { text: 'This shows a code for the phone app. MultiCode has no phone app.' },
  android: { text: 'This shows a code for the phone app. MultiCode has no phone app.' },
  'install-github-app': { text: 'This wizard only works in a terminal.', terminal: 'claude' },
  'install-slack-app': { text: 'This wizard only works in a terminal.', terminal: 'claude' },
  'setup-bedrock': { text: 'This wizard only works in a terminal, and MultiCode uses your Claude login.', terminal: 'claude' },
  'setup-vertex': { text: 'This wizard only works in a terminal, and MultiCode uses your Claude login.', terminal: 'claude' },
  sandbox: { text: 'The sandbox is set in the terminal or in settings.json.', terminal: 'claude' },
  background: { text: 'This frees a terminal. Here every chat goes on when you open another one.' },
  bg: { text: 'This frees a terminal. Here every chat goes on when you open another one.' },
  artifacts: { text: 'Published artifacts are listed on claude.ai.' },
  buddy: { text: 'The virtual pet lives in the Claude app and the terminal.' },
  powerup: { text: 'These lessons run in the terminal.', terminal: 'claude' },
  radio: { text: 'This opens a radio stream from the terminal.', terminal: 'claude' },
  stickers: { text: 'This is a terminal extra.', terminal: 'claude' },
  changelog: { text: 'The release notes of Claude Code are shown in the terminal.', terminal: 'claude' },
  'release-notes': { text: 'The release notes of Claude Code are shown in the terminal.', terminal: 'claude' },
  bug: { text: 'Reports to Anthropic are sent from the terminal, where you can see what goes along.', terminal: 'claude' },
  feedback: { text: 'Reports to Anthropic are sent from the terminal, where you can see what goes along.', terminal: 'claude' },
  heapdump: { text: 'This is a diagnosis of the terminal version.', terminal: 'claude' },
  project: { text: 'Projects on claude.ai are not part of MultiCode.' },
  'pr-comments': { text: 'This command was removed. Ask Claude to look at the comments of the pull request.' },
  design: { text: 'Designs are published on claude.ai, which MultiCode does not do.' },
  'design-login': { text: 'This command was removed from Claude Code.' },
  tags: { text: 'Tags belong to the terminal version. Here, use groups.', terminal: 'claude' },
  'list-agents': { text: 'Ask Claude which other chats it can see, or look at the sidebar.' }
}
/** The CLI lists these, but they are not meant to be typed. */
const INTERNAL = new Set(['workflow-launch-exec'])

const byName = new Map<string, AppCommand>(APP_COMMANDS.flatMap((c) => [c.name, ...(c.aliases ?? [])].map((n) => [n, c] as const)))

export type Route =
  | { to: 'app'; command: AppCommand; args: string }
  | { to: 'elsewhere'; name: string; text: string; terminal?: string }
  | { to: 'cli'; name: string; args: string }
  | { to: 'unknown'; name: string; args: string }

/** Decides about a message that starts with a slash. Undefined when it is no command at all. */
export function routeCommand(text: string, offered: { name: string; aliases?: string[] }[], provider: 'claude' | 'codex' = 'claude'): Route | undefined {
  const match = /^\/([a-zA-Z][\w:.-]*)(?:\s+([\s\S]*))?$/.exec(text.trim())
  if (!match) return undefined
  const name = match[1]!
  const args = (match[2] ?? '').trim()
  const own = byName.get(name.toLowerCase())
  const known = offered.some((c) => c.name === name || c.aliases?.includes(name))
  if (own && !(own.argsToCli && args && known)) return { to: 'app', command: own, args }
  const elsewhere = ELSEWHERE[name.toLowerCase()]
  if (known && !elsewhere?.first) return { to: 'cli', name, args }
  if (elsewhere) return { to: 'elsewhere', name, text: elsewhere.text, ...(elsewhere.terminal ? { terminal: elsewhere.terminal } : {}) }
  if (provider === 'codex' && (name === 'compact' || name === 'review')) return { to: 'cli', name, args }
  return { to: 'unknown', name, args }
}

export interface MenuCommand {
  name: string
  description: string
  hint?: string
  group: 'MultiCode' | 'Claude Code' | 'Skills' | 'Plugins'
}
/** Everything the `/` menu offers: the app's own commands first, then what the CLI reported. */
export function menuCommands(offered: CommandInfo[], provider: 'claude' | 'codex' = 'claude'): MenuCommand[] {
  const own = APP_COMMANDS.filter((c) => provider === 'claude' || !['side', 'rewind', 'agents', 'skills', 'plugins', 'mcp', 'hooks', 'style', 'reload'].includes(c.action))
  const rest = offered.filter((c) => !byName.has(c.name) && !ELSEWHERE[c.name]?.first && !INTERNAL.has(c.name) && !c.name.startsWith('__'))
  return [
    ...own.map((c): MenuCommand => ({ name: c.name, description: c.description, group: 'MultiCode', ...(c.hint ? { hint: c.hint } : {}) })),
    ...rest.map((c): MenuCommand => ({ name: c.name, description: c.description, group: c.source === 'builtin' || c.source === 'app' ? 'Claude Code' : c.source === 'plugin' || c.name.includes(':') ? 'Plugins' : 'Skills', ...(c.hint ? { hint: c.hint } : {}) }))
  ]
}

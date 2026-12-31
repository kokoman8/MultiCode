import { describe, expect, it } from 'vitest'
import { APP_COMMANDS, ELSEWHERE, menuCommands, routeCommand } from '../../src/shared/commands.ts'
import type { CommandInfo } from '../../src/shared/types.ts'

/** Commands and aliases from code.claude.com/docs/en/commands, read on 30 December 2026. */
const DOCUMENTED: Record<string, string[]> = {
  access: [], 'add-dir': [], advisor: [], agents: [], 'artifact-capabilities': [], 'artifact-diagramming': [], artifacts: [], 'auto-mode-setup': [], autocompact: [], 'autofix-pr': [],
  background: ['bg'], batch: [], 'big-bets': [], branch: [], btw: [], buddy: [], bug: ['share'], cd: [], changelog: ['release-notes'], chrome: [], 'claude-api': [], 'claude-approvals': [], 'claude-in-chrome': [],
  clear: ['reset', 'new'], 'code-review': ['review'], color: [], compact: [], config: ['settings'], context: [], copy: [], cost: [], dataviz: [], debug: [], 'deep-research': [], design: [], 'design-login': [], 'design-sync': [],
  desktop: ['app'], diff: [], doctor: ['checkup'], effort: [], 'eval-builder': [], exit: ['quit'], export: [], fast: [], feedback: [], 'fewer-permission-prompts': [], focus: [], fork: [], goal: [], heapdump: [], help: [], hooks: [],
  ide: [], import: [], init: [], insights: [], 'install-github-app': [], 'install-slack-app': [], keybindings: [], 'list-agents': ['peers'], login: [], logout: [], loop: ['proactive'], mcp: [], memory: [], mobile: ['ios', 'android'],
  model: [], motion: [], notifications: [], 'output-style': [], passes: [], permissions: ['allowed-tools'], plan: [], plugin: [], 'plugin-authoring': [], powerup: [], 'pr-comments': [], 'privacy-settings': [], project: [], radio: [],
  'rate-limit-options': [], recap: [], 'reload-plugins': [], 'reload-skills': [], 'remote-control': ['rc'], 'remote-env': [], rename: [], restart: ['update'], resume: ['continue'], rewind: ['checkpoint', 'undo'], run: [], 'run-skill-generator': [],
  sandbox: [], schedule: ['routines'], 'scroll-speed': [], 'security-review': [], 'setup-bedrock': [], 'setup-vertex': [], ship: [], 'ship:review': [], simplify: [], 'skill-doctor': [], skills: [], slides: [], stats: [], status: [], statusline: [],
  steward: ['ship:steward'], stickers: [], stop: [], subtask: [], tags: [], tasks: ['bashes'], 'team-onboarding': [], teleport: ['tp'], 'terminal-setup': [], theme: [], tui: [], ultraplan: [], ultrareview: [], 'update-config': [], upgrade: [],
  usage: [], 'usage-credits': ['extra-usage'], verify: [], vim: [], voice: [], 'web-setup': [], whiteboard: [], 'workflow-authoring': [], workflows: []
}

/** Skills, workflows and commands without a dialog: the CLI answers them itself, and lists them when it starts. */
const BY_CLI = new Set([
  'advisor', 'artifact-capabilities', 'artifact-diagramming', 'auto-mode-setup', 'autocompact', 'batch', 'claude-api', 'claude-approvals', 'claude-in-chrome', 'code-review', 'compact', 'context', 'dataviz', 'debug', 'deep-research',
  'design-sync', 'doctor', 'eval-builder', 'fast', 'fewer-permission-prompts', 'goal', 'import', 'init', 'insights', 'loop', 'motion', 'plugin-authoring', 'recap', 'run', 'run-skill-generator', 'schedule', 'security-review', 'ship', 'ship:review',
  'simplify', 'skill-doctor', 'slides', 'steward', 'subtask', 'team-onboarding', 'update-config', 'verify', 'whiteboard', 'workflow-authoring'
])

const offered: { name: string; aliases?: string[] }[] = Object.entries(DOCUMENTED).filter(([name]) => BY_CLI.has(name)).map(([name, aliases]) => ({ name, aliases }))
const names = Object.entries(DOCUMENTED).flatMap(([name, aliases]) => [name, ...aliases])
const to = (text: string, list = offered): string | undefined => routeCommand(text, list)?.to
const info = (name: string, source: string, more: Partial<CommandInfo> = {}): CommandInfo => ({ name, description: `About ${name}`, source, ...more })

describe('the documented commands', () => {
  it('has the whole list', () => {
    expect(Object.keys(DOCUMENTED).length).toBeGreaterThan(125)
    expect([...BY_CLI].filter((name) => !(name in DOCUMENTED))).toEqual([])
  })

  it.each(names)('/%s gets an answer', (name) => {
    // Without the CLI's list, as in the first seconds, the worst case is a question what to do with it.
    expect(['app', 'elsewhere', 'unknown']).toContain(to(`/${name}`, []))
  })

  it.each(Object.entries(DOCUMENTED).filter(([name]) => !BY_CLI.has(name)).flatMap(([name, aliases]) => [name, ...aliases]))('/%s is not called an unknown command', (name) => {
    expect(['app', 'elsewhere']).toContain(to(`/${name}`))
  })

  it.each(offered.flatMap((c) => [c.name, ...(c.aliases ?? [])]))('/%s goes to the CLI', (name) => {
    expect(to(`/${name}`)).toBe('cli')
    expect(routeCommand(`/${name} one two`, offered)).toEqual({ to: 'cli', name, args: 'one two' })
  })

  it('says what to do instead of every command that lives elsewhere', () => {
    for (const [name, { text }] of Object.entries(ELSEWHERE)) {
      expect(text, name).toMatch(/^[A-Z].{15,}\.$/)
      expect(routeCommand(`/${name}`, [])).toMatchObject({ to: 'elsewhere', name, text })
    }
  })
})

describe('routeCommand', () => {
  it('leaves everything alone that is not a command', () => {
    for (const text of ['', 'hello', '/', '/ help', '//comment', '/usr/bin/env', '/home/me/notes.txt', '/3', 'see /help', '/a/b c']) expect(routeCommand(text, offered), text).toBeUndefined()
  })

  it('takes names with spaces around and in any case, and keeps the words after them', () => {
    expect(routeCommand('  /HELP  ', [])).toMatchObject({ to: 'app', command: { name: 'help' }, args: '' })
    expect(routeCommand('/plan  add a login page\nwith two fields ', [])).toMatchObject({ command: { action: 'plan' }, args: 'add a login page\nwith two fields' })
  })

  it('finds a command by each of its aliases', () => {
    for (const command of APP_COMMANDS) for (const alias of command.aliases ?? []) expect(routeCommand(`/${alias}`, offered), alias).toMatchObject({ to: 'app', command: { name: command.name } })
  })

  it('has no name twice', () => {
    const all = APP_COMMANDS.flatMap((c) => [c.name, ...(c.aliases ?? [])])
    expect(all.filter((n, i) => all.indexOf(n) !== i)).toEqual([])
    expect(all.filter((n) => n in ELSEWHERE)).toEqual([])
  })

  it('handles its own commands itself, also when the CLI offers them', () => {
    expect(to('/usage', [{ name: 'usage' }])).toBe('app')
    expect(to('/model sonnet', [{ name: 'model' }])).toBe('app')
  })

  it('passes /mcp and /output-style on when words follow and the CLI knows them', () => {
    expect(to('/mcp', [{ name: 'mcp' }])).toBe('app')
    expect(to('/mcp reconnect docs', [{ name: 'mcp' }])).toBe('cli')
    expect(to('/output-style concise', [{ name: 'output-style' }])).toBe('cli')
    expect(to('/mcp reconnect docs', [])).toBe('app')
  })

  it('answers a terminal command itself only when the CLI does not', () => {
    expect(routeCommand('/login', [])).toMatchObject({ to: 'elsewhere', terminal: 'cswap list' })
    expect(to('/release-notes', [{ name: 'release-notes' }])).toBe('cli')
    // These would start something billed or only change the terminal.
    for (const name of ['ultrareview', 'usage-credits', 'focus', 'color']) expect(to(`/${name}`, [{ name }]), name).toBe('elsewhere')
  })

  it('sends my own skills and plugin commands to the CLI, and asks about others', () => {
    expect(routeCommand('/tidy:format src', [{ name: 'tidy:format' }])).toEqual({ to: 'cli', name: 'tidy:format', args: 'src' })
    expect(routeCommand('/tidy:other src', [{ name: 'tidy:format' }])).toEqual({ to: 'unknown', name: 'tidy:other', args: 'src' })
  })

  it('knows what ChatGPT can do in a chat', () => {
    expect(routeCommand('/compact', [], 'codex')?.to).toBe('cli')
    expect(routeCommand('/review', [], 'codex')?.to).toBe('cli')
    expect(routeCommand('/compact', [], 'claude')?.to).toBe('unknown')
    expect(routeCommand('/insights', [], 'codex')?.to).toBe('unknown')
  })
})

describe('the menu behind /', () => {
  const list = [info('compact', 'builtin', { hint: '[instructions]' }), info('usage', 'builtin'), info('release-notes', 'project'), info('tidy:format', 'plugin'), info('ultrareview', 'builtin'), info('__debug', 'builtin'), info('workflow-launch-exec', 'builtin'), info('notes', 'user')]

  it('puts its own commands first and sorts the others by where they come from', () => {
    const menu = menuCommands(list)
    expect(menu.slice(0, APP_COMMANDS.length).every((c) => c.group === 'MultiCode')).toBe(true)
    expect(Object.fromEntries(menu.slice(APP_COMMANDS.length).map((c) => [c.name, c.group]))).toEqual({ compact: 'Claude Code', 'release-notes': 'Skills', 'tidy:format': 'Plugins', notes: 'Skills' })
    expect(menu.find((c) => c.name === 'compact')?.hint).toBe('[instructions]')
  })

  it('shows nothing twice, and everything it shows leads somewhere', () => {
    const menu = menuCommands(list)
    expect(new Set(menu.map((c) => c.name)).size).toBe(menu.length)
    for (const c of menu) {
      expect(c.description, c.name).not.toBe('')
      expect(['app', 'cli'], c.name).toContain(routeCommand(`/${c.name}`, list)?.to)
    }
  })

  it('offers ChatGPT only what works there', () => {
    const menu = menuCommands([], 'codex').map((c) => c.name)
    expect(menu).toEqual(expect.arrayContaining(['resume', 'clear', 'model', 'diff', 'export']))
    for (const name of ['btw', 'rewind', 'mcp', 'hooks', 'plugin', 'skills', 'agents']) expect(menu, name).not.toContain(name)
  })
})

// Words for tool calls: one line per call, one line for a whole group.
import { Bell, Bot, Brain, Clock, Eye, FileMinus, FilePlus, FileText, Globe, ListTodo, MessagesSquare, MousePointerClick, PanelRight, PencilLine, Puzzle, Search, SquareTerminal, Wrench, type LucideIcon } from 'lucide-react'
import type { ToolItem } from '../../shared/types.ts'
import { baseName, plural, slashes } from '../lib/util.ts'
import { countsOf } from './Diff.tsx'

export type Family = 'read' | 'search' | 'edit' | 'create' | 'delete' | 'run' | 'web' | 'page' | 'browser' | 'remember' | 'recall' | 'todo' | 'agent' | 'skill' | 'chats' | 'app' | 'tool'

export interface Look {
  icon: LucideIcon
  family: Family
  /** "Read app.ts" and, while it runs, "Reading app.ts". */
  done: string
  doing: string
  /** File the call is about, for a link. */
  file?: string
  line?: number
  /** Name used when a group counts its calls, for example the MCP server. */
  of?: string
}

const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const short = (text: string, max = 90): string => {
  const line = text.trim().split('\n')[0]!.trim()
  return line.length > max || text.trim().includes('\n') ? `${line.slice(0, max)}…` : line
}
const host = (url: string): string => {
  try {
    return new URL(url).host.replace(/^www\./, '')
  } catch {
    return url
  }
}

/** Splits "mcp__server__tool" into its parts. */
export function mcpName(name: string): { server: string; tool: string } | undefined {
  const [, server, tool] = /^mcp__(.+?)__(.+)$/.exec(name) ?? []
  return server && tool ? { server, tool } : undefined
}
const plainServer = (server: string): string => server.replace(/^plugin_/, '').replace(/^claude_ai_/, '').replaceAll('_', ' ')
const plainTool = (tool: string): string => tool.replace(/[_-]+/g, ' ').trim()

const MEMORY = /[\\/]\.claude[\\/]projects[\\/][^\\/]+[\\/]memory[\\/]|[\\/]CLAUDE(\.local)?\.md$/i
export const isMemory = (path: string): boolean => MEMORY.test(path)
const memoryName = (path: string): string => (/CLAUDE(\.local)?\.md$/i.test(path) ? baseName(path) : baseName(path).replace(/\.md$/i, '').replace(/[-_]/g, ' '))

const BROWSER: Record<string, [done: string, doing: string]> = {
  preview_start: ['Started the preview', 'Starting the preview'], preview_stop: ['Stopped the preview', 'Stopping the preview'], preview_list: ['Looked at the dev servers', 'Looking at the dev servers'], preview_logs: ['Read the server log', 'Reading the server log'],
  browser_navigate: ['Opened', 'Opening'], browser_tabs: ['Looked at the open tabs', 'Looking at the open tabs'], browser_read: ['Read the page', 'Reading the page'], browser_find: ['Searched the page', 'Searching the page'], browser_screenshot: ['Took a screenshot', 'Taking a screenshot'],
  browser_click: ['Clicked', 'Clicking'], browser_type: ['Typed', 'Typing'], browser_key: ['Pressed', 'Pressing'], browser_fill: ['Filled in a form', 'Filling in a form'], browser_scroll: ['Scrolled', 'Scrolling'], browser_wait: ['Waited', 'Waiting'],
  browser_eval: ['Ran a script on the page', 'Running a script on the page'], browser_console: ['Read the console', 'Reading the console'], browser_network: ['Read the network requests', 'Reading the network requests'], browser_resize: ['Resized the page', 'Resizing the page']
}
const APP: Record<string, [done: string, doing: string, icon: LucideIcon]> = {
  show_pane: ['Opened a pane', 'Opening a pane', PanelRight], read_terminal: ['Read the terminal', 'Reading the terminal', SquareTerminal], list_chats: ['Looked at other chats', 'Looking at other chats', MessagesSquare], read_chat: ['Read another chat', 'Reading another chat', MessagesSquare],
  rename_chat: ['Renamed a chat', 'Renaming a chat', MessagesSquare], open_chat: ['Opened a chat', 'Opening a chat', MessagesSquare], send_message: ['Sent a message to another chat', 'Sending a message to another chat', MessagesSquare], archive_chat: ['Archived a chat', 'Archiving a chat', MessagesSquare]
}

export function look(tool: Pick<ToolItem, 'name' | 'input' | 'result'>): Look {
  const { name, input } = tool
  const path = str(input['file_path']) || str(input['notebook_path']) || str(input['path'])
  const file = baseName(path)
  switch (name) {
    case 'Read': {
      if (isMemory(path)) return { icon: Brain, family: 'recall', done: `Recalled ${memoryName(path)}`, doing: `Recalling ${memoryName(path)}`, file: path }
      const line = typeof input['offset'] === 'number' ? input['offset'] : undefined
      return { icon: FileText, family: 'read', done: `Read ${file}`, doing: `Reading ${file}`, file: path, ...(line ? { line } : {}) }
    }
    case 'Edit':
    case 'MultiEdit':
    case 'NotebookEdit':
    case 'Write':
    case 'Delete': {
      if (isMemory(path)) return { icon: Brain, family: 'remember', done: `Saved to memory: ${memoryName(path)}`, doing: 'Saving to memory', file: path }
      if (name === 'Delete') return { icon: FileMinus, family: 'delete', done: `Deleted ${file}`, doing: `Deleting ${file}`, file: path }
      const fresh = name === 'Write' && tool.result?.created === true
      return fresh ? { icon: FilePlus, family: 'create', done: `Created ${file}`, doing: `Creating ${file}`, file: path } : { icon: PencilLine, family: 'edit', done: `Edited ${file}`, doing: `${name === 'Write' ? 'Writing' : 'Editing'} ${file}`, file: path }
    }
    case 'Bash':
    case 'PowerShell':
    case 'Shell': {
      const what = str(input['description']) || short(str(input['command']))
      return { icon: SquareTerminal, family: 'run', done: what || 'Ran a command', doing: what || 'Running a command' }
    }
    case 'BashOutput':
    case 'TaskOutput':
      return { icon: SquareTerminal, family: 'run', done: 'Checked a background task', doing: 'Checking a background task' }
    case 'KillShell':
    case 'KillBash':
    case 'TaskStop':
      return { icon: SquareTerminal, family: 'run', done: 'Stopped a background task', doing: 'Stopping a background task' }
    case 'Monitor':
      return { icon: Eye, family: 'run', done: `Watched ${str(input['description']) || 'a process'}`, doing: `Watching ${str(input['description']) || 'a process'}` }
    case 'Grep':
      return { icon: Search, family: 'search', done: `Searched for ${short(str(input['pattern']), 60)}`, doing: `Searching for ${short(str(input['pattern']), 60)}` }
    case 'Glob':
      return { icon: Search, family: 'search', done: `Looked for ${short(str(input['pattern']), 60)}`, doing: `Looking for ${short(str(input['pattern']), 60)}` }
    case 'LS':
      return { icon: Search, family: 'search', done: `Listed ${file || 'the folder'}`, doing: `Listing ${file || 'the folder'}` }
    case 'WebSearch':
      return { icon: Globe, family: 'web', done: `Searched the web for “${short(str(input['query']), 70)}”`, doing: `Searching the web for “${short(str(input['query']), 70)}”` }
    case 'WebFetch':
      return { icon: Globe, family: 'page', done: `Read ${host(str(input['url']))}`, doing: `Reading ${host(str(input['url']))}` }
    case 'TodoWrite':
    case 'TaskCreate':
    case 'TaskUpdate':
    case 'TaskList':
    case 'TaskGet':
      return { icon: ListTodo, family: 'todo', done: 'Updated the task list', doing: 'Updating the task list' }
    case 'Skill': {
      const skill = str(input['skill']) || str(input['command'])
      return { icon: Puzzle, family: 'skill', done: `Used the skill ${skill}`, doing: `Loading the skill ${skill}` }
    }
    case 'ToolSearch':
      return { icon: Wrench, family: 'tool', of: 'tool search', done: 'Loaded tools', doing: 'Loading tools' }
    case 'Agent':
    case 'Task':
      return { icon: Bot, family: 'agent', done: str(input['description']) || 'Subagent', doing: str(input['description']) || 'Subagent' }
    case 'SendMessage':
      return { icon: Bot, family: 'agent', done: `Sent a message to ${str(input['to']) || 'an agent'}`, doing: 'Sending a message' }
    case 'ScheduleWakeup':
    case 'CronCreate':
      return { icon: Clock, family: 'app', done: 'Planned to continue later', doing: 'Planning to continue later' }
    case 'PushNotification':
      return { icon: Bell, family: 'app', done: 'Sent a notification', doing: 'Sending a notification' }
    case 'Permissions':
      return { icon: Wrench, family: 'tool', of: 'permissions', done: 'Asked for more access', doing: 'Asking for more access' }
  }
  const mcp = mcpName(name)
  if (mcp) {
    const own = mcp.server === 'switchboard'
    const browser = BROWSER[mcp.tool]
    if (own && browser) {
      const what = mcp.tool === 'browser_navigate' ? host(str(input['url'])) || str(input['action']) : mcp.tool === 'browser_type' ? `“${short(str(input['text']), 40)}”` : mcp.tool === 'browser_key' ? str(input['keys']) || str(input['key']) : mcp.tool === 'browser_click' ? str(input['element']) || str(input['description']) : ''
      return { icon: mcp.tool === 'browser_click' ? MousePointerClick : Globe, family: 'browser', done: `${browser[0]} ${what}`.trim(), doing: `${browser[1]} ${what}`.trim() }
    }
    const app = own ? APP[mcp.tool] : undefined
    if (app) return { icon: app[2], family: app[2] === MessagesSquare ? 'chats' : 'app', done: app[0], doing: app[1] }
    if (/update_plan$/.test(mcp.tool)) return { icon: ListTodo, family: 'todo', done: 'Updated the task list', doing: 'Updating the task list' }
    const server = plainServer(mcp.server)
    // One tool of the original does many things; its action says which.
    const what = (mcp.tool === 'computer' && str(input['action'])) || mcp.tool
    if (/browser|chrome/i.test(mcp.server)) return { icon: Globe, family: 'browser', done: `Browser: ${plainTool(what)}`, doing: `Browser: ${plainTool(what)}` }
    return { icon: Puzzle, family: 'tool', of: server, done: `${server}: ${plainTool(mcp.tool)}`, doing: `${server}: ${plainTool(mcp.tool)}` }
  }
  return { icon: Wrench, family: 'tool', of: name, done: plainTool(name.replace(/([a-z])([A-Z])/g, '$1 $2')), doing: plainTool(name.replace(/([a-z])([A-Z])/g, '$1 $2')) }
}

const failed = (t: ToolItem): boolean => t.status === 'error' || t.status === 'denied'

export interface GroupLook {
  text: string
  added: number
  removed: number
  failed: number
  running?: ToolItem
}

/** "Read 3 files, ran 2 commands" for calls that are folded together. */
export function describeGroup(tools: ToolItem[]): GroupLook {
  let added = 0
  let removed = 0
  const families = new Map<string, { look: Look; tools: ToolItem[]; files: Set<string> }>()
  for (const tool of tools) {
    const l = look(tool)
    const key = l.family === 'tool' ? `tool:${l.of}` : l.family
    const entry = families.get(key) ?? { look: l, tools: [], files: new Set<string>() }
    entry.tools.push(tool)
    if (l.file) entry.files.add(slashes(l.file).toLowerCase())
    families.set(key, entry)
    if (l.family === 'edit' || l.family === 'create' || l.family === 'delete') {
      const counts = countsOf(tool.result?.patch)
      added += counts.added
      removed += counts.removed
    }
  }
  const running = [...tools].reverse().find((t) => t.status === 'running' || t.status === 'pending' || t.status === 'waiting')
  const parts = [...families.values()].map(({ look: l, tools: list, files }) => {
    const n = list.length
    const count = files.size || n
    switch (l.family) {
      case 'read': return count === 1 ? l.done : `read ${plural(count, 'file')}`
      case 'edit': return count === 1 ? l.done : `edited ${plural(count, 'file')}`
      case 'create': return count === 1 ? l.done : `created ${plural(count, 'file')}`
      case 'delete': return count === 1 ? l.done : `deleted ${plural(count, 'file')}`
      case 'run': return n === 1 ? (families.size === 1 ? l.done : 'ran a command') : `ran ${plural(n, 'command')}`
      case 'search': return n === 1 && families.size === 1 ? l.done : 'searched the code'
      case 'web': return n === 1 && families.size === 1 ? l.done : 'searched the web'
      case 'page': return n === 1 ? l.done : `read ${plural(n, 'web page')}`
      case 'browser': return n === 1 ? l.done : 'used the browser'
      case 'remember': return count === 1 ? l.done : `saved ${plural(count, 'memory', 'memories')}`
      case 'recall': return count === 1 ? l.done : `recalled ${plural(count, 'memory', 'memories')}`
      case 'todo': return 'updated the task list'
      case 'skill': return n === 1 ? l.done : `used ${plural(n, 'skill')}`
      case 'chats': return n === 1 ? l.done : 'worked with other chats'
      case 'agent': return l.done
      case 'app': return n === 1 ? l.done : `used the app ${n} times`
      case 'tool': return n === 1 ? l.done : `used ${l.of} ${n} times`
    }
  })
  const text = parts.map((p, n) => (n === 0 ? p[0]!.toUpperCase() + p.slice(1) : /^(Read|Edited|Created|Deleted|Searched|Looked|Used|Saved|Recalled|Clicked|Took|Opened|Typed|Pressed|Started|Stopped|Listed|Scrolled|Waited|Filled|Ran|Resized|Sent|Renamed|Archived)\b/.test(p) ? p[0]!.toLowerCase() + p.slice(1) : p)).join(', ')
  return { text, added, removed, failed: tools.filter(failed).length, ...(running ? { running } : {}) }
}

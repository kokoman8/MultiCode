// The whole surface between the interface and the main process.
// The preload script only passes names on these two lists, and the main process
// checks every argument again with a schema.
import type {
  Account,
  ChatStats,
  AccountsState,
  Attachment,
  BrowserState,
  Capabilities,
  ChangesInfo,
  CodexState,
  ContextInfo,
  Decision,
  Environment,
  FileEntry,
  Group,
  ImportPreview,
  ImportResult,
  McpServerInfo,
  MemoryFile,
  MemoryProject,
  Notice,
  PatchHunk,
  PermissionMode,
  PluginInfo,
  Provider,
  PullRequestStatus,
  RuleEntry,
  SearchHit,
  SessionRow,
  SessionSnapshot,
  SessionUpdate,
  Settings,
  TerminalInfo,
  TimelineItem,
  ViewMode
} from './types.ts'

export interface AppInfo {
  firstLaunch: boolean
  version: string
  electron: string
  claudeVersion?: string
  claudePath: string
  claudeFound: boolean
  cswapPath: string
  codexVersion?: string
  dataFolder: string
  home: string
  user: string
  testMode: boolean
}

export interface GitInfo {
  repo: boolean
  root?: string
  branch?: string
  branches: string[]
  defaultBranch?: string
  dirty?: boolean
}

export interface NewSession {
  provider: Provider
  cwd?: string
  extraDirs?: string[]
  model?: string
  effort?: string
  ultracode?: boolean
  mode?: PermissionMode
  worktree?: { base?: string }
  environment?: string
  agent?: string
  text: string
  attachments?: Attachment[]
  parentId?: string
  title?: string
}

export interface FileText {
  path: string
  text: string
  mtime: number
  size: number
  readOnly?: string
  binary?: boolean
  image?: string
  truncated?: boolean
}

export interface DiffResult {
  hunks: PatchHunk[]
  binary?: boolean
  tooLarge?: boolean
  added: number
  removed: number
}

export interface HandoffDraft {
  to: Provider
  text: string
  files: string[]
  words: number
  resumes: boolean
}

export interface WorktreeState {
  path: string
  branch: string
  sessionId?: string
  title?: string
  changes: string[]
  commits: number
  exists: boolean
}

export interface EditorInfo {
  id: string
  name: string
}

export interface MemoryOverview {
  folder?: string
  files: MemoryFile[]
  autoFolder?: string
  autoEnabled: boolean
  autoSource?: string
}

export interface HookEntry {
  scope: string
  file: string
  event: string
  matcher?: string
  command: string
}

export interface SkillEntry {
  name: string
  description: string
  source: string
  path?: string
}

export interface MarketplaceInfo {
  name: string
  source: string
}

export interface McpConfigEntry extends McpServerInfo {
  command?: string
}

export interface RewindInfo {
  possible: boolean
  files: string[]
  insertions?: number
  deletions?: number
  error?: string
}

export interface SiteApproval {
  site: string
  at: number
}

export interface Calls {
  'voice.speak': { in: { text: string }; out: void }
  'voice.listen': { in: void; out: string }
  'voice.cancel': { in: void; out: void }
  'app.info': { in: void; out: AppInfo }
  'app.openExternal': { in: { url: string }; out: void }
  'app.theme': { in: { bar: string; symbol: string }; out: void }
  'app.quit': { in: void; out: void }

  'window.open': { in: { sessionId: string; pane?: string }; out: void }
  'window.viewing': { in: { ids: string[]; focused?: string }; out: void }
  'window.dockPane': { in: { sessionId: string; pane: string }; out: void }

  'setup.check': { in: void; out: { claude: string; codex: string; cswap: boolean } }
  'updates.check': { in: void; out: string | null }
  'updates.install': { in: void; out: string }
  'settings.transfer': { in: { action: 'backup' | 'restore' }; out: string }
  'settings.get': { in: void; out: Settings }
  'settings.set': { in: Partial<Settings>; out: Settings }

  'env.list': { in: void; out: Environment[] }
  'env.values': { in: { id: string }; out: Record<string, string> }
  'env.save': { in: { env: Omit<Environment, 'variables'>; values: Record<string, string> }; out: Environment[] }
  'env.delete': { in: { id: string }; out: Environment[] }

  'sessions.list': { in: void; out: { rows: SessionRow[]; groups: Group[]; ready: boolean } }
  'sessions.create': { in: NewSession; out: { id: string } }
  'sessions.open': { in: { id: string }; out: SessionSnapshot }
  'sessions.older': { in: { id: string }; out: { items: TimelineItem[]; children: Record<string, TimelineItem[]>; more: boolean } }
  'sessions.send': { in: { id: string; text: string; attachments?: Attachment[]; from?: 'button' | 'comments'; now?: boolean }; out: void }
  'sessions.stop': { in: { id: string }; out: void }
  'sessions.sendNow': { in: { id: string; uuid: string }; out: void }
  'stats.chat': { in: { id: string }; out: ChatStats }
  'stats.all': { in: void; out: ChatStats }
  'sessions.decide': { in: { id: string; requestId: string; decision: Decision }; out: void }
  'sessions.set': {
    in: { id: string; model?: string; effort?: string; ultracode?: boolean; mode?: PermissionMode; viewMode?: ViewMode }
    out: void
  }
  'sessions.rename': { in: { id: string; title: string }; out: void }
  'sessions.pin': { in: { id: string; pinned: boolean }; out: void }
  'sessions.unread': { in: { id: string; unread: boolean }; out: void }
  'sessions.archive': { in: { id: string; archived: boolean; worktree?: 'keep' | 'discard' }; out: { needsAnswer?: WorktreeState } }
  'sessions.delete': { in: { id: string; transcript: boolean; worktree?: 'keep' | 'discard' }; out: { needsAnswer?: WorktreeState } }
  'sessions.deleteInfo': { in: { id: string }; out: { shared: boolean; open: boolean; bytes: number; scratch?: string } }
  /** With a folder, the copy goes on there. */
  'sessions.fork': { in: { id: string; at?: string; cwd?: string }; out: { id: string } }
  'sessions.group': { in: { id: string; group: string | null }; out: void }
  'sessions.rewind': { in: { id: string; uuid: string; files: boolean; chat: boolean; dryRun?: boolean }; out: RewindInfo }
  'sessions.stopTask': { in: { id: string; taskId: string }; out: void }
  'sessions.background': { in: { id: string; toolUseId?: string }; out: void }
  'sessions.output': { in: { id: string; itemId: string; parent?: string }; out: string }
  'sessions.subagent': { in: { id: string; toolUseId: string }; out: TimelineItem[] }
  'sessions.context': { in: { id: string }; out: ContextInfo | null }
  'sessions.addDir': { in: { id: string; dir: string }; out: void }
  'sessions.removeDir': { in: { id: string; dir: string }; out: void }
  'sessions.export': { in: { id: string; format: 'markdown' | 'text' }; out: string | null }
  'sessions.search': { in: { query: string; limit?: number }; out: { hits: SearchHit[]; indexing?: number } }
  'sessions.checkLock': { in: { id: string }; out: { app: string; pid: number } | null }
  'sessions.side': { in: { id: string }; out: { id: string } }
  'sessions.restart': { in: { id: string }; out: void }
  'sessions.mcp': { in: { id: string; server?: string; action: 'status' | 'reconnect' | 'enable' | 'disable' }; out: McpServerInfo[] }
  'sessions.prompts': { in: { id: string }; out: { uuid: string; text: string; at: number }[] }

  'groups.create': { in: { name: string }; out: Group }
  'groups.rename': { in: { id: string; name: string }; out: void }
  'groups.delete': { in: { id: string }; out: void }
  'groups.collapse': { in: { id: string; collapsed: boolean }; out: void }

  'handoff.preview': { in: { id: string; to: Provider }; out: HandoffDraft }
  'handoff.send': { in: { id: string; to: Provider; text: string; model?: string; effort?: string }; out: void }

  'capabilities.get': { in: { provider: Provider; cwd?: string; refresh?: boolean }; out: Capabilities }

  'files.pickFolder': { in: { title?: string }; out: string | null }
  'files.pickFiles': { in: { from?: string }; out: Attachment[] }
  'files.recent': { in: void; out: { path: string; name: string; at: number }[] }
  'files.list': { in: { sessionId: string; dir?: string }; out: FileEntry[] }
  'files.search': { in: { cwd: string; query: string; limit?: number }; out: { path: string; dir: boolean }[] }
  'files.read': { in: { sessionId: string; path: string }; out: FileText }
  'files.write': { in: { sessionId: string; path: string; text: string; mtime: number; force?: boolean }; out: { mtime?: number; conflict?: boolean } }
  'files.open': { in: { path: string; in: string; line?: number; sessionId?: string }; out: { ok: boolean; message?: string } }
  'files.resolve': { in: { sessionId: string; path: string }; out: { path: string; exists: boolean; dir: boolean } }
  'files.editors': { in: void; out: EditorInfo[] }
  /** A picture the app already shows, such as one dragged out of a chat. */
  'files.attachShown': { in: { src: string }; out: Attachment }
  'files.attach': { in: { name: string; type: string; bytes: Uint8Array }; out: Attachment }
  'files.describe': { in: { paths: string[]; sessionId?: string }; out: Attachment[] }

  'git.info': { in: { cwd: string }; out: GitInfo }
  'changes.list': { in: { id: string; base?: string }; out: ChangesInfo }
  'changes.diff': { in: { id: string; path: string; base?: string }; out: DiffResult }
  'pr.status': { in: { id: string; refresh?: boolean }; out: PullRequestStatus[] }
  'pr.set': { in: { id: string; url: string; autoFix?: boolean; merge?: boolean }; out: { message?: string } }
  'worktrees.list': { in: void; out: WorktreeState[] }
  'worktrees.remove': { in: { path: string; force: boolean }; out: { needsAnswer?: WorktreeState } }

  'term.list': { in: { sessionId: string }; out: TerminalInfo[] }
  'term.open': { in: { sessionId: string; cols: number; rows: number; connection?: import('./types.ts').Connection }; out: TerminalInfo }
  'term.read': { in: { id: string }; out: string }
  'term.write': { in: { id: string; data: string }; out: void }
  'term.resize': { in: { id: string; cols: number; rows: number }; out: void }
  'term.close': { in: { id: string }; out: void }

  'browser.state': { in: { sessionId: string }; out: BrowserState }
  'browser.open': { in: { sessionId: string; url?: string; newTab?: boolean }; out: void }
  'browser.tab': { in: { sessionId: string; tabId: string; action: 'select' | 'close' | 'back' | 'forward' | 'reload' | 'stop' }; out: void }
  'browser.bounds': {
    in: { sessionId: string; rect: { x: number; y: number; width: number; height: number } | null; scale?: number }
    out: void
  }
  'browser.still': { in: { sessionId: string }; out: string | null }
  'browser.server': { in: { sessionId: string; name: string; action: 'start' | 'stop' | 'stop-all' }; out: { message?: string } }
  'browser.logs': { in: { sessionId: string; name: string }; out: string }
  'browser.pick': { in: { sessionId: string; on: boolean }; out: void }
  'browser.options': { in: { sessionId: string; autoVerify?: boolean }; out: void }
  'browser.clear': { in: void; out: void }
  'browser.sites': { in: void; out: SiteApproval[] }
  'browser.revoke': { in: { site: string }; out: SiteApproval[] }

  'accounts.get': { in: void; out: AccountsState }
  'accounts.refresh': { in: void; out: AccountsState }
  'accounts.switch': { in: { number: number }; out: { ok: boolean; message?: string } }
  'accounts.auto': { in: { on: boolean; threshold?: number }; out: AccountsState }
  'codex.get': { in: { refresh?: boolean }; out: CodexState }

  'memory.overview': { in: { cwd?: string }; out: MemoryOverview }
  'memory.projects': { in: void; out: MemoryProject[] }
  'memory.files': { in: { slug: string }; out: MemoryFile[] }
  'memory.read': { in: { path: string }; out: { text: string; mtime: number } }
  'memory.write': { in: { path: string; text: string; mtime?: number }; out: { mtime: number } }
  'memory.delete': { in: { path: string }; out: void }
  'memory.auto': { in: { enabled: boolean }; out: void }

  'import.preview': { in: void; out: ImportPreview }
  'import.run': { in: { ids: string[]; groups: boolean; scratchTo?: string }; out: ImportResult }
  'import.saveReport': { in: { text: string }; out: string | null }

  'plugins.list': { in: { cwd?: string }; out: { plugins: PluginInfo[]; marketplaces: MarketplaceInfo[]; error?: string } }
  'plugins.act': {
    in: { action: 'install' | 'uninstall' | 'enable' | 'disable' | 'update'; id: string; scope?: 'user' | 'project' | 'local'; cwd?: string }
    out: { ok: boolean; message: string }
  }
  'plugins.market': { in: { action: 'add' | 'remove' | 'update'; source: string }; out: { ok: boolean; message: string } }
  'skills.list': { in: { cwd?: string }; out: SkillEntry[] }
  'mcp.list': { in: { cwd?: string }; out: McpConfigEntry[] }
  'mcp.act': {
    in: { action: 'add' | 'remove'; name: string; scope: 'user' | 'project' | 'local'; cwd?: string; url?: string; transport?: 'http' | 'sse'; command?: string; args?: string[]; env?: Record<string, string> }
    out: { ok: boolean; message: string }
  }
  'rules.list': { in: { cwd?: string }; out: RuleEntry[] }
  'rules.edit': { in: { action: 'add' | 'remove'; scope: 'user' | 'project' | 'local'; behavior: 'allow' | 'ask' | 'deny'; rule: string; cwd?: string }; out: RuleEntry[] }
  'hooks.list': { in: { cwd?: string }; out: HookEntry[] }
}

export interface Events {
  session: SessionUpdate
  rows: { rows: SessionRow[]; groups: Group[]; ready: boolean }
  settings: Settings
  accounts: AccountsState
  codex: CodexState
  /** The CLI gave a newer list of models and commands for this folder. */
  capabilities: { cwd: string; home: boolean; caps: Capabilities }
  notice: Notice
  /** Show this chat: a notification was clicked, or Claude asked for it. */
  show: { sessionId: string; how?: 'split' | 'pane'; pane?: string }
  terminal: { id: string; data?: string; exit?: number; sessionId: string }
  terminals: { sessionId: string; list: TerminalInfo[] }
  browser: { sessionId: string; state: BrowserState }
  picked: { sessionId: string; attachment: Attachment }
  pane: { sessionId: string; pane: string; open: boolean }
  menu: { command: string }
  pr: { sessionId: string; list: PullRequestStatus[] }
}

export type CallName = keyof Calls
export type EventName = keyof Events
export type In<K extends CallName> = Calls[K]['in']
export type Out<K extends CallName> = Calls[K]['out']

const calls: Record<CallName, true> = {
  'voice.speak': true, 'voice.listen': true, 'voice.cancel': true,
  'app.info': true, 'app.openExternal': true, 'app.theme': true, 'app.quit': true,
  'window.open': true, 'window.viewing': true, 'window.dockPane': true,
  'setup.check': true, 'updates.check': true, 'updates.install': true, 'settings.transfer': true, 'settings.get': true, 'settings.set': true,
  'env.list': true, 'env.values': true, 'env.save': true, 'env.delete': true,
  'sessions.list': true, 'sessions.create': true, 'sessions.open': true, 'sessions.older': true, 'sessions.send': true,
  'sessions.stop': true, 'sessions.sendNow': true, 'stats.chat': true, 'stats.all': true, 'sessions.decide': true, 'sessions.set': true, 'sessions.rename': true, 'sessions.pin': true,
  'sessions.unread': true, 'sessions.archive': true, 'sessions.delete': true, 'sessions.deleteInfo': true,
  'sessions.fork': true, 'sessions.group': true, 'sessions.rewind': true, 'sessions.stopTask': true,
  'sessions.background': true, 'sessions.output': true, 'sessions.subagent': true, 'sessions.context': true, 'sessions.addDir': true,
  'sessions.removeDir': true, 'sessions.export': true, 'sessions.search': true, 'sessions.checkLock': true,
  'sessions.side': true, 'sessions.restart': true, 'sessions.mcp': true, 'sessions.prompts': true,
  'groups.create': true, 'groups.rename': true, 'groups.delete': true, 'groups.collapse': true,
  'handoff.preview': true, 'handoff.send': true, 'capabilities.get': true,
  'files.pickFolder': true, 'files.pickFiles': true, 'files.recent': true, 'files.list': true, 'files.search': true,
  'files.read': true, 'files.write': true, 'files.open': true, 'files.resolve': true, 'files.editors': true,
  'files.attach': true, 'files.attachShown': true, 'files.describe': true,
  'git.info': true, 'changes.list': true, 'changes.diff': true, 'pr.status': true, 'pr.set': true,
  'worktrees.list': true, 'worktrees.remove': true,
  'term.list': true, 'term.open': true, 'term.read': true, 'term.write': true, 'term.resize': true, 'term.close': true,
  'browser.state': true, 'browser.open': true, 'browser.tab': true, 'browser.bounds': true, 'browser.still': true,
  'browser.server': true, 'browser.logs': true, 'browser.pick': true, 'browser.options': true, 'browser.clear': true,
  'browser.sites': true, 'browser.revoke': true,
  'accounts.get': true, 'accounts.refresh': true, 'accounts.switch': true, 'accounts.auto': true, 'codex.get': true,
  'memory.overview': true, 'memory.projects': true, 'memory.files': true, 'memory.read': true, 'memory.write': true,
  'memory.delete': true, 'memory.auto': true,
  'import.preview': true, 'import.run': true, 'import.saveReport': true,
  'plugins.list': true, 'plugins.act': true, 'plugins.market': true, 'skills.list': true, 'mcp.list': true,
  'mcp.act': true, 'rules.list': true, 'rules.edit': true, 'hooks.list': true
}

const events: Record<EventName, true> = {
  session: true, rows: true, settings: true, accounts: true, codex: true, capabilities: true, notice: true, show: true, terminal: true,
  terminals: true, browser: true, picked: true, pane: true, menu: true, pr: true
}

export const CALL_NAMES = Object.keys(calls) as CallName[]
export const EVENT_NAMES = Object.keys(events) as EventName[]

export interface Bridge {
  call<K extends CallName>(name: K, input: In<K>): Promise<Out<K>>
  on<K extends EventName>(name: K, listener: (payload: Events[K]) => void): () => void
  /** Real path of a dropped file. */
  pathOf(file: File): string
}

export type { Account }

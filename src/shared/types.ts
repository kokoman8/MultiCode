// Types shared by the main process and the interface. No runtime code here.

export type Provider = 'claude' | 'codex'

export type PermissionMode = 'default' | 'acceptEdits' | 'plan' | 'auto' | 'bypassPermissions' | 'dontAsk'

export type SessionStatus = 'idle' | 'starting' | 'running' | 'waiting' | 'error'

export type ViewMode = 'normal' | 'focus' | 'thinking' | 'verbose'

// ---------------------------------------------------------------- timeline

export interface ImageRef {
  src: string
  mediaType: string
  name?: string
}

export interface Attachment {
  kind: 'image' | 'document' | 'file' | 'folder' | 'element'
  name: string
  path?: string
  mediaType?: string
  size?: number
  src?: string
  /** Extra text sent with it, for example the selector of a picked page element. */
  note?: string
}

interface ItemBase {
  id: string
  /** Milliseconds since the epoch. */
  at: number
  /** Tool-use ID of the subagent that produced this item. */
  parent?: string
  provider?: Provider
}

export interface UserItem extends ItemBase {
  type: 'user'
  text: string
  attachments?: Attachment[]
  /** Message ID in the CLI transcript, needed to fork or rewind. */
  uuid?: string
  queued?: boolean
  failed?: string
  /** Set when something other than my typing produced it. */
  from?: { kind: 'session' | 'task' | 'button' | 'comments' | 'handoff'; name?: string; sessionId?: string }
}

export interface TextItem extends ItemBase {
  type: 'text'
  text: string
  streaming?: boolean
  model?: string
  uuid?: string
}

export interface ThinkingItem extends ItemBase {
  type: 'thinking'
  text: string
  streaming?: boolean
}

export type ToolStatus = 'pending' | 'running' | 'waiting' | 'done' | 'error' | 'denied' | 'stopped'

export interface PatchHunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
  lines: string[]
}

export interface ToolResult {
  text: string
  /** Length of the whole text when `text` was cut. */
  fullLength?: number
  images?: ImageRef[]
  /** Small structured facts picked from the tool's own output. */
  patch?: PatchHunk[]
  created?: boolean
  exitCode?: number
  links?: { title: string; url: string }[]
  durationMs?: number
  answers?: Record<string, string>
  files?: FileCard[]
  data?: unknown
}

export interface FileCard {
  path: string
  name: string
  size?: number
  mediaType?: string
  render?: boolean
}

export interface SubagentInfo {
  model?: string
  taskId?: string
  agentType?: string
  description?: string
  status: 'running' | 'completed' | 'failed' | 'stopped'
  summary?: string
  lastTool?: string
  toolUses?: number
  tokens?: number
  durationMs?: number
  background?: boolean
}

export interface ToolItem extends ItemBase {
  type: 'tool'
  name: string
  input: Record<string, unknown>
  /** Raw JSON while the input is still streaming in. */
  partial?: string
  status: ToolStatus
  result?: ToolResult
  endedAt?: number
  elapsed?: number
  progress?: string
  subagent?: SubagentInfo
  uuid?: string
  /** Where the full result sits in the transcript. */
  resultRef?: { session: string; offset: number }
}

export interface NoticeItem extends ItemBase {
  type: 'notice'
  tone: 'info' | 'success' | 'warning' | 'error'
  text: string
  detail?: string
  action?: NoticeAction
}

export type NoticeAction =
  | { kind: 'retry' }
  | { kind: 'open-usage' }
  | { kind: 'open-settings'; page: string }
  | { kind: 'open-terminal'; command?: string }
  | { kind: 'copy'; text: string }
  | { kind: 'restart' }

export interface DividerItem extends ItemBase {
  type: 'divider'
  kind: 'compact' | 'provider' | 'account' | 'chapter' | 'start'
  text: string
  detail?: string
}

export interface CommandItem extends ItemBase {
  type: 'command'
  command: string
  output: string
  failed?: boolean
}

export type TimelineItem = UserItem | TextItem | ThinkingItem | ToolItem | NoticeItem | DividerItem | CommandItem

export type TimelineOp =
  | { op: 'add'; item: TimelineItem }
  | { op: 'patch'; id: string; parent?: string; patch: Record<string, unknown> }
  | { op: 'append'; id: string; parent?: string; text: string }
  | { op: 'remove'; id: string; parent?: string }

// ---------------------------------------------------------------- requests that wait for me

export interface AlwaysOption {
  label: string
  detail?: string
}

export interface PermissionRequest {
  kind: 'permission'
  id: string
  toolUseId: string
  toolName: string
  title: string
  description?: string
  reason?: string
  input: Record<string, unknown>
  /** The change this edit would make. */
  patch?: PatchHunk[]
  /** The same for an edit of several files. */
  files?: { path: string; patch: PatchHunk[] }[]
  /** What "Always allow" can mean here, as the CLI suggested it. */
  always: AlwaysOption[]
  /** Labels between "once" and "always", for example "for this session". */
  session?: boolean
  defaultToNo?: boolean
  agentId?: string
}

export interface QuestionOption {
  label: string
  description?: string
  preview?: string
}

export interface Question {
  question: string
  header?: string
  options: QuestionOption[]
  multiSelect?: boolean
}

export interface QuestionRequest {
  kind: 'question'
  id: string
  toolUseId: string
  questions: Question[]
}

export interface PlanRequest {
  kind: 'plan'
  id: string
  toolUseId: string
  plan: string
}

export interface ElicitationField {
  name: string
  title?: string
  description?: string
  type: 'string' | 'number' | 'boolean' | 'enum'
  options?: string[]
  required?: boolean
  default?: unknown
}

export interface FormRequest {
  kind: 'form'
  id: string
  toolUseId: string
  server: string
  message: string
  url?: string
  fields: ElicitationField[]
}

export type PendingRequest = PermissionRequest | QuestionRequest | PlanRequest | FormRequest

export type Decision =
  | { kind: 'allow'; always?: number; session?: boolean }
  | { kind: 'deny'; message?: string }
  | { kind: 'answers'; answers: Record<string, string>; notes?: Record<string, string> }
  | { kind: 'approve-plan'; mode: PermissionMode; feedback?: string }
  | { kind: 'revise-plan'; message: string }
  | { kind: 'form'; action: 'accept' | 'decline' | 'cancel'; content?: Record<string, unknown> }

// ---------------------------------------------------------------- session state

export interface TodoItem {
  id: string
  text: string
  activeText?: string
  status: 'pending' | 'in_progress' | 'completed'
}

export interface BackgroundTask {
  id: string
  toolUseId?: string
  kind: 'agent' | 'shell' | 'monitor' | 'workflow' | 'other'
  description: string
  status: 'running' | 'completed' | 'failed' | 'stopped' | 'paused'
  agentType?: string
  summary?: string
  lastTool?: string
  tokens?: number
  toolUses?: number
  startedAt: number
  endedAt?: number
  outputFile?: string
}

export interface ContextPart {
  id: string
  name: string
  tokens: number
  kind: 'used' | 'free' | 'buffer' | 'deferred'
  items?: { name: string; detail?: string; tokens: number }[]
}

export interface ContextInfo {
  used: number
  max: number
  percent: number
  compactAt?: number
  autoCompact?: boolean
  model?: string
  parts: ContextPart[]
  memoryFiles?: { path: string; type: string; tokens: number }[]
  at: number
}

export interface McpServerInfo {
  name: string
  status: 'connected' | 'failed' | 'needs-auth' | 'pending' | 'disabled'
  scope?: string
  source?: string
  error?: string
  detail?: string
  tools?: { name: string; description?: string }[]
}

export interface CommandInfo {
  name: string
  description: string
  hint?: string
  aliases?: string[]
  /** `builtin`, `skill`, `plugin`, `project`, `user` or `app`. */
  source: string
}

export interface ModelInfo {
  id: string
  /** Full model name behind an alias. */
  resolved?: string
  name: string
  description: string
  note?: string
  more?: boolean
  isDefault?: boolean
  efforts: { id: string; note?: string }[]
  defaultEffort?: string
  auto?: boolean
  fast?: boolean
}

export interface AgentInfo {
  name: string
  description: string
  model?: string
}

/** What the CLI offers in a folder. */
export interface Capabilities {
  provider: Provider
  models: ModelInfo[]
  commands: CommandInfo[]
  agents: AgentInfo[]
  outputStyles: string[]
  outputStyle?: string
  version?: string
  at: number
}

export interface PlanDoc {
  text: string
  status: 'proposed' | 'approved' | 'revising'
  at: number
}

export interface SessionState {
  status: SessionStatus
  provider: Provider
  model?: string
  effort?: string
  ultracode?: boolean
  mode: PermissionMode
  /** What the working line says. */
  activity?: { label: string; since: number; tokens?: number }
  pending: PendingRequest[]
  todos: TodoItem[]
  background: BackgroundTask[]
  plan?: PlanDoc
  context?: ContextInfo
  suggestion?: string
  mcp?: McpServerInfo[]
  /** Process running right now. */
  live: boolean
  /** Set when another program has this chat open. */
  lockedBy?: { app: string; pid: number; since?: number }
  error?: string
  hasThinking?: boolean
  /** Set after a turn that ended by itself, until the next one starts. */
  waitingForTasks?: boolean
  lastTurn?: { ms: number }
  costUsd?: number
}

export interface PullRequestRef {
  url: string
  number: number
  repo?: string
  title?: string
}

export interface WorktreeInfo {
  path: string
  branch: string
  base: string
  /** The main checkout. */
  root: string
}

export interface SessionMeta {
  id: string
  title: string
  cwd: string
  /** Folder that groups the chat; the main checkout for worktrees. */
  project: string
  createdAt: number
  updatedAt: number
  provider: Provider
  model?: string
  effort?: string
  mode?: PermissionMode
  viewMode?: ViewMode
  pinned?: boolean
  archived?: boolean
  unread?: boolean
  group?: string
  parentId?: string
  branch?: string
  worktree?: WorktreeInfo
  extraDirs?: string[]
  environment?: string
  scratch?: boolean
  imported?: boolean
  prs?: PullRequestRef[]
  size?: number
  /** Only a record so far: nothing was sent yet. */
  draft?: boolean
}

export interface SessionRow extends SessionMeta {
  status: SessionStatus
  waitingFor?: string
}

export interface SessionSnapshot {
  meta: SessionMeta
  state: SessionState
  items: TimelineItem[]
  children: Record<string, TimelineItem[]>
  /** More history before the first item. */
  more: boolean
  seq: number
}

export interface SessionUpdate {
  id: string
  seq: number
  ops?: TimelineOp[]
  state?: Partial<SessionState>
}

export interface Group {
  id: string
  name: string
  collapsed?: boolean
}

// ---------------------------------------------------------------- accounts and usage

export interface UsageLimit {
  key: string
  label: string
  windowMs: number
  pct: number
  resetsAt?: number
  /** Values cswap worked out itself, when it reports them. */
  expectedPct?: number
  exhaustsAt?: number
  lastsToReset?: boolean
  /** When the percentage was measured. */
  measuredAt?: number
}

/** The last reading of a weekly window. */
export interface UsageWeek { end: number; pct: number; at: number }

export interface TokenCount { input: number; cached: number; output: number }

/** What one model used. `input` is without the cache. */
export interface ModelUse {
  model: string
  provider?: Provider
  input: number
  cacheRead: number
  cacheWrite: number
  output: number
  /** Written down by the CLI. */
  recordedUsd: number
  /** Worked out for answers the CLI recorded no cost for. */
  estimatedUsd: number
  /** Some of it has no known price. */
  unpriced?: boolean
}

export interface ChatStats {
  models: ModelUse[]
  chats: number
  /** Bytes of history still to read. */
  left?: number
  error?: string
}

export interface Account {
  number: number
  label: string
  organization?: string
  plan?: string
  active: boolean
  disabled?: boolean
  state: 'ok' | 'expired' | 'unavailable' | 'unknown'
  message?: string
  limits: UsageLimit[]
  /** Weekly windows of the last months, as far as they were read. */
  weeks?: UsageWeek[]
  measuredAt?: number
}

export interface AutoSwitchState {
  running: boolean
  threshold: number
  last?: { at: number; text: string }
  /** Another copy started elsewhere, for example in a terminal. */
  elsewhere?: boolean
  error?: string
}

export interface AccountsState {
  status: 'loading' | 'ok' | 'missing' | 'error'
  message?: string
  accounts: Account[]
  allExhausted?: boolean
  fetchedAt?: number
  switching?: number
  auto: AutoSwitchState
}

export interface CodexState {
  status: 'loading' | 'ok' | 'missing' | 'signed-out' | 'error'
  message?: string
  plan?: string
  limits: UsageLimit[]
  models: ModelInfo[]
  version?: string
  measuredAt?: number
}

// ---------------------------------------------------------------- settings

export interface Environment {
  id: string
  name: string
  folder: string
  extraDirs: string[]
  /** Names only; values stay in the main process. */
  variables: string[]
  model?: string
  effort?: string
  mode?: PermissionMode
  worktree?: boolean
}

export interface Settings {
  checkUpdates?: boolean
  setupSeen?: boolean
  theme: 'system' | 'light' | 'dark'
  uiFont: 'system' | 'dyslexic' | 'mono'
  replyFont: 'sans' | 'serif' | 'mono'
  codeFont: string
  codeTheme: 'auto' | 'github' | 'contrast'
  transcriptWidth: 'narrow' | 'wide' | 'full'
  zoom: number
  motion: 'system' | 'on' | 'off'
  contrast: 'normal' | 'high'
  scrollOnSend: boolean
  singleKeys: boolean
  viewMode: ViewMode
  suggestions: boolean
  allowBypass: boolean
  defaultModel?: string
  defaultEffort?: string
  branchPrefix: string
  worktreeLocation: string
  worktreeByDefault: boolean
  scratchLocation: string
  linksIn: 'ask' | 'pane' | 'external'
  editor?: string
  desktopTools: boolean
  browserTools: boolean
  keepCookies: boolean
  notifications: { finished: boolean; needsMe: boolean; sound: boolean }
  quietHours: { on: boolean; from: string; to: string; days: number[] }
  breakReminder: { on: boolean; minutes: number }
  closeToTray: boolean
  startWithWindows: boolean
  idleMinutes: number
  autoArchive: boolean
  autoSave: boolean
  autoSwitch: { on: boolean; threshold: number }
  codexModel?: string
  codexEffort?: string
}

// ---------------------------------------------------------------- files, git, browser

export interface FileEntry {
  name: string
  path: string
  dir: boolean
  size?: number
}

export interface ChangedFile {
  path: string
  oldPath?: string
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked'
  added: number
  removed: number
  binary?: boolean
}

export interface ChangesInfo {
  /** `git` compares with a commit, `session` lists the edits made in this chat. */
  source: 'git' | 'session' | 'none'
  base?: string
  bases?: string[]
  branch?: string
  files: ChangedFile[]
  added: number
  removed: number
}

export interface DevServer {
  id: string
  name: string
  status: 'stopped' | 'starting' | 'running' | 'failed'
  port?: number
  url?: string
  error?: string
}

export interface BrowserTab {
  id: string
  title: string
  url: string
  loading: boolean
  favicon?: string
  canGoBack: boolean
  canGoForward: boolean
  error?: string
}

export interface BrowserState {
  tabs: BrowserTab[]
  active?: string
  servers: DevServer[]
  configError?: string
  autoVerify: boolean
  /** Claude is acting in the pane. */
  busy?: string
  picking?: boolean
}

export type Connection =
  | { kind: 'ssh' | 'wsl'; destination: string; provider: Provider }
  | { kind: 'remote'; folder: string }

export interface TerminalInfo {
  id: string
  title: string
  cwd: string
  exited?: number
}

export interface CheckRun {
  name: string
  state: 'pending' | 'success' | 'failure' | 'skipped'
  url?: string
}

export interface PullRequestStatus extends PullRequestRef {
  state: 'open' | 'draft' | 'merged' | 'closed'
  checks: CheckRun[]
  review?: string
  mergeable?: string
  autoMerge: boolean
  /** Claude is told about new failures and comments. */
  autoFix?: boolean
  at: number
}

export interface SearchHit {
  sessionId: string
  title: string
  project: string
  snippet: string
  role: 'title' | 'user' | 'assistant'
  at: number
}

export interface MemoryFile {
  path: string
  scope: 'managed' | 'user' | 'project' | 'local' | 'rules' | 'agents' | 'auto' | 'import'
  title: string
  description?: string
  kind?: string
  exists: boolean
  size?: number
  modified?: number
  /** Index file of an auto-memory folder. */
  index?: boolean
}

export interface MemoryProject {
  slug: string
  folder: string
  name: string
  count: number
}

export interface ImportCandidate {
  /** CLI session ID. */
  id: string
  title: string
  folder: string
  project: string
  groupName?: string
  pinned: boolean
  archived: boolean
  model?: string
  mode?: string
  updatedAt: number
  scratch: boolean
  forked?: boolean
  prCount?: number
  scratchFiles?: { path: string; files: number; bytes: number }
  open: boolean
  already: boolean
  problem?: string
}

export interface ImportPreview {
  sources: { path: string; label: string; sessions: number }[]
  shared: { transcripts: number; memoryFolders: number; memoryFiles: number }
  groups: { id: string; name: string; count: number }[]
  candidates: ImportCandidate[]
  problems: { what: string; reason: string }[]
}

export interface ImportResult {
  added: number
  updated: number
  unchanged: number
  copied: { title: string; to: string; files: number }[]
  problems: { what: string; reason: string }[]
}

export interface PluginInfo {
  id: string
  name: string
  marketplace: string
  description?: string
  version?: string
  installed?: { scope: string; enabled: boolean; projectPath?: string }[]
  author?: string
  category?: string
  installs?: number
}

export interface RuleEntry {
  scope: 'user' | 'project' | 'local' | 'managed'
  file: string
  behavior: 'allow' | 'ask' | 'deny'
  rule: string
}

export interface Notice {
  id: string
  tone: 'info' | 'success' | 'warning' | 'error'
  text: string
  detail?: string
  sessionId?: string
  /** Stays until dismissed. */
  sticky?: boolean
}

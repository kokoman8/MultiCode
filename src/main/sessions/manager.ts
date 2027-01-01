// Owns every open chat: its messages, its state, its process and what it waits for.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, stat } from 'node:fs/promises'
import { basename, dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { home } from '../paths.ts'
import { getSessionInfo, renameSession } from '@anthropic-ai/claude-agent-sdk'
import type {
  Attachment,
  Capabilities,
  Decision,
  DividerItem,
  ImageRef,
  NoticeAction,
  PendingRequest,
  PermissionMode,
  PermissionRequest,
  Provider,
  PullRequestRef,
  SessionMeta,
  SessionRow,
  SessionSnapshot,
  SessionState,
  Settings,
  TimelineItem,
  TimelineOp,
  TokenCount,
  ToolItem,
  UsageLimit,
  UserItem
} from '../../shared/types.ts'
import type { Calls, EventName, Events, NewSession, RewindInfo } from '../../shared/ipc.ts'
import { applyOps, emptyTimeline, prepend, type Timeline } from '../../shared/timeline.ts'
import { ClaudeEngine, type ClaudeHost } from '../engine/claude.ts'
import type { Engine, EngineEvents, EngineOptions } from '../engine/types.ts'
import { createWorktree, removeWorktree, worktreeState } from '../services/git.ts'
import type { MediaStore } from '../services/media.ts'
import { mediaTypeOf } from '../services/media-types.ts'
import { cleanTitle, type Catalog, type Entry, type Mark } from './catalog.ts'
import type { Locks } from './locks.ts'
import { OwnLog } from './own-log.ts'
import { HistoryReader, readLineAt, subagentFile, type HistoryPart } from './transcript.ts'
import { shapeResult } from '../engine/tool-results.ts'
import { HANDOFF_CLOSE, HANDOFF_OPEN, type Raw } from '../engine/claude-timeline.ts'

/** Chats without a folder get one here; the folder from before the app was renamed stays in use. */
const scratchHome = (): string => {
  const before = join(home, 'Documents', 'Switchboard')
  return existsSync(before) ? before : join(home, 'Documents', 'MultiCode')
}

export interface ManagerHost {
  dataFolder: string
  settings(): Settings
  /** Variables of a saved environment. */
  trust(folders: string[]): Promise<void>
  variables(environment: string | undefined): Record<string, string>
  emit<K extends EventName>(name: K, payload: Events[K]): void
  /** True while I can see this chat in a focused window. */
  seen(id: string): boolean
  notify(message: { title: string; body: string; sessionId: string; kind: 'finished' | 'needsMe' }): void
  tools(chatId: string): ClaudeHost['tools']
  codex(options: EngineOptions, events: EngineEvents, chatId: string): Engine
  limits(provider: Provider, limits: UsageLimit[]): void
  /** A turn was refused because a limit was reached or a login ran out. */
  refused(provider: Provider, reason: 'limit' | 'login'): void
  capabilities(cwd: string, caps: Capabilities): void
  /** Running costs of a Claude conversation, and running tokens of a Codex one. */
  cost(claudeId: string, models: Record<string, Record<string, unknown>>): void
  codexTokens(chatId: string, model: string, total: TokenCount): void
  trash(path: string): Promise<void>
  turnEnded(chatId: string): void
  closed(chatId: string): void
  /** The Claude app has this conversation on its own list. */
  belongsToOriginal(claudeId: string): Promise<boolean>
}

interface Waiting {
  request: PendingRequest
  answer(decision: Decision): void
}

interface Chat {
  id: string
  turnAt?: number
  deferredFinish?: () => void
  finishTimer?: ReturnType<typeof setTimeout>
  /** I pressed stop before the process was ready. */
  stopSoon?: boolean
  timeline: Timeline
  state: SessionState
  seq: number
  loading?: Promise<void>
  history?: HistoryReader
  more: boolean
  /** Own notes and Codex messages older than what is shown. */
  own: TimelineItem[]
  engine?: Engine
  starting?: Promise<Engine>
  waiting: Map<string, Waiting>
  ops: TimelineOp[]
  patch: Partial<SessionState>
  timer?: NodeJS.Timeout
  active: number
  /** Side chats live in memory only. */
  side?: { of: string; cwd: string; title: string }
  /** IDs of Codex items written to the own log. */
  logged: Set<string>
  /** Login or account changed under a running process. */
  stale?: boolean
}

const FLUSH_MS = 33
const LOCKED = 'This chat is open in '

export class Manager {
  readonly catalog: Catalog
  readonly locks: Locks
  private readonly host: ManagerHost
  private readonly media: MediaStore
  private readonly log: OwnLog
  // A window can retain its transcript after an idle chat is evicted. Leave a
  // sequence gap on recreation so that window requests a fresh snapshot.
  private highestSeq = 0
  private readonly chats = new Map<string, Chat>()
  private rowsTimer: NodeJS.Timeout | undefined
  private readonly sweep: NodeJS.Timeout

  constructor(host: ManagerHost, catalog: Catalog, locks: Locks, media: MediaStore) {
    this.host = host
    this.catalog = catalog
    this.locks = locks
    this.media = media
    this.log = new OwnLog(join(host.dataFolder, 'chats'))
    this.sweep = setInterval(() => this.tidy(), 60_000)
  }

  // ---------------------------------------------------------------- list

  row(meta: SessionMeta): SessionRow {
    const chat = this.chats.get(meta.id)
    const status = chat ? (chat.state.pending.length ? 'waiting' : chat.state.waitingForTasks ? 'running' : chat.state.status) : 'idle'
    const first = chat?.state.pending[0]
    return { ...meta, status, ...(first ? { waitingFor: first.kind === 'question' ? first.questions[0]?.question : first.kind === 'plan' ? 'A plan is ready' : 'title' in first ? first.title : first.message } : {}) }
  }

  rows(): Events['rows'] {
    return { rows: this.catalog.list().map((m) => this.row(m)), groups: this.catalog.groups(), ready: this.catalog.ready }
  }

  /** Sends the list soon; many changes in a row become one message. */
  changed(): void {
    this.rowsTimer ??= setTimeout(() => {
      this.rowsTimer = undefined
      this.host.emit('rows', this.rows())
    }, 120)
  }

  // ---------------------------------------------------------------- opening

  private make(id: string, entry: Entry | undefined, meta: SessionMeta | undefined): Chat {
    const provider = entry?.provider ?? 'claude'
    const choice = entry?.choice?.[provider] ?? {}
    const chat: Chat = {
      id,
      timeline: emptyTimeline(),
      seq: this.highestSeq + 1,
      more: false,
      own: [],
      waiting: new Map(),
      ops: [],
      patch: {},
      active: Date.now(),
      logged: new Set(),
      state: {
        status: 'idle', provider, mode: this.allowed(entry?.mode ?? (meta ? this.catalog.folderMode(meta.project) : undefined) ?? 'default'),
        pending: [], todos: [], background: [], live: false,
        ...(choice.model ? { model: choice.model } : {}),
        ...(choice.effort ? { effort: choice.effort } : {}),
        ...(choice.ultracode ? { ultracode: true } : {})
      }
    }
    this.chats.set(id, chat)
    return chat
  }

  private allowed(mode: PermissionMode): PermissionMode {
    return mode === 'bypassPermissions' && !this.host.settings().allowBypass ? 'default' : mode
  }

  private async load(id: string): Promise<Chat> {
    const known = this.chats.get(id)
    if (known) {
      await known.loading
      return known
    }
    const meta = this.catalog.meta(id)
    if (!meta) throw new Error('This chat no longer exists.')
    const chat = this.make(id, this.catalog.get(id), meta)
    chat.loading = this.readFirst(chat).finally(() => delete chat.loading)
    await chat.loading
    return chat
  }

  private async readFirst(chat: Chat): Promise<void> {
    const entry = this.catalog.get(chat.id)
    const claudeId = entry ? (entry.branch?.from ?? entry.claudeId) : chat.id
    chat.own = [...(entry?.marks ?? []).map(divider), ...(await this.log.read(chat.id))].sort((a, b) => a.at - b.at)
    for (const item of chat.own) chat.logged.add(item.id)
    const parts = await this.parts(entry, chat.id)
    if (parts.length) {
      chat.history = this.reader(parts, entry)
      const page = await chat.history.previous()
      chat.more = page.more
      chat.timeline = { items: page.items, children: page.children }
      const { todos, plan, hasThinking } = page.derived
      if (todos?.some((t) => t.status !== 'completed')) chat.state.todos = todos
      if (plan) chat.state.plan = plan
      if (hasThinking) chat.state.hasThinking = true
      if (chat.state.provider === 'claude') {
        // A chat goes on with the model and mode it had.
        if (!chat.state.model && page.model) chat.state.model = page.model
        if (!entry?.mode && page.mode) chat.state.mode = this.allowed(page.mode as PermissionMode)
      }
    }
    this.mergeOwn(chat, chat.timeline)
    if (claudeId && !entry?.branch && !(!entry?.createdAt && (await this.host.belongsToOriginal(claudeId)))) {
      const lock = await this.locks.holder(claudeId)
      if (lock) chat.state.lockedBy = { app: lock.app, pid: lock.pid, ...(lock.since ? { since: lock.since } : {}) }
    }
  }

  /** Transcripts of a chat, newest first. */
  private async parts(entry: Entry | undefined, id: string): Promise<HistoryPart[]> {
    const ids = entry ? [entry.branch?.from ?? entry.claudeId, entry.earlier] : [id]
    const parts: HistoryPart[] = []
    for (const one of ids) {
      const path = one ? await this.catalog.findFile(one) : undefined
      if (path && !parts.some((p) => p.path === path)) parts.push({ path, id: one! })
    }
    return parts
  }

  private reader(parts: HistoryPart[], entry: Entry | undefined): HistoryReader {
    const from = entry?.branch?.at ?? entry?.rewoundTo
    return new HistoryReader(parts, { imageUrl: (id, offset, index) => this.media.transcriptImage(id, offset, index), ...(from ? { from } : {}) })
  }

  /** Puts own items between the CLI's, by time. */
  private mergeOwn(chat: Chat, page: Timeline): void {
    const from = chat.more && page.items[0] ? page.items[0].at : -Infinity
    const mine = chat.own.filter((i) => i.at >= from)
    chat.own = chat.own.filter((i) => i.at < from)
    if (mine.length === 0) return
    for (const item of mine.filter((i) => i.parent)) (page.children[item.parent!] ??= []).push(item)
    const merged = [...page.items, ...mine.filter((i) => !i.parent)].map((item, order) => ({ item, order }))
    merged.sort((a, b) => a.item.at - b.item.at || a.order - b.order)
    page.items = merged.map((m) => m.item)
  }

  async open(id: string): Promise<SessionSnapshot> {
    const chat = await this.load(id)
    this.flush(chat)
    return { meta: this.metaOf(chat), state: chat.state, items: chat.timeline.items, children: chat.timeline.children, more: chat.more, seq: chat.seq }
  }

  private metaOf(chat: Chat): SessionMeta {
    if (chat.side) return { id: chat.id, title: chat.side.title, cwd: chat.side.cwd, project: chat.side.cwd, createdAt: chat.active, updatedAt: chat.active, provider: 'claude', parentId: chat.side.of }
    const meta = this.catalog.meta(chat.id)
    if (!meta) throw new Error('This chat no longer exists.')
    return meta
  }

  async older(id: string): Promise<{ items: TimelineItem[]; children: Record<string, TimelineItem[]>; more: boolean }> {
    const chat = await this.load(id)
    if (!chat.history || !chat.more) return { items: [], children: {}, more: false }
    const page = await chat.history.previous()
    chat.more = page.more
    const merged: Timeline = { items: page.items, children: page.children }
    this.mergeOwn(chat, merged)
    chat.timeline = prepend(chat.timeline, merged)
    return { ...merged, more: chat.more }
  }

  /** Forgets chats nobody looks at, and ends processes that have been idle for long. */
  private tidy(): void {
    const idle = this.host.settings().idleMinutes * 60_000
    for (const chat of this.chats.values()) {
      const quiet = Date.now() - chat.active
      const busy = chat.state.status === 'running' || chat.state.status === 'starting' || chat.state.pending.length > 0 || chat.state.background.some((t) => t.status === 'running')
      if (busy || this.host.seen(chat.id)) continue
      if (chat.engine && idle > 0 && quiet > idle) void this.release(chat)
      else if (!chat.engine && !chat.starting && quiet > 10 * 60_000 && !chat.side) this.chats.delete(chat.id)
    }
  }

  // ---------------------------------------------------------------- updates to the interface

  private push(chat: Chat, ops?: TimelineOp[], state?: Partial<SessionState>): void {
    if (ops?.length) {
      chat.timeline = applyOps(chat.timeline, ops)
      for (const op of ops) {
        const last = chat.ops[chat.ops.length - 1]
        if (op.op === 'append' && last?.op === 'append' && last.id === op.id) chat.ops[chat.ops.length - 1] = { ...last, text: last.text + op.text }
        else chat.ops.push(op)
      }
    }
    if (state) {
      if (state.live === false) this.cancelFinish(chat)
      const before = `${chat.state.status}${chat.state.pending.length}`
      Object.assign(chat.state, state)
      Object.assign(chat.patch, state)
      if (before !== `${chat.state.status}${chat.state.pending.length}`) this.changed()
    }
    chat.timer ??= setTimeout(() => this.flush(chat), FLUSH_MS)
  }

  private flush(chat: Chat): void {
    if (chat.timer) clearTimeout(chat.timer)
    delete chat.timer
    // A chat that was let go says nothing more; its window reads the new copy.
    if (this.chats.get(chat.id) !== chat || (chat.ops.length === 0 && Object.keys(chat.patch).length === 0)) return
    const { ops, patch } = chat
    chat.ops = []
    chat.patch = {}
    chat.seq++
    this.highestSeq = Math.max(this.highestSeq, chat.seq)
    this.host.emit('session', { id: chat.id, seq: chat.seq, ...(ops.length ? { ops } : {}), ...(Object.keys(patch).length ? { state: patch } : {}) })
  }

  private note(chat: Chat, tone: 'info' | 'success' | 'warning' | 'error', text: string, extra: { detail?: string; action?: NoticeAction } = {}): void {
    this.push(chat, [{ op: 'add', item: { type: 'notice', id: randomUUID(), at: Date.now(), tone, text, ...extra } }])
  }

  /** Marks something in the chat that no transcript knows about. */
  mark(id: string, mark: Omit<Mark, 'at'>): void {
    const full: Mark = { ...mark, at: Date.now() }
    this.catalog.change(id, (e) => (e.marks = [...(e.marks ?? []), full].slice(-200)))
    const chat = this.chats.get(id)
    if (chat) this.push(chat, [{ op: 'add', item: divider(full) }])
  }

  /** Chats with a process right now. */
  live(): string[] {
    return [...this.chats.values()].filter((c) => c.engine).map((c) => c.id)
  }

  provider(id: string): Provider {
    return this.chats.get(id)?.state.provider ?? this.catalog.get(id)?.provider ?? 'claude'
  }

  // ---------------------------------------------------------------- the process of a chat

  private events(chat: Chat, provider: Provider): EngineEvents {
    const mine = (): boolean => chat.state.provider === provider
    return {
      ops: (ops) => {
        chat.active = Date.now()
        this.push(chat, provider === 'claude' ? ops : ops.map((op) => (op.op === 'add' ? { ...op, item: { ...op.item, provider } } : op)))
        this.findPullRequests(chat, ops)
      },
      state: (patch) => {
        chat.active = Date.now()
        if (!mine()) return
        if (patch.mode && patch.mode !== chat.state.mode && !chat.side) this.catalog.change(chat.id, (e) => (e.mode = patch.mode!))
        this.push(chat, undefined, patch)
        if (patch.background && chat.deferredFinish) {
          clearTimeout(chat.finishTimer)
          // The CLI can send task completion just before its automatic follow-up.
          if (!patch.background.some(t => t.status === 'running')) {
            chat.finishTimer = setTimeout(() => {
              const finish = chat.deferredFinish
              this.cancelFinish(chat)
              if (this.chats.get(chat.id) === chat && mine()) finish?.()
            }, 2000)
          }
        }
      },
      ask: (request, signal) => this.ask(chat, request, signal),
      nativeId: (id) => {
        if (chat.side) return
        const entry = this.catalog.entry(chat.id)
        if (provider === 'codex') {
          if (entry.codexId !== id) this.catalog.change(chat.id, (e) => (e.codexId = id))
        } else if (entry.claudeId !== id || entry.branch) {
          this.catalog.change(chat.id, (e) => {
            e.claudeId = id
            if (!e.branch) return
            e.earlier = e.branch.from
            delete e.branch
          })
        }
      },
      consumed: (uuids) => this.consumed(chat, uuids),
      turnStarted: () => {
        if (!chat.deferredFinish) chat.turnAt = Date.now()
        this.cancelFinish(chat)
        this.push(chat, undefined, { lastTurn: undefined })
        this.changed()
      },
      turnEnded: (result) => void this.turnEnded(chat, provider, result),
      limits: (limits) => this.host.limits(provider, limits),
      tokens: (total) => !chat.side && this.host.codexTokens(chat.id, chat.state.model ?? 'ChatGPT', total),
      capabilities: (caps) => this.host.capabilities(this.metaOf(chat).cwd, caps),
      closed: (error) => {
        delete chat.engine
        for (const waiting of chat.waiting.values()) waiting.answer({ kind: 'deny' })
        this.push(chat, undefined, { live: false, status: error ? 'error' : 'idle', activity: undefined, pending: [], ...(error ? { error } : {}) })
        if (error) this.note(chat, 'error', 'The connection to this chat ended unexpectedly. Your messages are saved.', { detail: error, action: { kind: 'restart' } })
        this.changed()
      }
    }
  }

  private async engine(chat: Chat): Promise<Engine> {
    if (chat.stale && chat.engine && chat.state.status !== 'running') await this.release(chat)
    if (chat.engine) return chat.engine
    chat.starting ??= this.startEngine(chat).finally(() => delete chat.starting)
    return chat.starting
  }

  // Codex message IDs belong to the combined UI timeline, never to Claude's
  // transcript. Older builds saved them as resumeSessionAt after a rewind.
  private async claudeBoundary(entry: Entry, at: string): Promise<string | undefined> {
    const own = (await this.log.read(entry.id)).find(i => i.provider === 'codex' && (i.id === at || ('uuid' in i && i.uuid === at)))
    if (!own && !at.startsWith('msg_')) return at
    if (!own) throw new Error('Cannot locate this Codex message. Choose another rewind point.')
    const parts = await this.parts(entry, entry.id)
    if (!parts.length) return undefined
    // Only the active Claude transcript can supply a valid native resume ID.
    const reader = this.reader(parts.slice(0, 1), undefined)
    for (;;) {
      const page = await reader.previous()
      const previous = page.items.findLast(i => i.at <= own.at && 'uuid' in i && i.uuid)
      if (previous && 'uuid' in previous) return previous.uuid
      if (!page.more) return undefined
    }
  }

  private async startEngine(chat: Chat): Promise<Engine> {
    const entry = chat.side ? undefined : this.catalog.entry(chat.id)
    const meta = this.metaOf(chat)
    const provider = chat.state.provider
    if (!meta.cwd) throw new Error('MultiCode could not find out which folder this chat belongs to. Fork the chat into its folder to go on.')
    if (!(await stat(meta.cwd).catch(() => undefined))?.isDirectory()) throw new Error(`The folder ${meta.cwd} is not there any more. Put it back, or fork the chat into another folder.`)
    await this.host.trust([...(entry?.scratch ? [] : [meta.cwd]), ...(entry?.worktree ? [entry.worktree.root] : []), ...(entry?.extraDirs ?? [])])
    if (provider === 'claude' && entry?.claudeId && !entry.branch) {
      // A chat of the Claude app goes on as a copy here, so nothing changes over there.
      if (!entry.createdAt && (await this.host.belongsToOriginal(entry.claudeId))) this.catalog.change(chat.id, (e) => (e.branch = { from: e.claudeId!, ...(e.rewoundTo ? { at: e.rewoundTo } : {}) }))
      else await this.requireFree(chat, entry.claudeId)
    }

    const settings = this.host.settings()
    const file = entry?.claudeId && !entry.branch ? await this.catalog.findFile(entry.claudeId) : undefined
    const options: EngineOptions = {
      cwd: meta.cwd,
      extraDirs: entry?.extraDirs ?? [],
      mode: chat.state.mode,
      env: this.host.variables(entry?.environment),
      allowBypass: settings.allowBypass,
      suggestions: settings.suggestions,
      ...(entry?.worktree ? { configRoot: entry.worktree.root } : {}),
      ...(chat.state.model ? { model: chat.state.model } : {}),
      ...(chat.state.effort ? { effort: chat.state.effort } : {}),
      ...(chat.state.ultracode ? { ultracode: true } : {}),
      ...(entry?.named && entry.title ? { title: entry.title } : {})
    }
    let engine: Engine
    if (provider === 'codex') {
      if (entry?.codexId) options.resume = { id: entry.codexId }
      engine = this.host.codex(options, this.events(chat, 'codex'), chat.id)
    } else {
      const saved = entry?.branch?.at ?? entry?.rewoundTo
      const boundary = entry && saved ? await this.claudeBoundary(entry, saved) : undefined
      if (saved && !boundary) {
        options.newId = randomUUID()
        this.note(chat, 'info', 'This rewind predates the first Claude message. Claude starts with fresh context. Earlier Codex messages are not sent automatically.')
      } else if (chat.side) {
        options.sideChat = true
        const of = this.catalog.entry(chat.side.of)
        const parent = of.branch?.from ?? of.claudeId ?? chat.side.of
        if (await this.catalog.findFile(parent)) options.resume = { id: parent, fork: true }
      } else if (entry?.branch) {
        options.resume = { id: entry.branch.from, fork: true, ...(boundary ? { at: boundary } : {}) }
        options.newId = randomUUID()
      } else if (file && entry?.claudeId) options.resume = { id: entry.claudeId, ...(boundary ? { at: boundary } : {}) }
      else options.newId = entry?.claudeId ?? randomUUID()
      engine = this.claude(options, chat)
    }
    if (chat.state.status !== 'running') this.push(chat, undefined, { status: 'starting', error: undefined })
    try {
      await engine.start()
    } catch (error) {
      await engine.dispose().catch(() => {})
      this.push(chat, undefined, { status: 'error', activity: undefined, live: false })
      throw error
    }
    chat.engine = engine
    chat.active = Date.now()
    delete chat.stale
    return engine
  }

  private claude(options: EngineOptions, chat: Chat): Engine {
    const tools = this.host.tools(chat.id)
    return new ClaudeEngine(options, this.events(chat, 'claude'), {
      keepImage: (type, data): ImageRef => this.media.keep(type, data),
      process: (pid, running) => {
        if (running) this.locks.own.add(pid)
        else this.locks.own.delete(pid)
      },
      ...(tools ? { tools } : {})
    })
  }

  /** Two programs writing to one transcript would mix it up. */
  private async requireFree(chat: Chat, claudeId: string): Promise<void> {
    const lock = await this.locks.holder(claudeId)
    this.push(chat, undefined, { lockedBy: lock ? { app: lock.app, pid: lock.pid, ...(lock.since ? { since: lock.since } : {}) } : undefined })
    if (lock) throw new Error(`${LOCKED}${lock.app}. Close it there first, or fork the chat to go on here.`)
  }

  async checkLock(id: string): Promise<{ app: string; pid: number } | null> {
    const entry = this.catalog.get(id)
    const claudeId = entry?.claudeId ?? id
    const lock = entry?.branch || (!entry?.createdAt && (await this.host.belongsToOriginal(claudeId))) ? undefined : await this.locks.holder(claudeId)
    const chat = this.chats.get(id)
    if (chat && Boolean(chat.state.lockedBy) !== Boolean(lock)) {
      this.push(chat, undefined, { lockedBy: lock ? { app: lock.app, pid: lock.pid } : undefined })
      // The other program may have added messages in the meantime.
      if (!lock && !chat.engine) {
        this.chats.delete(id)
        this.host.emit('show', { sessionId: id })
      }
    }
    return lock ? { app: lock.app, pid: lock.pid } : null
  }

  private async release(chat: Chat): Promise<void> {
    const engine = chat.engine
    delete chat.engine
    for (const waiting of chat.waiting.values()) waiting.answer({ kind: 'deny' })
    await engine?.dispose()
    this.push(chat, undefined, { live: false, status: chat.state.status === 'error' ? 'error' : 'idle', activity: undefined, suggestion: undefined, background: chat.state.background.filter((t) => t.status !== 'running') })
  }

  async restart(id: string): Promise<void> {
    const chat = await this.load(id)
    await this.release(chat)
    this.push(chat, undefined, { status: 'idle', error: undefined })
    await this.engine(chat)
  }

  /** The account changed: running turns go on, the next one gets a fresh process if needed. */
  accountChanged(label: string): void {
    for (const chat of this.chats.values()) {
      if (chat.side || chat.state.provider !== 'claude' || !chat.engine) continue
      this.mark(chat.id, { kind: 'account', text: `Continues on ${label}` })
    }
  }

  async stopAll(): Promise<void> {
    clearInterval(this.sweep)
    await Promise.all([...this.chats.values()].map((c) => c.engine?.dispose().catch(() => {})))
  }

  // ---------------------------------------------------------------- asking me

  private ask(chat: Chat, request: PendingRequest, signal: AbortSignal): Promise<Decision> {
    return new Promise((resolve, reject) => {
      const tool = this.toolFor(chat, request.toolUseId)
      const finish = (): void => {
        chat.waiting.delete(request.id)
        signal.removeEventListener('abort', aborted)
        this.push(chat, undefined, { pending: chat.state.pending.filter((p) => p.id !== request.id) })
      }
      const aborted = (): void => {
        finish()
        reject(new Error('The request was withdrawn.'))
      }
      if (signal.aborted) return reject(new Error('The request was withdrawn.'))
      signal.addEventListener('abort', aborted)
      chat.waiting.set(request.id, {
        request,
        answer: (decision) => {
          finish()
          if (tool) this.push(chat, [{ op: 'patch', id: tool.id, patch: { status: decision.kind === 'deny' ? 'denied' : 'running' }, ...(tool.parent ? { parent: tool.parent } : {}) }])
          resolve(decision)
        }
      })
      if (tool) this.push(chat, [{ op: 'patch', id: tool.id, patch: { status: 'waiting' }, ...(tool.parent ? { parent: tool.parent } : {}) }])
      this.push(chat, undefined, { pending: [...chat.state.pending, request] })
      if (!this.host.seen(chat.id)) {
        const title = this.metaOf(chat).title
        const body = request.kind === 'question' ? (request.questions[0]?.question ?? 'Claude has a question') : request.kind === 'plan' ? 'A plan is ready for you' : request.kind === 'form' ? request.message : request.title
        this.host.notify({ title, body, sessionId: chat.id, kind: 'needsMe' })
      }
    })
  }

  /** A question the app itself has while Claude works, for example about a web site. */
  async askMe(id: string, request: Omit<PermissionRequest, 'kind' | 'id'>): Promise<Decision> {
    const chat = await this.load(id)
    return this.ask(chat, { ...request, kind: 'permission', id: randomUUID() }, new AbortController().signal)
  }

  mode(id: string): PermissionMode {
    return this.chats.get(id)?.state.mode ?? 'default'
  }

  private toolFor(chat: Chat, toolUseId: string): ToolItem | undefined {
    if (!toolUseId) return undefined
    for (const list of [chat.timeline.items, ...Object.values(chat.timeline.children)]) {
      for (let i = list.length - 1; i >= 0; i--) if (list[i]!.id === toolUseId) return list[i] as ToolItem
    }
    return undefined
  }

  async decide(id: string, requestId: string, decision: Decision): Promise<void> {
    const chat = await this.load(id)
    const waiting = chat.waiting.get(requestId)
    if (!waiting) throw new Error('This request is no longer open.')
    if (decision.kind === 'approve-plan') {
      const mode = this.allowed(decision.mode)
      this.rememberMode(chat, mode)
      decision = { ...decision, mode }
    }
    waiting.answer(decision)
  }

  // ---------------------------------------------------------------- what I do

  async create(input: NewSession): Promise<string> {
    const id = randomUUID()
    const settings = this.host.settings()
    await this.host.trust([...(input.cwd ? [input.cwd] : []), ...(input.extraDirs ?? [])])
    const cwd = input.cwd ?? (await this.scratchFolder(id))
    const title = input.title ?? cleanTitle(input.text)
    const now = Date.now()
    this.catalog.add({
      id, provider: input.provider, cwd, createdAt: now, updatedAt: now, title,
      ...(input.title ? { named: true } : {}),
      ...(input.provider === 'claude' ? { claudeId: id } : {}),
      ...(input.cwd ? {} : { scratch: true }),
      ...(input.extraDirs?.length ? { extraDirs: input.extraDirs } : {}),
      ...(input.environment ? { environment: input.environment } : {}),
      ...(input.parentId ? { parentId: input.parentId } : {}),
      mode: this.allowed(input.mode ?? 'default'),
      choice: { [input.provider]: { ...(input.model ? { model: input.model } : {}), ...(input.effort ? { effort: input.effort } : {}), ...(input.ultracode ? { ultracode: true } : {}) } }
    })
    if (input.cwd) {
      this.catalog.useFolder(input.cwd)
      if (input.mode) this.catalog.rememberMode(input.cwd, input.mode)
    }
    const chat = this.make(id, this.catalog.get(id), this.catalog.meta(id))
    this.changed()

    if (input.worktree && input.cwd) {
      // Making a worktree can take a while, so the chat opens first and shows it.
      this.push(chat, undefined, { status: 'starting', activity: { label: 'Creating a worktree', since: now } })
      const root = input.cwd
      void (async () => {
        try {
          const worktree = await createWorktree({ cwd: root, prefix: settings.branchPrefix, location: settings.worktreeLocation, name: title, ...(input.worktree?.base ? { base: input.worktree.base } : {}) })
          const inside = root.toLowerCase().startsWith(worktree.root.toLowerCase()) ? root.slice(worktree.root.length) : ''
          this.catalog.change(id, (e) => {
            e.worktree = worktree
            e.cwd = join(worktree.path, inside)
          })
          this.changed()
          this.push(chat, undefined, { status: 'idle', activity: undefined })
          await this.send(id, input.text, input.attachments)
        } catch (error) {
          this.push(chat, undefined, { status: 'error', activity: undefined })
          this.note(chat, 'error', (error as Error).message)
        }
      })()
    } else void this.send(id, input.text, input.attachments).catch(() => {})
    return id
  }

  private async scratchFolder(id: string): Promise<string> {
    const base = this.host.settings().scratchLocation || scratchHome()
    const folder = join(base, `${new Date().toISOString().slice(0, 10)} ${id.slice(0, 8)}`)
    await mkdir(folder, { recursive: true })
    return folder
  }

  async send(id: string, text: string, attachments: Attachment[] = [], from?: UserItem['from'], now = false): Promise<void> {
    const chat = await this.load(id)
    const uuid = randomUUID()
    const queued = chat.state.status === 'running'
    delete chat.stopSoon
    chat.active = Date.now()
    const item: UserItem = {
      type: 'user', id: uuid, uuid, at: Date.now(), text,
      ...(attachments.length ? { attachments } : {}),
      ...(queued ? { queued } : {}),
      ...(from ? { from } : {}),
      ...(chat.state.provider === 'codex' ? { provider: 'codex' as const } : {})
    }
    this.push(chat, [{ op: 'add', item }], { suggestion: undefined, error: undefined, ...(chat.engine || queued ? {} : { status: 'starting' }) })
    if (!chat.side) {
      this.catalog.change(id, (e) => {
        e.updatedAt = Date.now()
        // A rewound chat branches off with this message.
        if (!e.title) e.title = cleanTitle(text)
      })
      this.changed()
    }
    try {
      const engine = await this.engine(chat)
      if (chat.stopSoon) {
        delete chat.stopSoon
        return this.push(chat, [{ op: 'patch', id: uuid, patch: { failed: 'Stopped before it was sent', queued: undefined } }], { status: 'idle', activity: undefined })
      }
      await engine.send({ uuid, text: onTheWire(text, from, engine.provider), attachments })
      if (!chat.side && this.catalog.get(id)?.rewoundTo) this.catalog.change(id, (e) => delete e.rewoundTo)
      if (queued && now) await this.sendNow(id, uuid)
    } catch (error) {
      const message = (error as Error).message
      this.push(chat, [{ op: 'patch', id: uuid, patch: { failed: message, queued: undefined } }], chat.state.status === 'starting' ? { status: 'idle' } : undefined)
      this.note(chat, 'error', message, message.startsWith(LOCKED) ? {} : { action: { kind: 'restart' } })
      throw error
    }
  }

  private consumed(chat: Chat, uuids: string[]): void {
    const ops: TimelineOp[] = []
    for (const uuid of uuids) {
      const item = chat.timeline.items.find((i) => i.id === uuid)
      if (item?.type !== 'user' || !item.queued) continue
      const { queued: _, ...rest } = item
      // It moves to where Claude read it.
      ops.push({ op: 'remove', id: uuid }, { op: 'add', item: { ...rest, at: Date.now() } })
    }
    if (ops.length) this.push(chat, ops)
  }

  private cancelFinish(chat: Chat): void {
    clearTimeout(chat.finishTimer)
    delete chat.finishTimer
    delete chat.deferredFinish
    if (chat.state.waitingForTasks) {
      this.push(chat, undefined, { waitingForTasks: false })
      this.changed()
    }
  }

  private async turnEnded(chat: Chat, provider: Provider, result: Parameters<EngineEvents['turnEnded']>[0]): Promise<void> {
    chat.active = Date.now()
    if (provider === 'codex') await this.saveOwn(chat)
    if (result.costUsd !== undefined) this.push(chat, undefined, { costUsd: result.costUsd })
    if (result.models && !chat.side) this.host.cost(this.catalog.get(chat.id)?.claudeId ?? chat.id, result.models)
    // Record usage per CLI result, but only finish the chat after its work settles.
    if (result.ok && !result.stopped && chat.state.background.some(t => t.status === 'running')) {
      chat.deferredFinish = () => this.finishTurn(chat, provider, result)
      this.push(chat, undefined, { waitingForTasks: true })
      this.changed()
      return
    }
    this.finishTurn(chat, provider, result)
  }

  private finishTurn(chat: Chat, provider: Provider, result: Parameters<EngineEvents['turnEnded']>[0]): void {
    if (result.ok && !result.stopped && chat.turnAt) this.push(chat, undefined, { lastTurn: { ms: Date.now() - chat.turnAt } })
    const last = [...chat.timeline.items].reverse().find((i) => i.type === 'text' || i.type === 'notice')
    if (result.error) {
      const shown = last?.type === 'notice' && last.tone === 'error' ? `${last.text} ${last.detail ?? ''}` : ''
      const whole = `${result.error} ${shown}`
      if (!shown) this.note(chat, 'error', result.error, { action: { kind: 'retry' } })
      if (/usage limit|hit your limit|rate_limit|limit reached/i.test(whole)) this.host.refused(provider, 'limit')
      else if (/authentication|oauth|not logged in|\/login|401/i.test(whole)) {
        this.host.refused(provider, 'login')
        chat.stale = true
      }
      this.push(chat, undefined, { status: 'error', error: result.error })
    }
    if (chat.side) return
    const seen = this.host.seen(chat.id)
    this.catalog.change(chat.id, (e) => {
      e.updatedAt = Date.now()
      if (!seen) e.unread = true
    })
    if (!seen && !result.stopped) {
      const text = last && 'text' in last ? last.text.replace(/[*_`#>]/g, '').replace(/\s+/g, ' ').trim() : ''
      this.host.notify({ title: this.metaOf(chat).title, body: result.ok ? text.slice(0, 160) || 'Finished' : `Stopped with an error: ${(result.error ?? '').slice(0, 120)}`, sessionId: chat.id, kind: 'finished' })
    }
    this.changed()
    this.host.turnEnded(chat.id)
    void this.refreshContext(chat)
    if (provider === 'claude') void this.refreshInfo(chat.id)
  }

  private async refreshContext(chat: Chat): Promise<void> {
    const context = await chat.engine?.context().catch(() => null)
    if (context) this.push(chat, undefined, { context })
  }

  /** The CLI names chats by itself; pick that name up. */
  private async refreshInfo(id: string): Promise<void> {
    const claudeId = this.catalog.get(id)?.claudeId ?? id
    const info = await getSessionInfo(claudeId).catch(() => undefined)
    if (!info) return
    this.catalog.note(info)
    await this.catalog.findFile(claudeId)
    this.changed()
  }

  /** Codex keeps no transcript MultiCode could page through, so it writes its own. */
  private async saveOwn(chat: Chat): Promise<void> {
    const fresh = [...chat.timeline.items, ...Object.values(chat.timeline.children).flat()].filter((i) => i.provider === 'codex' && !chat.logged.has(i.id) && !(i.type === 'user' && i.queued))
    for (const item of fresh) chat.logged.add(item.id)
    await this.log.append(chat.id, fresh)
  }

  /** Ends the current step, so a message that waits for it is read now. */
  async sendNow(id: string, uuid: string): Promise<void> {
    const chat = await this.load(id)
    const item = chat.timeline.items.find((i) => i.id === uuid)
    // It was read in the meantime: stopping now would cut off its own answer.
    if (item?.type !== 'user' || !item.queued) return
    await chat.engine?.stop()
  }

  async stop(id: string): Promise<void> {
    const chat = await this.load(id)
    if (chat.state.status === 'starting') chat.stopSoon = true
    else await chat.engine?.stop()
  }

  private rememberMode(chat: Chat, mode: PermissionMode): void {
    if (chat.side) return
    this.catalog.change(chat.id, (e) => (e.mode = mode))
    const meta = this.catalog.meta(chat.id)
    if (meta && !meta.scratch) this.catalog.rememberMode(meta.project, mode)
  }

  async set(input: Calls['sessions.set']['in']): Promise<void> {
    const chat = await this.load(input.id)
    const change: Parameters<Engine['set']>[0] = {}
    if (input.mode) {
      if (input.mode === 'bypassPermissions' && !this.host.settings().allowBypass) throw new Error('Bypass permissions is switched off. You can turn it on in Settings, Code.')
      change.mode = input.mode
      this.rememberMode(chat, input.mode)
    }
    if (input.model !== undefined) change.model = input.model
    if (input.effort !== undefined) change.effort = input.effort
    if (input.ultracode !== undefined) change.ultracode = input.ultracode
    if (!chat.side) {
      this.catalog.change(input.id, (e) => {
        if (input.viewMode) e.viewMode = input.viewMode
        const provider = chat.state.provider
        const choice = { ...e.choice?.[provider] }
        if (input.model !== undefined) choice.model = input.model
        if (input.effort !== undefined) choice.effort = input.effort
        if (input.ultracode !== undefined) choice.ultracode = input.ultracode
        e.choice = { ...e.choice, [provider]: choice }
      })
    }
    this.push(chat, undefined, change)
    if (chat.engine) await chat.engine.set(change)
    this.changed()
  }

  async rename(id: string, title: string): Promise<void> {
    const name = title.trim()
    if (!name) return
    const entry = this.catalog.change(id, (e) => {
      e.title = name
      e.named = true
    })
    this.changed()
    // Also in the transcript, so the name shows in the terminal. Not while another program writes to it.
    if (entry.claudeId && this.catalog.file(entry.claudeId) && !entry.imported && !(await this.locks.holder(entry.claudeId))) await renameSession(entry.claudeId, name).catch(() => {})
  }

  flag(id: string, change: (entry: Entry) => void): void {
    this.catalog.change(id, change)
    this.changed()
  }

  /** A new chat with the same history. The CLI writes its copy when the first message is sent. */
  async fork(id: string, at?: string, cwd?: string): Promise<string> {
    const meta = this.catalog.meta(id)
    if (!meta) throw new Error('This chat no longer exists.')
    if (cwd && !(await stat(cwd).catch(() => undefined))?.isDirectory()) throw new Error(`There is no folder at ${cwd}.`)
    const source = structuredClone(this.catalog.entry(id))
    const now = Date.now()
    const fresh: Entry = {
      id: randomUUID(), provider: source.provider, title: cwd ? meta.title : `${meta.title} (fork)`, named: true, createdAt: now, updatedAt: now, cwd: cwd ?? meta.cwd,
      ...(source.extraDirs ? { extraDirs: source.extraDirs } : {}), ...(source.environment ? { environment: source.environment } : {}), ...(source.choice ? { choice: source.choice } : {}),
      ...(source.mode ? { mode: source.mode } : {}), ...(source.viewMode ? { viewMode: source.viewMode } : {}), ...(source.group ? { group: source.group } : {}), ...(source.marks ? { marks: source.marks } : {}),
      ...(meta.scratch && !cwd ? { scratch: true } : {})
    }
    const claudeId = source.branch?.from ?? source.claudeId
    const until = at ?? source.branch?.at ?? source.rewoundTo
    const boundary = claudeId && until ? await this.claudeBoundary(source, until) : undefined
    if (claudeId && (!until || boundary) && (await this.catalog.findFile(claudeId))) {
      fresh.claudeId = randomUUID()
      fresh.branch = { from: claudeId, ...(boundary ? { at: boundary } : {}) }
      if (source.earlier) fresh.earlier = source.earlier
    }
    // A Codex thread cannot be shared; its messages come along and are handed over with the next one.
    const items = await this.log.read(id)
    const last = at ? (await this.load(id)).timeline.items.find((i) => i.id === at || ('uuid' in i && i.uuid === at))?.at : undefined
    const kept = last === undefined ? items : items.filter((i) => i.at <= last)
    if (kept.length) await this.log.append(fresh.id, kept)
    this.catalog.add(fresh)
    this.changed()
    return fresh.id
  }

  /** A quick question next to the chat. It knows the chat so far and leaves no trace in it. */
  async side(id: string): Promise<string> {
    const meta = this.catalog.meta(id)
    if (!meta) throw new Error('This chat no longer exists.')
    const parent = await this.load(id)
    // Claude would answer without knowing what was said with ChatGPT.
    if (parent.state.provider !== 'claude') throw new Error('Side chats are not available with ChatGPT.')
    const chat = this.make(`side-${randomUUID()}`, undefined, undefined)
    chat.side = { of: id, cwd: meta.cwd, title: 'Side chat' }
    if (parent.state.model) chat.state.model = parent.state.model
    if (parent.state.effort) chat.state.effort = parent.state.effort
    return chat.id
  }

  async rewind(input: Calls['sessions.rewind']['in']): Promise<RewindInfo> {
    const chat = await this.load(input.id)
    if (chat.state.status === 'running') throw new Error('Stop the current turn first.')
    let info: RewindInfo = { possible: true, files: [] }
    if (input.files || input.dryRun) {
      const engine = await this.engine(chat)
      info = await engine.rewindFiles(input.uuid, input.dryRun === true)
      if (input.dryRun || !info.possible) return info
    }
    if (input.chat) {
      const index = chat.timeline.items.findIndex((i) => i.type === 'user' && (i.uuid === input.uuid || i.id === input.uuid))
      if (index < 0) return { possible: false, files: [], error: 'This message is no longer in the chat.' }
      const before = chat.timeline.items.slice(0, index).findLast(i => 'uuid' in i && i.uuid)
      const boundary = before && 'uuid' in before && before.uuid
        ? await this.claudeBoundary(this.catalog.entry(input.id), before.uuid) : undefined
      await this.release(chat)
      this.catalog.change(input.id, (e) => {
        if (boundary) {
          if (e.branch) e.branch.at = boundary
          else e.rewoundTo = boundary
        } else {
          // Nothing comes before the first message: the chat starts over under a new number.
          e.claudeId = randomUUID()
          delete e.rewoundTo
          delete e.branch
          delete e.earlier
        }
      })
      this.chats.delete(input.id)
      this.host.emit('show', { sessionId: input.id })
    }
    return info
  }

  async archive(id: string, archived: boolean, worktree?: 'keep' | 'discard'): Promise<Calls['sessions.archive']['out']> {
    const entry = this.catalog.entry(id)
    if (archived) {
      const answer = await this.leaveWorktree(entry, worktree)
      if (answer) return { needsAnswer: answer }
      const chat = this.chats.get(id)
      if (chat) await this.release(chat)
    }
    this.flag(id, (e) => {
      e.archived = archived
      if (archived) e.archivedAt = Date.now()
      else delete e.archivedAt
      delete e.unread
    })
    return {}
  }

  /** Returns what would be lost when I have to decide first. */
  private async leaveWorktree(entry: Entry, choice?: 'keep' | 'discard'): Promise<Calls['sessions.archive']['out']['needsAnswer']> {
    if (!entry.worktree || choice === 'keep') return undefined
    const state = await worktreeState(entry.worktree)
    if (!state.exists) return undefined
    if (choice !== 'discard' && (state.changes.length > 0 || state.commits > 0)) return { ...state, sessionId: entry.id }
    const chat = this.chats.get(entry.id)
    if (chat) await this.release(chat)
    this.host.closed(entry.id)
    await removeWorktree(entry.worktree, choice === 'discard')
    return undefined
  }

  async deleteInfo(id: string): Promise<Calls['sessions.deleteInfo']['out']> {
    const entry = this.catalog.get(id)
    const claudeId = entry?.claudeId ?? id
    const file = await this.catalog.findFile(claudeId)
    const size = file ? ((await stat(file).catch(() => undefined))?.size ?? 0) : 0
    const meta = this.catalog.meta(id)
    return {
      shared: await this.host.belongsToOriginal(claudeId), open: Boolean(await this.locks.holder(claudeId)), bytes: size,
      ...(entry?.scratch && meta ? { scratch: meta.cwd } : {})
    }
  }

  /** Takes the chat off the list; the transcript goes to the Recycle Bin only when I said so. */
  async delete(id: string, transcript: boolean, worktree?: 'keep' | 'discard'): Promise<Calls['sessions.delete']['out']> {
    const entry = this.catalog.entry(id)
    const answer = await this.leaveWorktree(entry, worktree)
    if (answer) return { needsAnswer: answer }
    const file = entry.claudeId && !entry.branch ? await this.catalog.findFile(entry.claudeId) : undefined
    const original = file !== undefined && (await this.host.belongsToOriginal(entry.claudeId!))
    if (transcript && file && !original) {
      if (await this.locks.holder(entry.claudeId!)) throw new Error('This chat is open in another program. Close it there first.')
      const chat = this.chats.get(id)
      if (chat) await this.release(chat)
      await this.host.trash(file)
      const extras = join(dirname(file), entry.claudeId!)
      if (await stat(extras).catch(() => undefined)) await this.host.trash(extras)
      await this.log.remove(id)
      this.catalog.forget(id)
    } else {
      const chat = this.chats.get(id)
      if (chat) await this.release(chat)
      // Its transcript stays, so a plain removal would let the chat come back.
      if (file || this.catalog.has(id)) this.catalog.change(id, (e) => (e.hidden = true))
      else {
        await this.log.remove(id)
        this.catalog.forget(id)
      }
    }
    this.chats.delete(id)
    this.host.closed(id)
    this.changed()
    return {}
  }

  async addDir(id: string, dir: string, add: boolean): Promise<void> {
    const chat = await this.load(id)
    this.catalog.change(id, (e) => {
      const rest = (e.extraDirs ?? []).filter((d) => d.toLowerCase() !== dir.toLowerCase())
      e.extraDirs = add ? [...rest, dir] : rest
    })
    // The folder list is fixed when the CLI starts.
    if (chat.engine) {
      if (chat.state.status === 'running') chat.stale = true
      else await this.release(chat)
    }
    this.changed()
  }

  async context(id: string): Promise<Calls['sessions.context']['out']> {
    const chat = await this.load(id)
    const engine = await this.engine(chat)
    const context = await engine.context()
    if (context) this.push(chat, undefined, { context })
    if (chat.state.status === 'starting') this.push(chat, undefined, { status: 'idle' })
    return context
  }

  async mcp(input: Calls['sessions.mcp']['in']): Promise<Calls['sessions.mcp']['out']> {
    const chat = await this.load(input.id)
    if (input.action === 'status' && !chat.engine) return chat.state.mcp ?? []
    const engine = await this.engine(chat)
    const list = await engine.mcp(input.action, input.server)
    this.push(chat, undefined, { mcp: list })
    return list
  }

  async stopTask(id: string, taskId: string): Promise<void> {
    await this.chats.get(id)?.engine?.stopTask(taskId)
  }

  async background(id: string, toolUseId?: string): Promise<void> {
    await this.chats.get(id)?.engine?.background(toolUseId)
  }

  /** The whole text of a tool result that was cut in the list. */
  async output(input: Calls['sessions.output']['in']): Promise<string> {
    const chat = await this.load(input.id)
    const list = input.parent ? (chat.timeline.children[input.parent] ?? []) : chat.timeline.items
    const item = list.find((i) => i.id === input.itemId)
    if (item?.type !== 'tool') return ''
    if (!item.resultRef) return item.result?.text ?? ''
    const file = await this.catalog.findFile(item.resultRef.session)
    const line = file ? await readLineAt(file, item.resultRef.offset) : undefined
    const block = ((line?.['message']?.['content'] ?? []) as Raw[]).find((b) => b?.['type'] === 'tool_result' && b['tool_use_id'] === item.id)
    return block ? shapeResult(item.name, item.input, block, line?.['toolUseResult'], () => undefined, Infinity).text : (item.result?.text ?? '')
  }

  /** Loads what a subagent did in an old chat. */
  async subagent(id: string, toolUseId: string): Promise<TimelineItem[]> {
    const chat = await this.load(id)
    const known = chat.timeline.children[toolUseId]
    if (known?.length) return known
    const tool = this.toolFor(chat, toolUseId)
    let path: string | undefined
    let claudeId = ''
    for (const part of await this.parts(this.catalog.get(id), id)) {
      path = await subagentFile(part.path, part.id, tool?.subagent?.taskId, toolUseId)
      claudeId = part.id
      if (path) break
    }
    if (!path) return []
    const reader = new HistoryReader([{ path, id: claudeId }], { sidechain: true, imageUrl: () => '' })
    const page = await reader.previous({ lines: 1200 })
    const items = page.items.map((i) => ({ ...i, parent: toolUseId }))
    chat.timeline = { ...chat.timeline, children: { ...chat.timeline.children, [toolUseId]: items } }
    this.push(chat, items.map((item) => ({ op: 'add', item })))
    return items
  }

  async prompts(id: string): Promise<{ uuid: string; text: string; at: number }[]> {
    const chat = await this.load(id)
    return chat.timeline.items.flatMap((i) => (i.type === 'user' && i.uuid && !i.queued ? [{ uuid: i.uuid, text: i.text.slice(0, 300), at: i.at }] : []))
  }

  /** Everything that was said, from the start. Reads the whole transcript once. */
  async whole(id: string, limit = 200_000): Promise<TimelineItem[]> {
    const chat = await this.load(id)
    const entry = this.catalog.get(id)
    const parts = await this.parts(entry, id)
    if (parts.length === 0 || !chat.more) return chat.timeline.items
    const reader = this.reader(parts, entry)
    let all: TimelineItem[] = []
    do all = [...(await reader.previous({ lines: 5000, prompts: 50 })).items, ...all]
    while (!reader.done && all.length < limit)
    const own = [...(entry?.marks ?? []).map(divider), ...(await this.log.read(id))]
    return own.length ? [...all, ...own].sort((a, b) => a.at - b.at) : all
  }

  /** Items shown right now, for handoffs and for other chats. */
  async recent(id: string): Promise<TimelineItem[]> {
    return (await this.load(id)).timeline.items
  }

  item(id: string, itemId: string): TimelineItem | undefined {
    return this.chats.get(id)?.timeline.items.find((i) => i.id === itemId) ?? Object.values(this.chats.get(id)?.timeline.children ?? {}).flat().find((i) => i.id === itemId)
  }

  // ---------------------------------------------------------------- moving to the other provider

  async switchProvider(id: string, to: Provider, choice: { model?: string; effort?: string }, handoff: string, label: string): Promise<void> {
    const chat = await this.load(id)
    if (chat.state.status === 'running') throw new Error('Wait for the current turn to end, or stop it first.')
    await this.release(chat)
    this.catalog.change(id, (e) => {
      e.provider = to
      e.choice = { ...e.choice, [to]: { ...e.choice?.[to], ...choice } }
      if (to === 'claude') e.claudeId ??= randomUUID()
    })
    const mine = this.catalog.entry(id).choice?.[to]
    this.push(chat, undefined, { provider: to, model: mine?.model, effort: mine?.effort, ultracode: undefined, context: undefined, suggestion: undefined, status: 'idle', error: undefined, mcp: undefined })
    this.mark(id, { kind: 'provider', text: label })
    this.changed()
    await this.send(id, handoff, [], { kind: 'handoff' })
  }

  // ---------------------------------------------------------------- details found in passing

  private findPullRequests(chat: Chat, ops: TimelineOp[]): void {
    if (chat.side) return
    for (const op of ops) {
      if (op.op !== 'patch' || !('result' in op.patch)) continue
      const tool = this.toolFor(chat, op.id)
      if (tool?.type !== 'tool' || !/gh(\.exe)?\s+pr\s+create/.test(String(tool.input['command'] ?? ''))) continue
      for (const pr of pullRequestsIn(tool.result?.text ?? '')) {
        const known = this.catalog.get(chat.id)?.prs ?? []
        if (!known.some((p) => p.url === pr.url)) this.flag(chat.id, (e) => (e.prs = [...known, pr]))
      }
    }
  }

  /** Files edited in this chat, for folders without Git. */
  async edits(id: string): Promise<{ path: string; item: ToolItem }[]> {
    const chat = await this.load(id)
    const cwd = this.metaOf(chat).cwd
    const found: { path: string; item: ToolItem }[] = []
    for (const item of [...chat.timeline.items, ...Object.values(chat.timeline.children).flat()]) {
      if (item.type !== 'tool' || !item.result?.patch) continue
      const path = String(item.input['file_path'] ?? item.input['path'] ?? item.input['notebook_path'] ?? '')
      if (path) found.push({ path: isAbsolute(path) ? path : resolve(cwd, path), item })
    }
    return found.sort((a, b) => a.item.at - b.item.at)
  }

  describe(paths: string[], share: (path: string) => string): Promise<Attachment[]> {
    return Promise.all(
      paths.map(async (path): Promise<Attachment> => {
        const info = await stat(path).catch(() => undefined)
        const mediaType = mediaTypeOf(path)
        if (info?.isDirectory()) return { kind: 'folder', name: basename(path), path }
        const image = /^image\/(png|jpeg|gif|webp)$/.test(mediaType)
        return {
          kind: image ? 'image' : extname(path).toLowerCase() === '.pdf' ? 'document' : 'file', name: basename(path), path, mediaType,
          ...(info ? { size: info.size } : {}),
          ...(image ? { src: share(path) } : {})
        }
      })
    )
  }
}

/** Messages I did not type say so, also in the transcript, so they are shown the same way later. */
function onTheWire(text: string, from: UserItem['from'], provider: Provider): string {
  if (from?.kind === 'session') return `<switchboard-message from="${(from.name ?? '').replaceAll('"', "'")}" chat="${from.sessionId ?? ''}">\nThis message was sent by Claude from another chat, not typed by the user.\n\n${text}\n</switchboard-message>`
  if (from?.kind === 'handoff' && provider === 'claude') return `${HANDOFF_OPEN}\n${text}\n${HANDOFF_CLOSE}`
  return text
}

const divider = (mark: Mark): DividerItem => ({ type: 'divider', id: `mark-${mark.kind}-${mark.at}`, at: mark.at, kind: mark.kind, text: mark.text })

export const pullRequestsIn = (text: string): PullRequestRef[] =>
  [...text.matchAll(/https:\/\/[\w.-]+\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)/g)].map((m) => ({ url: m[0], repo: m[1]!, number: Number(m[2]) }))

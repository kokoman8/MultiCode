// Turns Claude CLI messages into chat items.
// The same code reads live messages and lines from an old transcript, because
// both carry the same message shapes.
import type {
  NoticeItem,
  Attachment,
  BackgroundTask,
  ImageRef,
  PlanDoc,
  TimelineItem,
  TimelineOp,
  TodoItem,
  ToolItem
} from '../../shared/types.ts'
import { shapeResult, stripAnsi } from './tool-results.ts'

/** Loose on purpose: new CLI versions add fields, and unknown ones are ignored. */
export type Raw = Record<string, any>

export interface Derived {
  todos?: TodoItem[]
  background?: BackgroundTask[]
  plan?: PlanDoc
  hasThinking?: boolean
}

export interface TimelineOptions {
  /** Gives an image block an address the interface can load. `line` is the transcript offset for old chats. */
  image(block: Raw, line?: number): ImageRef | undefined
  sessionId: string
}

interface Streamed {
  id: string
  type: string
  parent?: string
  done: boolean
}

const text = (value: unknown): string => (typeof value === 'string' ? value : '')

/** Content of the first `<name>…</name>` in a message. */
export function tag(source: string, name: string): string | undefined {
  const start = source.indexOf(`<${name}>`)
  if (start < 0) return undefined
  const from = start + name.length + 2
  const end = source.indexOf(`</${name}>`, from)
  return end < 0 ? source.slice(from) : source.slice(from, end)
}

const withoutReminders = (source: string): string =>
  source.replace(/<system-reminder>[\s\S]*?<\/system-reminder>/g, '').replace(/<pasted_content[^>]*>|<\/pasted_content[^>]*>/g, '')

const INTERRUPTED = /^\[Request interrupted by user(?: for tool use)?\]$/

/** What helps after each kind of failure. */
const ADVICE: Record<string, Pick<NoticeItem, 'detail' | 'action'>> = {
  rate_limit: { detail: 'Switch to another account in the menu at the bottom left, or wait until the limit resets.', action: { kind: 'open-usage' } },
  authentication_failed: { detail: 'The login of this account no longer works. Sign in again, or switch to another account.', action: { kind: 'open-settings', page: 'accounts' } },
  oauth_org_not_allowed: { detail: 'This account may not use Claude Code here. Switch to another account.', action: { kind: 'open-settings', page: 'accounts' } },
  billing_error: { detail: 'There is a problem with the plan or payment of this account.', action: { kind: 'open-settings', page: 'accounts' } },
  overloaded: { detail: 'Claude has too much to do right now. It usually works again after a moment.', action: { kind: 'retry' } },
  server_error: { detail: 'The problem is on the side of Claude. It usually works again after a moment.', action: { kind: 'retry' } },
  max_output_tokens: { detail: 'The answer reached the longest length that is allowed.', action: { kind: 'retry' } }
}

const NOTHING = new Set(['No response requested.', '(no content)', ''])

export const HANDOFF_OPEN = '<switchboard-handoff>'
export const HANDOFF_CLOSE = '</switchboard-handoff>'

export class ClaudeTimeline {
  readonly derived: Derived = {}
  private readonly options: TimelineOptions
  private ops: TimelineOp[] = []
  /** Tool calls by ID, so a result can find its call. */
  readonly tools = new Map<string, ToolItem>()
  /** Results whose call has not been read yet (it sits on an earlier page). */
  readonly orphans = new Map<string, Raw>()
  private readonly streamed = new Map<string, Streamed[]>()
  private readonly todos = new Map<string, TodoItem>()
  private readonly background = new Map<string, BackgroundTask>()
  private streamingMessage: Record<string, string> = {}
  private counter = 0
  private lastCompact: string | undefined

  constructor(options: TimelineOptions) {
    this.options = options
  }

  /** Feeds one message and returns what changed in the chat. */
  push(message: Raw, line?: number): TimelineOp[] {
    this.ops = []
    const at = Date.parse(text(message['timestamp'])) || Date.now()
    const parent = text(message['parent_tool_use_id']) || undefined
    switch (message['type']) {
      case 'assistant':
        this.assistant(message, at, parent)
        break
      case 'user':
        this.user(message, at, parent, line)
        break
      case 'stream_event':
        this.stream(message['event'] as Raw, at, parent)
        break
      case 'system':
        this.system(message, at, parent)
        break
      case 'tool_progress':
        this.progress(message)
        break
      case 'attachment':
        this.attachment(message, at)
        break
    }
    return this.ops
  }

  private nextId(prefix: string): string {
    return `${prefix}-${++this.counter}`
  }

  private add(item: TimelineItem): void {
    this.ops.push({ op: 'add', item })
    if (item.type === 'tool') this.tools.set(item.id, item)
  }

  private patch(id: string, parent: string | undefined, patch: Record<string, unknown>): void {
    this.ops.push({ op: 'patch', id, patch, ...(parent ? { parent } : {}) })
  }

  private patchTool(tool: ToolItem, patch: Partial<ToolItem>): void {
    Object.assign(tool, patch)
    this.patch(tool.id, tool.parent, patch as Record<string, unknown>)
  }

  // -------------------------------------------------------------- assistant

  private agentModel(parent: string | undefined, model: string): void {
    const tool = parent && this.tools.get(parent)
    if (tool && tool.subagent && model && model !== '<synthetic>' && tool.subagent.model !== model) {
      this.patchTool(tool, { subagent: { ...tool.subagent, model } })
    }
  }

  private assistant(message: Raw, at: number, parent?: string): void {
    const body = (message['message'] ?? {}) as Raw
    const blocks: Raw[] = Array.isArray(body['content'])
      ? body['content']
      : [{ type: 'text', text: text(body['content']) }]
    const uuid = text(message['uuid']) || undefined
    const failed = message['error'] ?? (message['isApiErrorMessage'] ? 'api_error' : undefined)
    this.agentModel(parent, text(body['model']))
    const synthetic = body['model'] === '<synthetic>'

    blocks.forEach((block, index) => {
      const id = `${uuid ?? body['id']}:${index}`
      if (block['type'] === 'text') {
        const value = text(block['text'])
        if (NOTHING.has(value.trim())) return
        if (failed) {
          this.add({ type: 'notice', id, at, tone: 'error', text: value, ...(parent ? { parent } : {}), ...ADVICE[text(failed)] })
          return
        }
        const open = this.match(text(body['id']), 'text')
        if (open) {
          open.done = true
          this.patch(open.id, parent, { text: value, streaming: false, ...(uuid ? { uuid } : {}) })
          return
        }
        this.add({
          type: 'text', id, at, text: value,
          ...(parent ? { parent } : {}),
          ...(uuid ? { uuid } : {}),
          ...(synthetic ? {} : { model: text(body['model']) })
        })
      } else if (block['type'] === 'thinking') {
        const value = text(block['thinking'])
        const open = this.match(text(body['id']), 'thinking')
        if (open) {
          open.done = true
          if (value) this.patch(open.id, parent, { text: value, streaming: false })
          else this.ops.push({ op: 'remove', id: open.id, ...(parent ? { parent } : {}) })
          return
        }
        if (!value.trim()) return
        this.derived.hasThinking = true
        this.add({ type: 'thinking', id, at, text: value, ...(parent ? { parent } : {}) })
      } else if (block['type'] === 'tool_use' || block['type'] === 'server_tool_use' || block['type'] === 'mcp_tool_use') {
        this.toolCall(text(block['id']) || id, text(block['name']), (block['input'] ?? {}) as Raw, at, parent, uuid)
      }
    })
  }

  private match(messageId: string, type: string): Streamed | undefined {
    return this.streamed.get(messageId)?.find((s) => s.type === type && !s.done)
  }

  private toolCall(id: string, name: string, input: Raw, at: number, parent?: string, uuid?: string): void {
    const known = this.tools.get(id)
    if (known) {
      this.patchTool(known, { input, partial: undefined, ...(known.status === 'pending' ? { status: 'running' } : {}), ...(uuid ? { uuid } : {}) })
    } else {
      this.add({ type: 'tool', id, at, name, input, status: 'running', ...(parent ? { parent } : {}), ...(uuid ? { uuid } : {}) })
    }
    const tool = this.tools.get(id)!
    if ((name === 'Agent' || name === 'Task') && !tool.subagent) {
      this.patchTool(tool, {
        subagent: {
          status: 'running',
          model: text(input['model']) || undefined,
          agentType: text(input['subagent_type']) || 'general-purpose',
          description: text(input['description'])
        }
      })
    }
    if (!parent) this.planning(name, input, id, at)
    const waiting = this.orphans.get(id)
    if (waiting) {
      this.orphans.delete(id)
      this.applyResult(tool, waiting)
    }
  }

  /** Task lists and plans that a tool call carries. */
  private planning(name: string, input: Raw, id: string, at: number): void {
    if (name === 'TodoWrite' && Array.isArray(input['todos'])) {
      this.todos.clear()
      input['todos'].forEach((t: Raw, i: number) =>
        this.todos.set(String(i), { id: String(i), text: text(t['content']), activeText: text(t['activeForm']) || undefined, status: todoStatus(t['status']) })
      )
      this.publishTodos()
    } else if (name === 'TaskCreate') {
      // The real number arrives with the result; until then the call's ID stands in.
      this.todos.set(id, { id, text: text(input['subject']), activeText: text(input['activeForm']) || undefined, status: 'pending' })
      this.publishTodos()
    } else if (name === 'TaskUpdate') {
      const key = text(input['taskId'])
      const todo = [...this.todos.values()].find((t) => t.id === key)
      if (!todo) return
      if (input['status'] === 'deleted') this.todos.delete(this.keyOf(key))
      else {
        if (input['status']) todo.status = todoStatus(input['status'])
        if (input['subject']) todo.text = text(input['subject'])
        if (input['activeForm']) todo.activeText = text(input['activeForm'])
      }
      this.publishTodos()
    } else if (name.endsWith('__update_plan')) {
      this.importedPlan(input)
    } else if (name === 'ExitPlanMode') {
      const plan = text(input['plan'])
      if (plan) this.derived.plan = { text: plan, status: 'proposed', at }
    }
  }

  private keyOf(id: string): string {
    for (const [key, todo] of this.todos) if (todo.id === id) return key
    return id
  }

  /** Task lists written by the original's own list tool, in imported chats. */
  private importedPlan(input: Raw): void {
    if (Array.isArray(input['items'])) {
      this.todos.clear()
      input['items'].forEach((t: Raw, i: number) => this.todos.set(String(i), { id: String(i), text: text(t['content']), status: todoStatus(t['status']) }))
    }
    const list = [...this.todos.values()]
    if (Array.isArray(input['done'])) for (const n of input['done']) if (list[n - 1]) list[n - 1]!.status = 'completed'
    if (input['advance']) {
      const current = list.find((t) => t.status === 'in_progress')
      if (current) current.status = 'completed'
      const next = list.find((t) => t.status === 'pending')
      if (next) next.status = 'in_progress'
    }
    if (typeof input['start'] === 'number' && list[input['start'] - 1]) list[input['start'] - 1]!.status = 'in_progress'
    this.publishTodos()
  }

  private publishTodos(): void {
    this.derived.todos = [...this.todos.values()].map((t) => ({ ...t }))
  }

  // -------------------------------------------------------------- user and tool results

  private user(message: Raw, at: number, parent: string | undefined, line?: number): void {
    const content = (message['message'] as Raw | undefined)?.['content']
    const blocks: Raw[] = typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? content : []
    const results = blocks.filter((b) => b['type'] === 'tool_result')
    for (const block of results) {
      const raw: Raw = { block, structured: message['tool_use_result'] ?? message['toolUseResult'], at, line }
      const tool = this.tools.get(text(block['tool_use_id']))
      if (tool) this.applyResult(tool, raw)
      else this.orphans.set(text(block['tool_use_id']), raw)
    }
    if (results.length > 0) return
    if (message['isCompactSummary']) {
      const summary = blocks.map((b) => text(b['text'])).join('\n').trim()
      if (this.lastCompact && summary) this.patch(this.lastCompact, undefined, { detail: summary })
      return
    }
    if (message['isMeta'] || message['isVisibleInTranscriptOnly']) return

    const uuid = text(message['uuid']) || undefined
    const id = uuid ?? this.nextId('user')
    const attachments: Attachment[] = []
    const parts: string[] = []
    blocks.forEach((block) => {
      if (block['type'] === 'text') parts.push(text(block['text']))
      else if (block['type'] === 'image') {
        const image = this.options.image(block, line)
        if (image) attachments.push({ kind: 'image', name: image.name ?? 'Image', src: image.src, mediaType: image.mediaType })
      } else if (block['type'] === 'document') {
        attachments.push({ kind: 'document', name: text(block['title']) || 'Document', mediaType: text(block['source']?.['media_type']) || 'application/pdf' })
      }
    })
    const whole = parts.join('\n')
    if (this.special(whole, message, id, at, parent)) return
    if (message['isSynthetic'] && !parent) return

    const cleaned = withoutReminders(whole).trim()
    if (!cleaned && attachments.length === 0) return
    this.add({
      type: 'user', id, at, text: cleaned,
      ...(attachments.length ? { attachments } : {}),
      ...(uuid ? { uuid } : {}),
      ...(parent ? { parent } : {})
    })
  }

  /** Messages in the user's name that the CLI or the app wrote. Returns true when handled. */
  private special(whole: string, message: Raw, id: string, at: number, parent?: string): boolean {
    const trimmed = whole.trim()
    const base = { id, at, ...(parent ? { parent } : {}) }
    const uuid = text(message['uuid']) || undefined
    if (INTERRUPTED.test(trimmed)) {
      this.add({ ...base, type: 'notice', tone: 'info', text: 'Stopped' })
      return true
    }
    if (trimmed.startsWith('<local-command-caveat>')) return true
    const origin = (message['origin'] ?? {}) as Raw
    if (trimmed.startsWith('<task-notification>') || origin['kind'] === 'task-notification') {
      this.taskNotice(trimmed, base)
      return true
    }
    if (origin['kind'] === 'peer' || trimmed.startsWith('<cross-session-message')) {
      const body = text(origin['body']) || trimmed.replace(/^<cross-session-message[^>]*>|<\/cross-session-message>\s*$/g, '').trim()
      this.add({ ...base, type: 'user', text: body, from: { kind: 'session', name: text(origin['name']) || 'Another chat', sessionId: text(origin['fromSession']).replace(/^local_/, '') || undefined } })
      return true
    }
    const peer = /^<switchboard-message from="([^"]*)" chat="([\w-]*)">([\s\S]*?)(?:<\/switchboard-message>\s*)?$/.exec(trimmed)
    if (peer) {
      this.add({ ...base, type: 'user', text: peer[3]!.trim(), from: { kind: 'session', name: peer[1]!, sessionId: peer[2]! }, ...(uuid ? { uuid } : {}) })
      return true
    }
    const command = tag(trimmed, 'command-name')
    if (command !== undefined) {
      const args = tag(trimmed, 'command-args')?.trim()
      const name = command.trim().startsWith('/') ? command.trim() : `/${command.trim()}`
      this.add({ ...base, type: 'user', text: args ? `${name} ${args}` : name, ...(uuid ? { uuid } : {}) })
      return true
    }
    const out = tag(trimmed, 'local-command-stdout') ?? tag(trimmed, 'local-command-stderr')
    if (out !== undefined) {
      const output = stripAnsi(out).trim()
      if (output && !NOTHING.has(output)) this.add({ ...base, type: 'command', command: '', output, failed: trimmed.includes('<local-command-stderr>') })
      return true
    }
    const shell = tag(trimmed, 'bash-input')
    if (shell !== undefined) {
      this.add({ ...base, type: 'user', text: `! ${shell.trim()}` })
      return true
    }
    const shellOut = tag(trimmed, 'bash-stdout')
    if (shellOut !== undefined) {
      const output = stripAnsi([shellOut, tag(trimmed, 'bash-stderr') ?? ''].join('\n')).trim()
      if (output) this.add({ ...base, type: 'command', command: '', output })
      return true
    }
    if (trimmed.startsWith(HANDOFF_OPEN)) {
      const end = trimmed.indexOf(HANDOFF_CLOSE)
      const handed = trimmed.slice(HANDOFF_OPEN.length, end < 0 ? undefined : end).trim()
      const rest = end < 0 ? '' : trimmed.slice(end + HANDOFF_CLOSE.length).trim()
      this.add({ ...base, type: 'user', text: handed, from: { kind: 'handoff' }, ...(uuid ? { uuid } : {}) })
      if (rest) this.add({ type: 'user', id: `${id}-rest`, at, text: rest, ...(uuid ? { uuid } : {}) })
      return true
    }
    return false
  }

  private taskNotice(source: string, base: { id: string; at: number; parent?: string }): void {
    const summary = (tag(source, 'summary') ?? '').trim()
    const status = (tag(source, 'status') ?? '').trim()
    const taskId = (tag(source, 'task-id') ?? '').trim()
    const known = this.background.get(taskId)
    if (known && status) {
      known.status = status === 'failed' ? 'failed' : status === 'killed' || status === 'stopped' ? 'stopped' : 'completed'
      known.endedAt = base.at
      this.publishBackground()
    }
    if (!summary) return
    this.add({ ...base, type: 'notice', tone: status === 'failed' ? 'warning' : 'info', text: summary })
  }

  private applyResult(tool: ToolItem, raw: Raw): void {
    const block = raw['block'] as Raw
    const structured = raw['structured']
    const failed = block['is_error'] === true
    const result = shapeResult(tool.name, tool.input, block, structured, (image) => this.options.image(image, raw['line']))
    const patch: Partial<ToolItem> = {
      status: failed ? (isDenial(result.text) ? 'denied' : 'error') : 'done',
      result,
      endedAt: raw['at'] as number,
      progress: undefined
    }
    if (raw['line'] !== undefined && result.fullLength) patch.resultRef = { session: this.options.sessionId, offset: raw['line'] as number }
    if (tool.subagent) patch.subagent = { ...tool.subagent, ...agentOutcome(structured, failed, tool) }
    this.patchTool(tool, patch)
    if (tool.name === 'TaskCreate' && !tool.parent) {
      const real = text((structured as Raw | undefined)?.['task']?.['id']) || /#(\d+)/.exec(result.text)?.[1]
      const todo = this.todos.get(tool.id)
      if (todo && real) {
        todo.id = real
        this.publishTodos()
      }
    }
    if (tool.name === 'ExitPlanMode' && this.derived.plan) {
      const saved = text((structured as Raw | undefined)?.['plan'])
      this.derived.plan = { ...this.derived.plan, ...(saved ? { text: saved } : {}), status: failed ? 'revising' : 'approved' }
    }
  }

  // -------------------------------------------------------------- streaming

  private stream(event: Raw | undefined, at: number, parent?: string): void {
    if (!event) return
    const lane = parent ?? ''
    if (event['type'] === 'message_start') {
      this.agentModel(parent, text(event['message']?.['model']))
      this.streamingMessage[lane] = text(event['message']?.['id'])
      this.streamed.set(this.streamingMessage[lane]!, [])
      if (this.streamed.size > 40) this.streamed.delete(this.streamed.keys().next().value!)
      return
    }
    const messageId = this.streamingMessage[lane]
    const list = messageId ? this.streamed.get(messageId) : undefined
    if (!messageId || !list) return
    const index = event['index'] as number
    if (event['type'] === 'content_block_start') {
      const block = event['content_block'] as Raw
      const id = `${messageId}#${index}`
      const extra = parent ? { parent } : {}
      if (block['type'] === 'text' || block['type'] === 'thinking') {
        list[index] = { id, type: block['type'], done: false, ...extra }
        // Nothing is shown until there is something to show.
      } else if (block['type'] === 'tool_use' || block['type'] === 'server_tool_use' || block['type'] === 'mcp_tool_use') {
        const toolId = text(block['id'])
        list[index] = { id: toolId, type: 'tool', done: false, ...extra }
        if (!this.tools.has(toolId)) this.add({ type: 'tool', id: toolId, at, name: text(block['name']), input: {}, partial: '', status: 'pending', ...extra })
      } else list[index] = { id, type: 'other', done: true, ...extra }
      return
    }
    const open = list[index]
    if (!open || event['type'] !== 'content_block_delta') return
    const delta = event['delta'] as Raw
    if (delta['type'] === 'text_delta' || delta['type'] === 'thinking_delta') {
      const piece = text(delta['text'] ?? delta['thinking'])
      if (!piece) return
      if (!this.shown.has(open.id)) {
        this.shown.add(open.id)
        if (this.shown.size > 400) this.shown.delete(this.shown.values().next().value!)
        if (open.type === 'thinking') this.derived.hasThinking = true
        this.add({ type: open.type as 'text' | 'thinking', id: open.id, at, text: piece, streaming: true, ...(parent ? { parent } : {}) })
      } else this.ops.push({ op: 'append', id: open.id, text: piece, ...(parent ? { parent } : {}) })
    } else if (delta['type'] === 'input_json_delta') {
      const tool = this.tools.get(open.id)
      if (tool && tool.status === 'pending') {
        tool.partial = (tool.partial ?? '') + text(delta['partial_json'])
        // A full patch per token would be wasteful; the label only needs the start.
        if (tool.partial.length < 600) this.patch(tool.id, tool.parent, { partial: tool.partial })
      }
    }
  }

  private readonly shown = new Set<string>()

  /** Ends whatever was still streaming, after a stop or a crash. */
  finish(status: 'stopped' | 'error' = 'stopped'): TimelineOp[] {
    this.ops = []
    for (const list of this.streamed.values()) {
      for (const open of list) {
        if (!open || open.done || open.type === 'tool') continue
        open.done = true
        if (this.shown.has(open.id)) this.patch(open.id, open.parent, { streaming: false })
      }
    }
    for (const tool of this.tools.values()) {
      if (tool.status !== 'running' && tool.status !== 'pending' && tool.status !== 'waiting') continue
      if (tool.subagent?.background) continue
      this.patchTool(tool, {
        status, endedAt: Date.now(), partial: undefined,
        ...(tool.subagent ? { subagent: { ...tool.subagent, status: 'stopped' as const } } : {})
      })
    }
    return this.ops
  }

  // -------------------------------------------------------------- system messages

  private system(message: Raw, at: number, parent?: string): void {
    const id = text(message['uuid']) || this.nextId('system')
    const base = { id, at, ...(parent ? { parent } : {}) }
    switch (message['subtype']) {
      case 'compact_boundary': {
        const facts = (message['compact_metadata'] ?? message['compactMetadata'] ?? {}) as Raw
        const before = Number(facts['pre_tokens'] ?? facts['preTokens'])
        const after = Number(facts['post_tokens'] ?? facts['postTokens'])
        const size = before ? (after ? `${short(before)} → ${short(after)} tokens` : `${short(before)} tokens before`) : undefined
        this.lastCompact = id
        this.add({ ...base, type: 'divider', kind: 'compact', text: size ? `Conversation compacted · ${size}` : 'Conversation compacted' })
        break
      }
      case 'local_command_output':
      case 'local_command': {
        const raw = text(message['content'])
        const output = stripAnsi(tag(raw, 'local-command-stdout') ?? tag(raw, 'local-command-stderr') ?? (raw.includes('<command-name>') ? '' : raw)).trim()
        if (output) this.add({ ...base, type: 'command', command: '', output })
        else if (raw.includes('<command-name>')) this.special(raw, message, id, at, parent)
        break
      }
      case 'informational': {
        const level = message['level']
        const value = stripAnsi(text(message['content'])).trim()
        if (value && level !== 'info') this.add({ ...base, type: 'notice', tone: level === 'warning' ? 'warning' : 'info', text: value })
        break
      }
      case 'task_started':
        this.taskStarted(message, at)
        break
      case 'task_progress':
      case 'task_updated':
      case 'task_notification':
        this.taskChanged(message, at)
        break
      case 'background_tasks_changed':
        this.taskList(message, at)
        break
      case 'permission_denied': {
        const tool = this.tools.get(text(message['tool_use_id']))
        if (tool) this.patchTool(tool, { status: 'denied', progress: text(message['message'] ?? message['reason']) || undefined })
        break
      }
    }
  }

  private taskStarted(message: Raw, at: number): void {
    const toolUseId = text(message['tool_use_id']) || undefined
    const taskId = text(message['task_id'])
    const tool = toolUseId ? this.tools.get(toolUseId) : undefined
    if (tool?.subagent || (tool && (tool.name === 'Agent' || tool.name === 'Task'))) {
      this.patchTool(tool, {
        subagent: {
          ...tool.subagent, status: 'running', taskId,
          agentType: text(message['subagent_type']) || tool.subagent?.agentType,
          description: text(message['description']) || tool.subagent?.description,
          background: message['is_backgrounded'] === true || undefined
        }
      })
    }
    if (message['ambient'] || message['skip_transcript']) return
    this.background.set(taskId, {
      id: taskId, kind: kindOf(text(message['task_type'])), description: text(message['description']) || 'Background work', status: 'running', startedAt: at,
      ...(toolUseId ? { toolUseId } : {}),
      ...(message['subagent_type'] ? { agentType: text(message['subagent_type']) } : {})
    })
    this.publishBackground()
  }

  private taskChanged(message: Raw, at: number): void {
    const task = this.background.get(text(message['task_id']))
    const patch = (message['patch'] ?? {}) as Raw
    const status = text(message['status'] ?? patch['status'])
    const usage = (message['usage'] ?? {}) as Raw
    const facts = {
      ...(message['summary'] ? { summary: text(message['summary']) } : {}),
      ...(message['last_tool_name'] ? { lastTool: text(message['last_tool_name']) } : {}),
      ...(usage['total_tokens'] ? { tokens: usage['total_tokens'] as number } : {}),
      ...(usage['tool_uses'] ? { toolUses: usage['tool_uses'] as number } : {})
    }
    const over = status === 'completed' || status === 'failed' || status === 'stopped' || status === 'killed'
    const final = status === 'killed' ? 'stopped' : status
    if (task) {
      Object.assign(task, facts)
      if (message['output_file']) task.outputFile = text(message['output_file'])
      if (final && final !== 'pending') task.status = final as BackgroundTask['status']
      if (over) task.endedAt = at
      this.publishBackground()
    }
    const toolId = text(message['tool_use_id']) || task?.toolUseId
    const tool = toolId ? this.tools.get(toolId) : undefined
    if (tool?.subagent) {
      this.patchTool(tool, {
        subagent: {
          ...tool.subagent, ...facts,
          ...(over ? { status: final as 'completed' } : {}),
          ...(patch['is_backgrounded'] !== undefined ? { background: patch['is_backgrounded'] as boolean } : {}),
          ...(usage['duration_ms'] ? { durationMs: usage['duration_ms'] as number } : {})
        }
      })
    }
  }

  private taskList(message: Raw, at: number): void {
    const list = (Array.isArray(message['tasks']) ? message['tasks'] : []) as Raw[]
    const running = new Set(list.map((t) => text(t['task_id'])))
    for (const entry of list) {
      const id = text(entry['task_id'])
      if (this.background.has(id) || entry['ambient']) continue
      this.background.set(id, { id, kind: kindOf(text(entry['task_type'])), description: text(entry['description']), status: 'running', startedAt: at, ...(entry['subagent_type'] ? { agentType: text(entry['subagent_type']) } : {}) })
    }
    for (const task of this.background.values()) {
      if (task.status === 'running' && !running.has(task.id)) {
        task.status = 'completed'
        task.endedAt = at
      }
    }
    this.publishBackground()
  }

  private publishBackground(): void {
    this.derived.background = [...this.background.values()].map((t) => ({ ...t }))
  }

  private progress(message: Raw): void {
    const tool = this.tools.get(text(message['tool_use_id']))
    if (!tool || tool.status === 'done') return
    this.patchTool(tool, { elapsed: Number(message['elapsed_time_seconds']) || 0, ...(tool.status === 'pending' ? { status: 'running' } : {}) })
  }

  /** A few attachment lines in a transcript carry something I typed. */
  private attachment(message: Raw, at: number): void {
    const body = (message['attachment'] ?? {}) as Raw
    if (body['type'] !== 'queued_command' || body['isMeta']) return
    const prompt = body['prompt']
    const value = typeof prompt === 'string' ? prompt : Array.isArray(prompt) ? prompt.map((p: Raw) => text(p['text'])).join('\n') : ''
    const id = text(body['source_uuid']) || text(message['uuid']) || this.nextId('queued')
    const carrier = { ...message, origin: body['origin'] }
    if (!value.trim() || this.special(value, carrier, id, at)) return
    this.add({ type: 'user', id, at, text: withoutReminders(value).trim(), uuid: id })
  }
}

const todoStatus = (value: unknown): TodoItem['status'] => (value === 'completed' || value === 'in_progress' ? value : 'pending')

const kindOf = (type: string): BackgroundTask['kind'] =>
  type.includes('agent') ? 'agent' : type.includes('workflow') ? 'workflow' : type.includes('monitor') ? 'monitor' : type.includes('bash') || type.includes('shell') ? 'shell' : 'other'

const isDenial = (value: string): boolean =>
  /^(The user doesn't want to|User rejected|Permission to use|The user rejected|Permission for this action)/i.test(value.trim())

function agentOutcome(structured: unknown, failed: boolean, tool: ToolItem): Partial<NonNullable<ToolItem['subagent']>> {
  const facts = (structured && typeof structured === 'object' ? structured : {}) as Raw
  const launched = facts['status'] === 'async_launched' || facts['isAsync'] === true
  return {
    ...(facts['agentId'] ? { taskId: text(facts['agentId']) } : {}),
    ...(facts['totalTokens'] ? { tokens: facts['totalTokens'] as number } : {}),
    ...(facts['totalToolUseCount'] !== undefined ? { toolUses: facts['totalToolUseCount'] as number } : {}),
    ...(facts['totalDurationMs'] ? { durationMs: facts['totalDurationMs'] as number } : {}),
    ...(launched ? { background: true, status: tool.subagent?.status === 'completed' ? ('completed' as const) : ('running' as const) } : { status: failed ? ('failed' as const) : ('completed' as const) })
  }
}

export const short = (n: number): string => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${(n / 1000).toFixed(n >= 100_000 ? 0 : 1)}K` : String(n))

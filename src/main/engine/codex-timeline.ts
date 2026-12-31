// Turns what Codex reports into the same chat items Claude's engine produces.
import { basename } from 'node:path'
import type { ImageRef, PatchHunk, TimelineItem, TimelineOp, ToolItem, ToolResult, ToolStatus } from '../../shared/types.ts'
import { parsePatch } from '../services/git.ts'
import { cut, stripAnsi } from './tool-results.ts'
import type { Raw } from './codex-rpc.ts'

const STATUS: Record<string, ToolStatus> = { inProgress: 'running', completed: 'done', failed: 'error', declined: 'denied', interrupted: 'stopped' }
const statusOf = (raw: Raw): ToolStatus => STATUS[String(raw['status'])] ?? 'done'
const text = (value: unknown): string => (typeof value === 'string' ? value : value === null || value === undefined ? '' : JSON.stringify(value, null, 1))

/** Splits a command line the way a POSIX shell quotes it, which is how Codex writes them. */
function words(line: string): string[] {
  const found: string[] = []
  let word = ''
  let inside = false
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!
    if (c === "'") {
      const end = line.indexOf("'", i + 1)
      word += line.slice(i + 1, end < 0 ? undefined : end)
      i = end < 0 ? line.length : end
      inside = true
    } else if (c === '"') {
      inside = true
      for (i++; i < line.length && line[i] !== '"'; i++) {
        if (line[i] === '\\' && /["\\$`]/.test(line[i + 1] ?? '')) i++
        word += line[i]
      }
    } else if (/\s/.test(c)) {
      if (inside) found.push(word)
      word = ''
      inside = false
    } else {
      word += c
      inside = true
    }
  }
  if (inside) found.push(word)
  return found
}

/** Codex starts programs through a shell; that wrapper says nothing about the command. */
export function plainCommand(command: string | string[]): string {
  const parts = Array.isArray(command) ? command : words(command)
  const shell = /(^|[\\/])(powershell|pwsh|cmd|bash|sh|zsh)(\.exe)?$/i.exec(parts[0] ?? '')
  const at = shell ? parts.findIndex((p, n) => n > 0 && /^(-Command|-c|-lc|\/c)$/i.test(p)) : -1
  if (at > 0 && at < parts.length - 1) return parts.slice(at + 1).join(' ')
  return Array.isArray(command) ? parts.join(' ') : command
}

export function hunksOf(change: Raw): PatchHunk[] {
  const diff = String(change['diff'] ?? '')
  const kind = String(change['kind']?.['type'] ?? 'update')
  if (kind === 'update' || diff.startsWith('@@')) return parsePatch(diff).hunks
  const lines = diff.replace(/\n$/, '').split('\n')
  const sign = kind === 'add' ? '+' : '-'
  return [{ oldStart: kind === 'add' ? 0 : 1, oldLines: kind === 'add' ? 0 : lines.length, newStart: kind === 'add' ? 1 : 0, newLines: kind === 'add' ? lines.length : 0, lines: lines.map((l) => sign + l) }]
}

/** What the reading, listing and searching in a command was about. */
function describeActions(actions: unknown): string | undefined {
  if (!Array.isArray(actions) || actions.length === 0) return undefined
  const parts = (actions as Raw[]).map((a) =>
    a['type'] === 'read' ? `Read ${a['name'] ?? basename(String(a['path'] ?? ''))}`
    : a['type'] === 'listFiles' ? `List ${a['path'] ? basename(String(a['path'])) : 'files'}`
    : a['type'] === 'search' ? `Search ${a['query'] ? `for ${a['query']}` : 'files'}`
    : undefined
  )
  return parts.every(Boolean) ? [...new Set(parts)].join(', ') : undefined
}

export interface CodexTimelineOptions {
  ops(ops: TimelineOp[]): void
  image(mediaType: string, base64: string): ImageRef
  file(path: string): ImageRef
}

export class CodexTimeline {
  private readonly out: CodexTimelineOptions
  /** Streaming pieces by item, so a finished item can replace them. */
  private readonly open = new Map<string, { kind: 'text' | 'thinking' | 'output'; text: string; part?: number }>()
  private readonly known = new Set<string>()
  private readonly started = new Map<string, number>()
  private outputTimer: NodeJS.Timeout | undefined
  private readonly dirty = new Set<string>()
  /** What each file change item does, for the question whether it may. */
  readonly files = new Map<string, { path: string; patch: PatchHunk[] }[]>()

  constructor(options: CodexTimelineOptions) {
    this.out = options
  }

  private add(item: TimelineItem): void {
    this.known.add(item.id)
    this.out.ops([{ op: 'add', item }])
  }

  private patch(id: string, patch: Record<string, unknown>): void {
    this.out.ops([{ op: 'patch', id, patch }])
  }

  private tool(id: string, name: string, input: Record<string, unknown>, raw: Raw, result?: ToolResult): void {
    const at = Number(raw['startedAtMs'] ?? 0) || this.started.get(id) || Date.now()
    this.started.set(id, at)
    const status = statusOf(raw)
    const item: ToolItem = { type: 'tool', id, at, name, input, status, ...(result ? { result } : {}), ...(status !== 'running' ? { endedAt: Number(raw['completedAtMs'] ?? 0) || Date.now() } : {}) }
    if (!this.known.has(id)) this.add(item)
    else this.patch(id, { name, input, status, ...(result ? { result } : {}), ...(item.endedAt ? { endedAt: item.endedAt } : {}) })
  }

  // ---------------------------------------------------------------- pieces while they arrive

  delta(id: string, kind: 'text' | 'thinking', piece: string, part = 0): void {
    const open = this.open.get(id)
    const now = Date.now()
    if (!open) {
      this.open.set(id, { kind, text: piece, part })
      if (this.known.has(id)) this.patch(id, { text: piece, streaming: true })
      else this.add(kind === 'text' ? { type: 'text', id, at: now, text: piece, streaming: true, uuid: id } : { type: 'thinking', id, at: now, text: piece, streaming: true })
      return
    }
    const gap = part !== open.part ? '\n\n' : ''
    open.part = part
    open.text += gap + piece
    this.out.ops([{ op: 'append', id, text: gap + piece }])
  }

  output(id: string, piece: string): void {
    const open = this.open.get(id) ?? { kind: 'output' as const, text: '' }
    open.text = (open.text + piece).slice(-60_000)
    this.open.set(id, open)
    this.dirty.add(id)
    this.outputTimer ??= setTimeout(() => this.flushOutput(), 120)
  }

  private flushOutput(): void {
    if (this.outputTimer) clearTimeout(this.outputTimer)
    this.outputTimer = undefined
    for (const id of this.dirty) {
      const open = this.open.get(id)
      if (open) this.patch(id, { result: cut(stripAnsi(open.text)) })
    }
    this.dirty.clear()
  }

  // ---------------------------------------------------------------- whole items

  item(raw: Raw, done: boolean): void {
    const id = String(raw['id'])
    switch (raw['type']) {
      case 'agentMessage': {
        if (!done && !raw['text']) return
        this.finish(id, { type: 'text', id, at: Date.now(), text: String(raw['text'] ?? ''), uuid: id, ...(done ? {} : { streaming: true }) }, done)
        return
      }
      case 'reasoning': {
        const whole = [...(raw['summary'] ?? []), ...(raw['content'] ?? [])].map(String).join('\n\n').trim()
        if (!whole) return
        this.finish(id, { type: 'thinking', id, at: Date.now(), text: whole, ...(done ? {} : { streaming: true }) }, done)
        return
      }
      case 'commandExecution': {
        const command = plainCommand(String(raw['command'] ?? ''))
        const description = describeActions(raw['commandActions'])
        const output = raw['aggregatedOutput'] ?? this.open.get(id)?.text
        if (done) {
          this.dirty.delete(id)
          this.open.delete(id)
        }
        this.tool(id, 'Shell', { command, cwd: raw['cwd'], ...(description ? { description } : {}) }, raw, done ? {
          ...cut(stripAnsi(text(output))),
          ...(typeof raw['exitCode'] === 'number' ? { exitCode: raw['exitCode'] } : {}),
          ...(typeof raw['durationMs'] === 'number' ? { durationMs: raw['durationMs'] } : {})
        } : undefined)
        return
      }
      case 'fileChange': {
        const changes = (raw['changes'] ?? []) as Raw[]
        const ids = changes.map((_, n) => (n === 0 ? id : `${id}:${n}`))
        this.files.set(id, changes.map((c) => ({ path: String(c['path'] ?? ''), patch: hunksOf(c) })))
        changes.forEach((change, n) => {
          const kind = String(change['kind']?.['type'] ?? 'update')
          const move = change['kind']?.['move_path']
          const patch = hunksOf(change)
          this.tool(ids[n]!, kind === 'add' ? 'Write' : kind === 'delete' ? 'Delete' : 'Edit', { file_path: String(change['path'] ?? ''), ...(move ? { moved_to: String(move) } : {}) }, raw, { text: '', patch, ...(kind === 'add' ? { created: true } : {}) })
        })
        return
      }
      case 'mcpToolCall': {
        const content = (raw['result']?.['content'] ?? []) as Raw[]
        const images = content.filter((c) => c['type'] === 'image' && typeof c['data'] === 'string').map((c) => this.out.image(String(c['mimeType'] ?? 'image/png'), String(c['data'])))
        const words = content.filter((c) => c['type'] === 'text').map((c) => String(c['text'])).join('\n')
        this.tool(id, `mcp__${raw['server']}__${raw['tool']}`, (raw['arguments'] ?? {}) as Record<string, unknown>, raw, done ? { ...cut(raw['error'] ? text(raw['error']['message']) : words || text(raw['result']?.['structuredContent'])), ...(images.length ? { images } : {}) } : undefined)
        return
      }
      case 'dynamicToolCall':
        this.tool(id, String(raw['tool']), (raw['arguments'] ?? {}) as Record<string, unknown>, raw)
        return
      case 'webSearch': {
        const action = (raw['action'] ?? {}) as Raw
        const query = String(raw['query'] || action['query'] || (action['queries'] ?? []).join(', ') || action['url'] || '')
        this.tool(id, action['type'] === 'openPage' || action['type'] === 'findInPage' ? 'WebFetch' : 'WebSearch', { ...(action['url'] ? { url: action['url'] } : { query }) }, { ...raw, status: done ? 'completed' : 'inProgress' }, done ? { text: '' } : undefined)
        return
      }
      case 'imageView':
        this.tool(id, 'Read', { file_path: String(raw['path']) }, { ...raw, status: 'completed' }, { text: '', images: [this.out.file(String(raw['path']))] })
        return
      case 'imageGeneration': {
        const saved = raw['savedPath'] ?? raw['saved_path']
        const data = typeof raw['result'] === 'string' && raw['result'].length > 100 ? raw['result'] : undefined
        const image = saved ? this.out.file(String(saved)) : data ? this.out.image('image/png', data) : undefined
        this.tool(id, 'ImageGeneration', { prompt: String(raw['revisedPrompt'] ?? raw['prompt'] ?? '') }, { ...raw, status: done ? 'completed' : 'inProgress' }, image ? { text: '', images: [image] } : undefined)
        return
      }
      case 'collabAgentToolCall': {
        const states = Object.values((raw['agentsStates'] ?? {}) as Record<string, Raw>)
        const names: Record<string, string> = { spawnAgent: 'Start a subagent', sendInput: 'Message a subagent', wait: 'Wait for subagents', closeAgent: 'Close a subagent', resumeAgent: 'Resume a subagent' }
        const tool = String(raw['tool'])
        this.tool(id, 'Agent', { description: names[tool] ?? tool, prompt: String(raw['prompt'] ?? '') }, raw, done ? cut(states.map((s) => s['message']).filter(Boolean).join('\n\n')) : undefined)
        return
      }
      case 'exitedReviewMode':
        if (done) this.add({ type: 'text', id: `${id}-review`, at: Date.now(), text: String(raw['review'] ?? '') })
        return
      case 'enteredReviewMode':
        if (!done) this.add({ type: 'divider', id: `${id}-start`, at: Date.now(), kind: 'chapter', text: `Reviewing ${raw['review'] ?? 'the changes'}` })
        return
      case 'contextCompaction':
        if (done) this.add({ type: 'divider', id, at: Date.now(), kind: 'compact', text: 'Conversation compacted' })
        return
      default:
        // Items a newer Codex may add stay visible under their own name.
        if (done && !['userMessage', 'hookPrompt', 'functionCallOutput', 'plan', 'sleep', 'subAgentActivity'].includes(String(raw['type']))) this.tool(id, String(raw['type']), {}, { ...raw, status: 'completed' }, cut(text({ ...raw, id: undefined, type: undefined })))
    }
  }

  private finish(id: string, item: Extract<TimelineItem, { type: 'text' | 'thinking' }>, done: boolean): void {
    if (!this.known.has(id)) this.add(item)
    else this.patch(id, { text: item.text, streaming: done ? undefined : true })
    if (done) this.open.delete(id)
  }

  /** Nothing may look unfinished after a turn ended. */
  end(stopped: boolean): void {
    this.flushOutput()
    for (const [id, open] of this.open) this.patch(id, open.kind === 'output' ? { status: stopped ? 'stopped' : 'done', endedAt: Date.now() } : { streaming: undefined })
    this.open.clear()
  }
}

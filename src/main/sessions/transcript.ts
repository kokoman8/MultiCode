// Reads a CLI transcript from its end, page by page.
// Transcripts grow to gigabytes, so nothing here ever loads a whole file.
import { open, readFile, readdir, stat, type FileHandle } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import type { ImageRef, TimelineItem } from '../../shared/types.ts'
import { applyOps, emptyTimeline } from '../../shared/timeline.ts'
import { ClaudeTimeline, type Derived, type Raw } from '../engine/claude-timeline.ts'

const NEWLINE = 10
const FIRST_CHUNK = 256 * 1024
const MAX_CHUNK = 8 * 1024 * 1024
const HEAD = 500

export interface Line {
  offset: number
  bytes: Buffer
}

/** Record kinds that never show in a chat. They can be megabytes each, so they are dropped unread. */
const skippable = (head: string): boolean => {
  const first = /^\{"type":"([a-z-]+)"/.exec(head)
  return first !== null && !/^(user|assistant|system|attachment|progress)$/.test(first[1]!)
}

/** Lines from `end` back to the start of the file, newest first. */
export async function* linesBackward(file: FileHandle, end: number, skip: (head: string) => boolean = () => false): AsyncGenerator<Line> {
  let position = end
  let size = FIRST_CHUNK
  let pending: Buffer[] = []
  const finish = (part: Buffer, offset: number): Line | undefined => {
    const parts = part.length ? [part, ...pending] : pending
    pending = []
    if (parts.length === 0) return undefined
    const head = (parts[0]!.length >= HEAD || parts.length === 1 ? parts[0]! : Buffer.concat(parts.slice(0, 3))).toString('latin1', 0, HEAD)
    if (skip(head)) return undefined
    return { offset, bytes: parts.length === 1 ? parts[0]! : Buffer.concat(parts) }
  }
  while (position > 0) {
    const length = Math.min(size, position)
    position -= length
    size = Math.min(MAX_CHUNK, size * 2)
    const chunk = Buffer.allocUnsafe(length)
    let filled = 0
    while (filled < length) {
      const { bytesRead } = await file.read(chunk, filled, length - filled, position + filled)
      if (bytesRead === 0) break
      filled += bytesRead
    }
    let stop = filled
    for (;;) {
      const at = stop > 0 ? chunk.lastIndexOf(NEWLINE, stop - 1) : -1
      if (at < 0) break
      const line = finish(chunk.subarray(at + 1, stop), position + at + 1)
      if (line) yield line
      stop = at
    }
    if (stop > 0) pending.unshift(chunk.subarray(0, stop))
  }
  const line = finish(Buffer.alloc(0), 0)
  if (line) yield line
}

export async function readLineAt(path: string, offset: number): Promise<Raw | undefined> {
  const file = await open(path, 'r')
  try {
    const parts: Buffer[] = []
    let position = offset
    let size = FIRST_CHUNK
    for (;;) {
      const chunk = Buffer.allocUnsafe(size)
      const { bytesRead } = await file.read(chunk, 0, size, position)
      if (bytesRead === 0) break
      const at = chunk.subarray(0, bytesRead).indexOf(NEWLINE)
      parts.push(chunk.subarray(0, at < 0 ? bytesRead : at))
      if (at >= 0) break
      position += bytesRead
      size = Math.min(MAX_CHUNK, size * 2)
    }
    return JSON.parse(Buffer.concat(parts).toString('utf8')) as Raw
  } catch {
    return undefined
  } finally {
    await file.close()
  }
}

/** Every image block of a line in reading order, also inside tool results. */
export function imagesOf(line: Raw): Raw[] {
  const found: Raw[] = []
  const visit = (blocks: unknown): void => {
    if (!Array.isArray(blocks)) return
    for (const block of blocks as Raw[]) {
      if (block?.['type'] === 'image') found.push(block)
      else if (block?.['type'] === 'tool_result') visit(block['content'])
    }
  }
  visit(line['message']?.['content'])
  return found
}

export interface HistoryPage {
  items: TimelineItem[]
  children: Record<string, TimelineItem[]>
  more: boolean
  derived: Derived
  /** Facts from the newest lines of the first page. */
  model?: string
  mode?: string
}

interface Parsed {
  offset: number
  json: Raw
}

/** Give up on following parent links after this many lines without a match. */
const LOST_AFTER = 3000

/** One transcript file of a chat. */
export interface HistoryPart {
  path: string
  id: string
}

export class HistoryReader {
  /** Newest first. A copied chat goes on in the transcript it was copied from. */
  private readonly parts: HistoryPart[]
  private readonly sidechain: boolean
  private readonly imageUrl: (id: string, offset: number, index: number) => string
  private end: number | undefined
  private readonly wanted = new Set<string>()
  private started = false
  /** Parent links are broken or missing: show lines in file order. */
  private linear = false
  private aside: Parsed[] = []
  private readonly orphans = new Map<string, Raw>()
  done = false

  /** `from` leaves out everything after that message, for a chat that was rewound. */
  constructor(parts: HistoryPart[], options: { sidechain?: boolean; from?: string; imageUrl: (id: string, offset: number, index: number) => string }) {
    this.parts = parts
    this.sidechain = options.sidechain ?? false
    this.imageUrl = options.imageUrl
    if (options.from) {
      this.wanted.add(options.from)
      this.started = true
    }
  }

  /** The next older page. The first call returns the end of the chat. */
  async previous(limits: { lines?: number; prompts?: number; bytes?: number } = {}): Promise<HistoryPage> {
    const maxLines = limits.lines ?? 400
    const minPrompts = limits.prompts ?? 3
    const maxBytes = limits.bytes ?? 32 * 1024 * 1024
    const kept: Parsed[] = []
    let prompts = 0
    let bytes = 0
    const part = this.parts[0]
    let file: FileHandle
    try {
      file = await open(part?.path ?? '', 'r')
    } catch {
      this.done = true
      return { items: [], children: {}, more: false, derived: {} }
    }
    try {
      this.end ??= (await file.stat()).size
      let reachedStart = true
      for await (const line of linesBackward(file, this.end, skippable)) {
        bytes += line.bytes.length
        this.end = line.offset
        let json: Raw
        try {
          json = JSON.parse(line.bytes.toString('utf8')) as Raw
        } catch {
          continue // The last line can be half written while the CLI is running.
        }
        const entry: Parsed = { offset: line.offset, json }
        for (const accepted of this.accept(entry)) {
          kept.push(accepted)
          if (isPrompt(accepted.json)) prompts++
        }
        const boundary = kept.length > 0 && isPrompt(kept[kept.length - 1]!.json)
        if (boundary && prompts >= minPrompts && kept.length >= 40) reachedStart = false
        else if (kept.length >= maxLines || (bytes >= maxBytes && kept.length > 0)) reachedStart = false
        if (!reachedStart) break
      }
      if (reachedStart) {
        // Go on in the older transcript only when a message there is still missing.
        this.parts.shift()
        this.end = undefined
        this.aside = []
        this.done = this.parts.length === 0 || this.wanted.size === 0
      }
    } finally {
      await file.close()
    }
    kept.sort((a, b) => a.offset - b.offset)
    const page = this.build(kept, part!.id, !this.done && this.end === undefined)
    // A short copy is filled up with what came before it.
    if (!this.done && this.end === undefined && kept.length < 40) {
      const older = await this.previous(limits)
      const ids = new Set(page.items.map((i) => i.id))
      return { ...page, items: [...older.items.filter((i) => !ids.has(i.id)), ...page.items], children: { ...older.children, ...page.children }, more: older.more, derived: { ...older.derived, ...page.derived } }
    }
    return page
  }

  /** Decides whether a line belongs to the shown branch of the chat. */
  private accept(entry: Parsed): Parsed[] {
    const { json } = entry
    if (json['isSidechain'] === true && !this.sidechain) return []
    const uuid = json['uuid'] as string | undefined
    if (!uuid || this.linear) return [entry]
    const parent = (json['parentUuid'] ?? json['logicalParentUuid']) as string | null | undefined
    const follow = (): Parsed[] => {
      this.wanted.delete(uuid)
      if (parent) this.wanted.add(parent)
      // Tool calls made side by side share one reply; all of them count.
      const reply = json['message']?.['id'] as string | undefined
      const siblings = json['type'] === 'assistant' && reply ? this.aside.filter((a) => a.json['message']?.['id'] === reply) : []
      this.aside = []
      return [entry, ...siblings]
    }
    if (!this.started) {
      if (json['type'] !== 'user' && json['type'] !== 'assistant' && json['type'] !== 'system') return []
      this.started = true
      return follow()
    }
    if (this.wanted.has(uuid)) return follow()
    if (this.wanted.size === 0) return follow() // The chain ended; older lines are an earlier part of the same chat.
    if (hasToolResult(json)) return [entry]
    this.aside.push(entry)
    if (this.aside.length > LOST_AFTER) {
      this.linear = true
      const back = this.aside
      this.aside = []
      return back
    }
    return []
  }

  private build(lines: Parsed[], sessionId: string, copied: boolean): HistoryPage {
    if (copied) {
      // A copy repeats the last messages before a compaction; they are in the older transcript too.
      const start = lines.find((l) => l.json['subtype'] === 'compact_boundary')
      const at = Date.parse(String(start?.json['timestamp'] ?? ''))
      if (start && at) lines = lines.filter((l) => l.offset <= start.offset || l.json['isCompactSummary'] || !(Date.parse(String(l.json['timestamp'] ?? '')) < at))
    }
    let current: { offset: number; images: Raw[] } = { offset: -1, images: [] }
    const timeline = new ClaudeTimeline({
      sessionId,
      image: (block, offset): ImageRef | undefined => {
        if (offset === undefined) return undefined
        const index = current.images.indexOf(block)
        return index < 0 ? undefined : { src: this.imageUrl(sessionId, offset, index), mediaType: String(block['source']?.['media_type'] ?? 'image/png') }
      }
    })
    for (const [id, raw] of this.orphans) timeline.orphans.set(id, raw)
    this.orphans.clear()

    let state = emptyTimeline()
    let model: string | undefined
    let mode: string | undefined
    for (const { offset, json } of lines) {
      current = { offset, images: imagesOf(json) }
      // Subagent transcripts are shown on their own, not under a parent.
      const message = this.sidechain ? { ...json, parent_tool_use_id: undefined } : json
      state = applyOps(state, timeline.push(message, offset))
      const used = json['type'] === 'assistant' ? (json['message']?.['model'] as string | undefined) : undefined
      if (used && used !== '<synthetic>') model = used
      if (typeof json['permissionMode'] === 'string') mode = json['permissionMode']
    }
    for (const [id, raw] of timeline.orphans) this.orphans.set(id, raw)
    // Nothing is running in a chat that is read from disk.
    state = applyOps(state, timeline.finish())
    return {
      items: state.items, children: state.children, more: !this.done, derived: timeline.derived,
      ...(model ? { model } : {}), ...(mode ? { mode } : {})
    }
  }
}

const hasToolResult = (json: Raw): boolean =>
  json['type'] === 'user' && Array.isArray(json['message']?.['content']) && (json['message']['content'] as Raw[]).some((b) => b?.['type'] === 'tool_result')

export const isPrompt = (json: Raw): boolean => json['type'] === 'user' && !json['isMeta'] && !json['isCompactSummary'] && !hasToolResult(json)

/** Transcript file of a subagent, found through the tool call that started it. */
export async function subagentFile(transcript: string, sessionId: string, agentId: string | undefined, toolUseId: string): Promise<string | undefined> {
  const folder = join(dirname(transcript), sessionId, 'subagents')
  if (agentId && /^[\w-]+$/.test(agentId)) {
    const direct = join(folder, `agent-${agentId}.jsonl`)
    if (await exists(direct)) return direct
  }
  let names: string[]
  try {
    names = await readdir(folder, { recursive: true })
  } catch {
    return undefined
  }
  for (const name of names) {
    if (!name.endsWith('.meta.json')) continue
    try {
      const meta = JSON.parse(await readFile(join(folder, name), 'utf8')) as Raw
      if (Object.values(meta).includes(toolUseId)) {
        const file = join(folder, name.replace(/\.meta\.json$/, '.jsonl'))
        if (await exists(file)) return file
      }
    } catch {
      // Unreadable details of one agent do not matter for the others.
    }
  }
  return undefined
}

const exists = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

export const sessionIdOf = (path: string): string => basename(path, '.jsonl')

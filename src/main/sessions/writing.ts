// Turns a chat into text: for export, for handoffs and for Claude reading another chat.
import { basename, relative } from 'node:path'
import type { SessionMeta, TimelineItem, TodoItem, ToolItem, PlanDoc, ChangedFile, Provider } from '../../shared/types.ts'
import type { HandoffDraft } from '../../shared/ipc.ts'

const clip = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max).trimEnd()} […]`)
const oneLine = (text: string, max: number): string => clip(text.replace(/\s+/g, ' ').trim(), max)

export const providerName = (provider: Provider): string => (provider === 'codex' ? 'ChatGPT' : 'Claude')

/** One line that says what a tool call was about. */
export function toolLine(item: ToolItem): string {
  const input = item.input
  const about = input['command'] ?? input['file_path'] ?? input['path'] ?? input['pattern'] ?? input['query'] ?? input['url'] ?? input['description'] ?? input['prompt'] ?? input['title'] ?? ''
  const name = item.name.replace(/^mcp__(.+?)__/, '$1: ')
  return about ? `${name} — ${oneLine(String(about), 160)}` : name
}

export function toMarkdown(meta: SessionMeta, items: TimelineItem[], plain = false): string {
  const h = (level: number, text: string): string => (plain ? `\n${text}\n${'-'.repeat(Math.min(60, text.length))}` : `\n${'#'.repeat(level)} ${text}`)
  const when = (at: number): string => new Date(at).toLocaleString()
  const lines: string[] = [plain ? `${meta.title}\n${'='.repeat(Math.min(60, meta.title.length))}` : `# ${meta.title}`, '', `Folder: ${meta.cwd}`, `Started: ${when(meta.createdAt)}`, `Last message: ${when(meta.updatedAt)}`]
  let speaker = ''
  const speak = (who: string, at: number): void => {
    if (speaker === who) return
    speaker = who
    lines.push(h(2, `${who}, ${when(at)}`), '')
  }
  let tools: string[] = []
  const flush = (): void => {
    if (tools.length === 0) return
    lines.push(plain ? `[${tools.length === 1 ? 'Tool' : `${tools.length} tools`}]` : `<details><summary>${tools.length === 1 ? '1 tool call' : `${tools.length} tool calls`}</summary>\n`, ...tools.map((t) => `- ${t}`), ...(plain ? [] : ['\n</details>']), '')
    tools = []
  }
  for (const item of items) {
    if (item.type === 'tool') {
      speak(providerName(item.provider ?? 'claude'), item.at)
      tools.push(`${toolLine(item)}${item.status === 'error' ? ' (failed)' : item.status === 'denied' ? ' (denied)' : ''}`)
      continue
    }
    if (item.type === 'thinking') continue
    flush()
    if (item.type === 'user') {
      speak(item.from?.kind === 'session' ? `Message from ${item.from.name ?? 'another chat'}` : 'You', item.at)
      lines.push(item.text, '')
      if (item.attachments?.length) lines.push(`Attached: ${item.attachments.map((a) => a.name).join(', ')}`, '')
    } else if (item.type === 'text') {
      speak(providerName(item.provider ?? 'claude'), item.at)
      lines.push(item.text, '')
    } else if (item.type === 'divider') {
      lines.push(plain ? `--- ${item.text} ---` : `---\n*${item.text}*`, '')
      speaker = ''
    } else if (item.type === 'command') lines.push(plain ? `${item.command}\n${item.output}` : `\`${item.command}\`\n\n${item.output}`, '')
    else lines.push(plain ? `(${item.text})` : `> ${item.text}`, '')
  }
  flush()
  return `${lines.join('\n').replace(/\n{4,}/g, '\n\n\n').trim()}\n`
}

/** The last messages of a chat as plain lines, for another chat to read. */
export function lastMessages(items: TimelineItem[], limit: number, max = 4000): string {
  const kept = items.filter((i) => i.type === 'user' || i.type === 'text').slice(-limit)
  if (kept.length === 0) return 'This chat has no messages yet.'
  return kept.map((i) => `${i.type === 'user' ? 'User' : providerName(i.provider ?? 'claude')} (${new Date(i.at).toLocaleString()}):\n${clip((i as { text: string }).text, max)}`).join('\n\n')
}

const RECENT = 8
const MESSAGE = 3000

/**
 * What the other company's model gets to see when a chat moves there. Nothing is
 * sent from here: I read and change the text first.
 */
export function handoffText(input: {
  from: Provider
  to: Provider
  meta: SessionMeta
  items: TimelineItem[]
  todos: TodoItem[]
  plan?: PlanDoc
  changes: ChangedFile[]
  edited: string[]
  /** The other side has been in this chat before and knows everything up to then. */
  since?: number
}): HandoffDraft {
  const { items, since } = input
  const fresh = since === undefined ? items : items.filter((i) => i.at > since)
  const messages = fresh.filter((i) => (i.type === 'user' && i.from?.kind !== 'handoff') || i.type === 'text') as Extract<TimelineItem, { type: 'user' | 'text' }>[]
  const mine = messages.filter((i) => i.type === 'user')
  const recent = messages.slice(-RECENT)
  const older = mine.filter((i) => !recent.includes(i))
  const summary = since === undefined ? [...items].reverse().find((i) => i.type === 'divider' && i.kind === 'compact' && i.detail) : undefined
  const files = new Map<string, string>()
  for (const f of input.changes) files.set(f.path, `${f.path} (${f.status}, +${f.added} −${f.removed})`)
  for (const path of input.edited) {
    const short = relative(input.meta.cwd, path)
    const name = short && !short.startsWith('..') ? short.replaceAll('\\', '/') : path
    if (!files.has(name)) files.set(name, name)
  }
  const from = providerName(input.from)
  const parts = [
    since === undefined
      ? `You are taking over a coding chat that ${from} worked on until now, in the same folder (${input.meta.cwd}). This message is the handoff: background, not a new task. The files on disk are the truth where they differ from it.`
      : `You are back in this chat. ${from} went on with it in the meantime. This message is the handoff of what happened since you last answered. The files on disk are the truth where they differ from it.`
  ]
  if (older.length || (summary && 'detail' in summary)) {
    parts.push(since === undefined ? '## What it is about' : '## What was asked')
    if (summary && 'detail' in summary && summary.detail) parts.push(clip(summary.detail, 9000))
    if (older.length) parts.push(older.slice(0, 1).concat(older.slice(1).slice(-14)).map((i) => `- ${oneLine(i.text, 400)}`).join('\n'))
  }
  if (input.plan) parts.push(`## Plan (${input.plan.status})`, clip(input.plan.text, 5000))
  if (input.todos.length) parts.push('## Tasks', input.todos.map((t) => `- [${t.status === 'completed' ? 'x' : ' '}] ${t.text}${t.status === 'in_progress' ? ' (in progress)' : ''}`).join('\n'))
  if (files.size) parts.push('## Files changed so far', [...files.values()].slice(0, 80).map((f) => `- ${f}`).join('\n'))
  if (recent.length) parts.push('## Latest messages', recent.map((i) => `**${i.type === 'user' ? 'User' : providerName(i.provider ?? 'claude')}:** ${clip(i.text.trim(), MESSAGE)}`).join('\n\n'))
  parts.push('Reply with one or two sentences that say where things stand, then wait for my next message.')
  const text = parts.join('\n\n')
  return { to: input.to, text, files: [...files.keys()], words: text.split(/\s+/).filter(Boolean).length, resumes: since !== undefined }
}

export const exportName = (title: string): string => basename(title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80)) || 'Chat'

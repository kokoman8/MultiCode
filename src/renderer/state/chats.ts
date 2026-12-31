// The chats this window shows, kept in step with the main process.
import { create } from 'zustand'
import type { Attachment, Decision, SessionMeta, SessionState, TimelineItem, ToolItem } from '../../shared/types.ts'
import type { SessionUpdate } from '../../shared/types.ts'
import { applyOps, emptyTimeline, prepend, type Timeline } from '../../shared/timeline.ts'
import { call, messageOf, on } from '../lib/api.ts'
import { keep, recall } from '../lib/util.ts'
import { attempt, useApp } from './app.ts'

export interface Chat {
  id: string
  meta?: SessionMeta
  state: SessionState
  timeline: Timeline
  more: boolean
  seq: number
  status: 'loading' | 'ok' | 'error'
  error?: string
  older?: boolean
}

const blankState: SessionState = { status: 'idle', provider: 'claude', mode: 'default', pending: [], todos: [], background: [], live: false }

export const useChats = create<{ chats: Record<string, Chat> }>()(() => ({ chats: {} }))
const { setState: set, getState: get } = useChats

const change = (id: string, patch: Partial<Chat> | ((chat: Chat) => Partial<Chat>)): void =>
  set((s) => {
    const chat = s.chats[id]
    return chat ? { chats: { ...s.chats, [id]: { ...chat, ...(typeof patch === 'function' ? patch(chat) : patch) } } } : {}
  })

/** Updates that came while the chat was being read. */
const early = new Map<string, SessionUpdate[]>()

const apply = (chat: Chat, update: SessionUpdate): Partial<Chat> => ({
  seq: update.seq,
  ...(update.ops ? { timeline: applyOps(chat.timeline, update.ops) } : {}),
  ...(update.state ? { state: { ...chat.state, ...update.state } } : {})
})

export async function loadChat(id: string): Promise<void> {
  if (early.has(id)) return
  early.set(id, [])
  if (!get().chats[id]) set((s) => ({ chats: { ...s.chats, [id]: { id, state: blankState, timeline: emptyTimeline(), more: false, seq: 0, status: 'loading' } } }))
  try {
    const snapshot = await call('sessions.open', { id })
    let chat: Chat = { id, meta: snapshot.meta, state: snapshot.state, timeline: { items: snapshot.items, children: snapshot.children }, more: snapshot.more, seq: snapshot.seq, status: 'ok' }
    for (const update of early.get(id) ?? []) if (update.seq > chat.seq) chat = { ...chat, ...apply(chat, update) }
    set((s) => ({ chats: { ...s.chats, [id]: chat } }))
  } catch (error) {
    change(id, { status: 'error', error: messageOf(error) })
  } finally {
    early.delete(id)
  }
}

export async function loadOlder(id: string): Promise<void> {
  const chat = get().chats[id]
  if (!chat?.more || chat.older) return
  change(id, { older: true })
  try {
    const page = await call('sessions.older', { id })
    change(id, (c) => ({ timeline: prepend(c.timeline, { items: page.items, children: page.children }), more: page.more, older: false }))
  } catch (error) {
    change(id, { older: false })
    throw error
  }
}

/** A message that a search result points at; the transcript scrolls there and clears it. */
export interface Jump {
  chat: string
  at: number
  text: string
}
export const useJump = create<{ jump?: Jump | undefined }>()(() => ({}))
export const jumpTo = (jump: Jump | undefined): void => useJump.setState({ jump })

export const forgetChat = (id: string): void =>
  set((s) => {
    const { [id]: _, ...chats } = s.chats
    return { chats }
  })

on('session', (update) => {
  const waiting = early.get(update.id)
  if (waiting) return void waiting.push(update)
  const chat = get().chats[update.id]
  if (!chat || chat.status !== 'ok' || update.seq <= chat.seq) return
  // A gap means something was missed, so the chat is read again.
  if (update.seq !== chat.seq + 1) return void loadChat(update.id)
  change(update.id, apply(chat, update))
})

export const useChat = (id: string | undefined): Chat | undefined => useChats((s) => (id ? s.chats[id] : undefined))
export const chatOf = (id: string): Chat | undefined => get().chats[id]
/** Title, folder and flags; the list knows them first. */
export const useMeta = (id: string | undefined): SessionMeta | undefined => {
  const row = useApp((s) => (id ? s.byId[id] : undefined))
  const own = useChats((s) => (id ? s.chats[id]?.meta : undefined))
  return row ?? own
}
export const metaOf = (id: string): SessionMeta | undefined => useApp.getState().byId[id] ?? get().chats[id]?.meta

export const findTool = (id: string, toolId: string): ToolItem | undefined => {
  const chat = get().chats[id]
  if (!chat) return undefined
  const has = (list: TimelineItem[]): ToolItem | undefined => list.find((i): i is ToolItem => i.type === 'tool' && i.id === toolId)
  return has(chat.timeline.items) ?? Object.values(chat.timeline.children).map(has).find(Boolean)
}

// ---------------------------------------------------------------- drafts

export interface QuoteReply { id: string; source: string; reply: string }

export interface Draft {
  quotes?: QuoteReply[]
  text: string
  attachments: Attachment[]
}
const noDraft: Draft = { quotes: [], text: '', attachments: [] }

export const useDrafts = create<Record<string, Draft>>()(() => recall<Record<string, Draft>>('drafts', {}))
export const draftOf = (key: string): Draft => useDrafts.getState()[key] ?? noDraft
export const useDraft = (key: string): Draft => useDrafts((s) => s[key] ?? noDraft)

let saving: ReturnType<typeof setTimeout> | undefined
const typedIn = new Set<string>()
export function setDraft(key: string, patch: Partial<Draft>): void {
  useDrafts.setState((s) => ({ [key]: { ...(s[key] ?? noDraft), ...patch } }))
  typedIn.add(key)
  clearTimeout(saving)
  saving = setTimeout(() => {
    // Only the drafts of this window; another one may be typing in another chat.
    const others = Object.entries(recall<Record<string, Draft>>('drafts', {})).filter(([id]) => !typedIn.has(id))
    const mine = [...typedIn].map((id) => [id, draftOf(id)] as const).filter(([, d]) => d.text.trim() || d.attachments.length || d.quotes?.length)
    keep('drafts', Object.fromEntries([...others, ...mine].slice(-60)))
    typedIn.clear()
  }, 400)
}
export const clearDraft = (key: string): void => setDraft(key, noDraft)
export const attach = (key: string, more: Attachment[]): void => {
  const draft = draftOf(key)
  const known = new Set(draft.attachments.map((a) => a.path ?? a.name))
  setDraft(key, { attachments: [...draft.attachments, ...more.filter((a) => a.kind === 'element' || !known.has(a.path ?? a.name))] })
}
/** Puts text into the message box and gives it the keyboard. */
export function insertText(key: string, text: string): void {
  const draft = draftOf(key)
  setDraft(key, { text: draft.text.trim() ? `${draft.text.replace(/\s+$/, '')} ${text}` : text })
  focusBox(key)
}

export function withQuotes(text: string, quotes: QuoteReply[] = []): string {
  const blocks = quotes.map(q => q.source.split(/\r?\n/).map(line => '> ' + line).join('\n') + '\n\n' + q.reply)
  return [...blocks, text.trim()].filter(Boolean).join('\n\n')
}

const boxes = new Map<string, () => void>()
export function registerBox(key: string, focus: () => void): () => void {
  boxes.set(key, focus)
  return () => {
    if (boxes.get(key) === focus) boxes.delete(key)
  }
}
export const focusBoxNow = (key: string): void => boxes.get(key)?.()
export const focusBox = (key: string): void => void setTimeout(() => focusBoxNow(key), 0)

// ---------------------------------------------------------------- acting on a chat

export const sendMessage = (id: string, text: string, attachments: Attachment[] = [], from?: 'button' | 'comments', now?: boolean): Promise<void | undefined> =>
  // The chat itself shows why a message was not sent.
  call('sessions.send', { id, text, ...(attachments.length ? { attachments } : {}), ...(from ? { from } : {}), ...(now ? { now } : {}) }).catch(() => undefined)

export const decide = (id: string, requestId: string, decision: Decision): Promise<unknown> => attempt(call('sessions.decide', { id, requestId, decision }))
export const stopChat = (id: string): Promise<unknown> => attempt(call('sessions.stop', { id }), 'The chat could not be stopped')

/** Stops the current step, so a waiting message is read right away. */
export const sendNow = (id: string, uuid: string): Promise<unknown> => attempt(call('sessions.sendNow', { id, uuid }), 'The message could not be sent now')

/** The side chat that belongs to a chat; it lives as long as the window. */
export const useSideChats = create<Record<string, string>>()(() => ({}))

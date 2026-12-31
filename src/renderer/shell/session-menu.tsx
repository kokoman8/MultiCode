// What can be done with a chat, from the sidebar, the header and the list of all chats.
import { Archive, ArchiveRestore, AppWindow, ChartNoAxesColumn, CircleDot, Columns2, Copy, FileDown, FolderOpen, GitFork, History, PencilLine, Pin, PinOff, Settings2, SquareArrowOutUpRight, Trash2, Folder, Plus } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { VIEW_MODES } from '../../shared/defaults.ts'
import type { WorktreeState } from '../../shared/ipc.ts'
import { call } from '../lib/api.ts'
import { copy, openIn } from '../lib/open.ts'
import { attempt, dropChat, go, leaveChat, notify, openChat, openDialog, useApp } from '../state/app.ts'
import { metaOf } from '../state/chats.ts'
import type { MenuItem } from '../ui/menu.tsx'

/** Asks what to do with a worktree that still holds work. */
const askWorktree = (state: WorktreeState, verb: string): Promise<'keep' | 'discard' | undefined> => new Promise((done) => openDialog({ kind: 'worktree', state, verb, done }))

export async function archiveChat(id: string, archived = true): Promise<void> {
  const title = metaOf(id)?.title ?? 'Chat'
  let answer = await attempt(call('sessions.archive', { id, archived }))
  if (answer?.needsAnswer) {
    const worktree = await askWorktree(answer.needsAnswer, 'archive')
    if (!worktree) return
    answer = await attempt(call('sessions.archive', { id, archived, worktree }))
  }
  if (!answer) return
  if (archived) {
    leaveChat(id)
    notify({ tone: 'success', text: `“${title}” is archived`, detail: 'Find it again with Show archived in the list menu.' })
  }
}

export async function deleteChat(id: string, transcript: boolean): Promise<void> {
  let answer = await attempt(call('sessions.delete', { id, transcript }), 'The chat could not be deleted')
  if (answer?.needsAnswer) {
    const worktree = await askWorktree(answer.needsAnswer, 'delete')
    if (!worktree) return
    answer = await attempt(call('sessions.delete', { id, transcript, worktree }))
  }
  if (answer && !answer.needsAnswer) dropChat(id)
}

export async function forkChat(id: string): Promise<void> {
  const made = await attempt(call('sessions.fork', { id }), 'The chat could not be copied')
  if (made) openChat(made.id)
}

export const setGroup = (id: string, group: string | null): Promise<unknown> => attempt(call('sessions.group', { id, group }))

export async function groupWithNew(id: string): Promise<void> {
  openDialog({ kind: 'name', title: 'New group', label: 'Name', done: async (name) => {
    const group = name && (await attempt(call('groups.create', { name })))
    if (group) await setGroup(id, group.id)
  } })
}

export function sessionMenu(id: string, options: { onRename(): void; list?: boolean }): MenuItem[] {
  const { byId, groups, mode, view } = useApp.getState()
  const row = byId[id]
  const meta = row ?? metaOf(id)
  if (!meta) return []
  const open = view.page === 'chats' && view.ids.includes(id)
  return [
    ...(options.list ? ([
      { label: 'Open', onPick: () => openChat(id) },
      { label: 'Open in', icon: SquareArrowOutUpRight, items: [{ label: 'Split view', icon: Columns2, hint: 'Alt+click', disabled: open, onPick: () => openChat(id, 'split') }, { label: 'New window', icon: AppWindow, hint: 'Ctrl+click', onPick: () => openChat(id, 'window') }] }
    ] satisfies MenuItem[]) : mode.chat ? [] : [{ label: 'Open in new window', icon: AppWindow, onPick: () => openChat(id, 'window') }]),
    { label: 'Tokens and cost', icon: ChartNoAxesColumn, onPick: () => openDialog({ kind: 'stats', id }) },
    { label: 'Rename', icon: PencilLine, onPick: options.onRename },
    { label: meta.pinned ? 'Unpin' : 'Pin', icon: meta.pinned ? PinOff : Pin, onPick: () => void attempt(call('sessions.pin', { id, pinned: !meta.pinned })) },
    { label: 'Group', icon: Folder, items: [
      ...groups.map((g): MenuItem => ({ label: g.name, checked: meta.group === g.id, onPick: () => void setGroup(id, meta.group === g.id ? null : g.id) })),
      ...(groups.length ? (['line'] as const) : []),
      { label: 'New group', icon: Plus, onPick: () => void groupWithNew(id) },
      ...(meta.group ? [{ label: 'Take out of group', onPick: () => void setGroup(id, null) }] : [])
    ] },
    { label: meta.unread ? 'Mark as read' : 'Mark as unread', icon: CircleDot, onPick: () => void attempt(call('sessions.unread', { id, unread: !meta.unread })) },
    'line',
    { label: 'Fork', icon: GitFork, onPick: () => void forkChat(id) },
    ...(options.list ? [] : ([
      { label: 'Rewind', icon: History, onPick: () => openDialog({ kind: 'rewind', id }) },
      { label: 'View', icon: Settings2, hint: 'Ctrl+O', items: VIEW_MODES.map((v): MenuItem => ({ label: v.name, detail: v.detail, checked: (meta.viewMode ?? useApp.getState().settings.viewMode) === v.id, onPick: () => void attempt(call('sessions.set', { id, viewMode: v.id })) })) }
    ] satisfies MenuItem[])),
    { label: 'Show folder in Explorer', icon: FolderOpen, onPick: () => void openIn(id, meta.cwd, 'explorer') },
    { label: 'Copy', icon: Copy, items: [{ label: 'Folder path', onPick: () => copy(meta.cwd) }, { label: 'Session ID', onPick: () => copy(id) }, { label: 'Command to resume in a terminal', disabled: meta.provider === 'codex' ? 'Only for Claude chats' : false, onPick: () => copy(`claude --resume ${id}`) }, ...(meta.branch ? [{ label: 'Branch name', onPick: () => copy(meta.branch!) }] : [])] },
    { label: 'Export', icon: FileDown, items: [{ label: 'Markdown', onPick: () => void attempt(call('sessions.export', { id, format: 'markdown' })) }, { label: 'Text', onPick: () => void attempt(call('sessions.export', { id, format: 'text' })) }] },
    'line',
    { label: meta.archived ? 'Unarchive' : 'Archive', icon: meta.archived ? ArchiveRestore : Archive, onPick: () => void archiveChat(id, !meta.archived) },
    { label: 'Delete', icon: Trash2, danger: true, onPick: () => openDialog({ kind: 'delete', id }) }
  ]
}

export function RenameField({ id, title, className, onDone }: { id: string; title: string; className?: string; onDone(): void }): ReactNode {
  const [text, setText] = useState(title)
  const field = useRef<HTMLInputElement>(null)
  const over = useRef(false)
  useEffect(() => field.current?.select(), [])
  const finish = (save: boolean): void => {
    if (over.current) return
    over.current = true
    if (save && text.trim() && text.trim() !== title) void attempt(call('sessions.rename', { id, title: text.trim() }), 'The name was not saved')
    onDone()
  }
  return (
    <input
      ref={field} autoFocus className={`rename ${className ?? ''}`} aria-label="Name of the chat" value={text} maxLength={200} onChange={(e) => setText(e.target.value)} onBlur={() => finish(true)} onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') finish(true)
        if (e.key === 'Escape') finish(false)
      }}
    />
  )
}

export const openAll = (archived = false): void => go({ page: 'sessions', ...(archived ? { archived } : {}) })

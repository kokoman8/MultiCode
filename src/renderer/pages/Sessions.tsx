// All chats in one list, to clean up several at once.
import { Archive, ArchiveRestore, Folder, MessageSquare, Trash2, X } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { call } from '../lib/api.ts'
import { attempt, confirm, dropChat, go, notify, openChat, openDialog, useApp } from '../state/app.ts'
import { sessionMenu } from '../shell/session-menu.tsx'
import { StatusMark } from '../shell/Sidebar.tsx'
import { Button, CheckBox, Chip, Empty, Segmented, Select } from '../ui/basics.tsx'
import { menuAt, openMenu } from '../ui/menu.tsx'
import { baseName, cx, fuzzy, plural, useDebounced, when } from '../lib/util.ts'
import { selectionRange } from './selectionRange.ts'
import { PageFrame } from './Page.tsx'

const STEP = 200

export function Sessions({ archived }: { archived: boolean }): ReactNode {
  const rows = useApp((s) => s.rows)
  const groups = useApp((s) => s.groups)
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState<'recent' | 'oldest' | 'title' | 'size'>('recent')
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [limit, setLimit] = useState(STEP)
  const [anchor, setAnchor] = useState<string>()
  const late = useDebounced(query, 100)
  const list = useMemo(() => {
    const found = rows.filter((r) => Boolean(r.archived) === archived).flatMap((r) => {
      const score = late.trim() ? fuzzy(`${r.title} ${baseName(r.project)}`, late) : 0
      return score === undefined || (late.trim() && score < 6) ? [] : [{ r, score }]
    })
    return found.sort((a, b) => (late.trim() && sort === 'recent' ? b.score - a.score : 0) || { recent: b.r.updatedAt - a.r.updatedAt, oldest: a.r.updatedAt - b.r.updatedAt, title: a.r.title.localeCompare(b.r.title), size: (b.r.size ?? 0) - (a.r.size ?? 0) }[sort]).map((x) => x.r)
  }, [rows, archived, late, sort])
  const chosen = list.filter((r) => picked.has(r.id))
  const toggle = (id: string, n: number, range: boolean): void => {
    const span = selectionRange(list, n, range ? anchor : undefined)
    setPicked((now) => {
      const next = new Set(now)
      const on = !now.has(id)
      for (const x of span) on ? next.add(x) : next.delete(x)
      return next
    })
    setAnchor(id)
  }
  const clearSelection = (): void => {
    setAnchor(undefined)
    setPicked(new Set())
  }
  const each = async (what: string, run: (id: string) => Promise<unknown>): Promise<void> => {
    let left = 0
    for (const r of chosen) {
      const answer = (await attempt(run(r.id))) as { needsAnswer?: unknown } | undefined
      if (answer?.needsAnswer) left++
    }
    clearSelection()
    notify({ tone: left ? 'warning' : 'success', text: `${plural(chosen.length - left, 'chat')} ${what}`, ...(left ? { detail: `${plural(left, 'chat')} left alone, because a worktree still holds work. Do these one by one.` } : {}) })
  }
  const remove = async (): Promise<void> => {
    const infos = await Promise.all(chosen.map((r) => call('sessions.deleteInfo', { id: r.id }).catch(() => undefined)))
    const kept = infos.filter((i) => i?.shared || i?.open).length
    if (!(await confirm(`Delete ${plural(chosen.length, 'chat')}?`, 'Delete', `Their transcripts go to the Recycle Bin${kept ? `, except ${plural(kept, 'chat')} that the Claude app or another program still uses; those only leave this list` : ''}.`))) return
    await each('deleted', async (id) => {
      const answer = await call('sessions.delete', { id, transcript: true })
      if (!answer.needsAnswer) dropChat(id)
      return answer
    })
  }
  return (
    <PageFrame title={archived ? 'Archived' : 'All chats'} wide tools={<Segmented label="Which chats" value={archived ? 'archived' : 'live'} options={[{ id: 'live', label: 'Active' }, { id: 'archived', label: 'Archived' }]} onChange={(v) => (clearSelection(), go({ page: 'sessions', ...(v === 'archived' ? { archived: true } : {}) }, true))} />}>
      <div className="table-tools">
        <input className="text-input page-search" value={query} placeholder="Find by title or project" aria-label="Find a chat" onChange={(e) => (setQuery(e.target.value), setLimit(STEP))} />
        <button type="button" className="text-button" onClick={() => openDialog({ kind: 'palette', query })}>Search in messages</button>
        <span className="grow" />
        <Select label="Sort" value={sort} options={[{ id: 'recent', label: 'Newest first' }, { id: 'oldest', label: 'Oldest first' }, { id: 'title', label: 'By title' }, { id: 'size', label: 'Largest first' }]} onChange={setSort} />
      </div>
      {chosen.length > 0 && (
        <div className="bulk">
          <b>{plural(chosen.length, 'chat')} selected</b>
          <Button size="small" icon={archived ? ArchiveRestore : Archive} onClick={() => void each(archived ? 'restored' : 'archived', (id) => call('sessions.archive', { id, archived: !archived }))}>{archived ? 'Unarchive' : 'Archive'}</Button>
          <Button size="small" icon={Folder} onClick={(e) => openMenu(e.currentTarget, [...groups.map((g) => ({ label: g.name, onPick: () => void each(`moved to ${g.name}`, (id) => call('sessions.group', { id, group: g.id })) })), ...(groups.length ? (['line'] as const) : []), { label: 'No group', onPick: () => void each('taken out of their group', (id) => call('sessions.group', { id, group: null })) }])}>Group</Button>
          <Button size="small" icon={Trash2} onClick={() => void remove()}>Delete</Button>
          <span className="grow" /><Button size="small" tone="ghost" icon={X} onClick={clearSelection}>Clear</Button>
        </div>
      )}
      {list.length === 0 ? <Empty icon={MessageSquare} title={late.trim() ? 'Nothing found' : archived ? 'Nothing is archived' : 'No chats yet'} /> : (
        <div className="chat-table" role="table" aria-label="Chats">
          <div className="chat-line head"><CheckBox label="Select all" on={chosen.length === list.length} some={chosen.length > 0 && chosen.length < list.length} onChange={(on) => { setAnchor(undefined); setPicked(on ? new Set(list.map((r) => r.id)) : new Set()) }} /><span className="muted">{plural(list.length, 'chat')}</span></div>
          {list.slice(0, limit).map((r, n) => (
            <div key={r.id} role="row" className={cx('chat-line', picked.has(r.id) && 'on')} onContextMenu={(e) => menuAt(e, sessionMenu(r.id, { list: true, onRename: () => openDialog({ kind: 'rename', id: r.id }) }))}>
              <span onClickCapture={(e) => e.shiftKey && (e.stopPropagation(), e.preventDefault(), toggle(r.id, n, true))}><CheckBox label={`Select ${r.title}`} on={picked.has(r.id)} onChange={() => toggle(r.id, n, false)} /></span>
              <button type="button" className="cut chat-open" onClick={(e) => openChat(r.id, e.altKey ? 'split' : e.ctrlKey ? 'window' : 'here')}>{r.title}</button>
              <StatusMark row={r} /><span className="grow" />
              {r.provider === 'codex' && <Chip>ChatGPT</Chip>}{groups.find((g) => g.id === r.group) && <Chip>{groups.find((g) => g.id === r.group)!.name}</Chip>}
              <span className="muted cut chat-project" title={r.cwd}>{r.scratch ? 'Scratch' : baseName(r.project)}</span><span className="muted chat-when">{when(r.updatedAt)}</span>
            </div>
          ))}
          {list.length > limit && <button type="button" className="text-button" onClick={() => setLimit((l) => l + STEP)}>Show more</button>}
        </div>
      )}
    </PageFrame>
  )
}

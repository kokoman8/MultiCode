// Search over chats, messages, commands and settings.
import { ArrowRight, Command, MessageSquare, Plus, Search, Settings, TextSearch } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { SearchHit } from '../../shared/types.ts'
import { call } from '../lib/api.ts'
import { SHORTCUTS } from '../lib/keys.ts'
import { closeDialog, go, newChat, openChat, openDialog, useApp, type Dialog } from '../state/app.ts'
import { jumpTo } from '../state/chats.ts'
import { Spinner } from '../ui/basics.tsx'
import { DialogFrame } from '../ui/dialog.tsx'
import { baseName, bytes, cx, fuzzy, useDebounced, when } from '../lib/util.ts'
import { StatusMark } from './Sidebar.tsx'

interface Hit {
  id: string
  group: string
  icon: typeof Search
  title: string
  detail?: ReactNode
  side?: ReactNode
  run(how: 'here' | 'split' | 'window'): void
}

/** The index puts control characters around every word it found. */
const MARKS = /\u0001([^\u0002]*)\u0002/g
const mark = (text: string): ReactNode => text.split(MARKS).map((part, n) => (n % 2 ? <mark key={n}>{part}</mark> : part))

export function Palette({ dialog }: { dialog: Extract<Dialog, { kind: 'palette' }> }): ReactNode {
  const [query, setQuery] = useState(dialog.query ?? '')
  const [at, setAt] = useState(0)
  const [found, setFound] = useState<{ query: string; hits: SearchHit[]; indexing?: number }>()
  const rows = useApp((s) => s.rows)
  const late = useDebounced(query.trim(), 120)
  const list = useRef<HTMLDivElement>(null)
  const only = dialog.mode === 'resume'
  const close = (): void => closeDialog(dialog)

  useEffect(() => {
    if (late.length < 2) return setFound(undefined)
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    // While older chats are still being read, the results fill up by themselves.
    const ask = (): void => void call('sessions.search', { query: late, limit: 40 }).then((r) => {
      if (!alive) return
      setFound({ query: late, ...r })
      if (r.indexing) timer = setTimeout(ask, 900)
    }, () => {})
    ask()
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [late])

  const hits = useMemo<Hit[]>(() => {
    const q = query.trim()
    const chats = rows.flatMap((row) => {
      const score = q ? fuzzy(`${row.title} ${baseName(row.project)}`, q) : row.archived ? undefined : row.updatedAt
      return score === undefined || (q && score < 6) ? [] : [{ row, score }]
    }).sort((a, b) => b.score - a.score).slice(0, q ? 12 : 14)
    const shown = new Set(chats.map((c) => c.row.id))
    const open = (id: string) => (how: 'here' | 'split' | 'window') => openChat(id, how)
    const messages = (found?.hits ?? []).filter((h) => h.role !== 'title' || !shown.has(h.sessionId)).slice(0, 24)
    const actions: Hit[] = only ? [] : [
      ...SHORTCUTS.filter((s) => s.run && s.name !== 'Search chats, messages and commands').filter((s, n, all) => all.findIndex((x) => x.name === s.name) === n).map((s): Hit => ({ id: `key-${s.name}`, group: 'Actions', icon: Command, title: s.name, side: <kbd>{s.keys}</kbd>, run: () => void setTimeout(() => s.run!(), 0) })),
      ...([['memory', 'Memory'], ['mcp', 'MCP servers'], ['rules', 'Permission rules'], ['plugins', 'Plugins and skills'], ['projects', 'Projects'], ['import', 'Import from Claude']] as const).map(([page, title]): Hit => ({ id: page, group: 'Actions', icon: ArrowRight, title, run: () => go({ page }) })),
      ...([['usage', 'Usage'], ['accounts', 'Accounts'], ['appearance', 'Appearance'], ['notifications', 'Notifications'], ['environments', 'Environments'], ['code', 'Code settings']] as const).map(([page, title]): Hit => ({ id: `s-${page}`, group: 'Actions', icon: Settings, title: `Settings: ${title}`, run: () => openDialog({ kind: 'settings', page }) }))
    ].filter((a) => (q ? fuzzy(a.title, q) !== undefined && (fuzzy(a.title, q) ?? 0) > 6 : false)).slice(0, 7)
    return [
      ...(q || only ? [] : [{ id: 'new', group: '', icon: Plus, title: 'New session', side: <kbd>Ctrl+N</kbd>, run: () => newChat() }]),
      ...chats.map(({ row }): Hit => ({ id: row.id, group: q ? 'Chats' : 'Recent chats', icon: MessageSquare, title: row.title, detail: `${row.scratch ? 'Scratch' : baseName(row.project)}${row.archived ? ' · archived' : ''}`, side: <><StatusMark row={row} />{when(row.updatedAt)}</>, run: open(row.id) })),
      ...messages.map((h, n): Hit => ({ id: `m${n}`, group: 'In messages', icon: TextSearch, title: h.title, detail: <>{h.role === 'user' ? 'You: ' : ''}{mark(h.snippet)}</>, side: when(h.at), run: (how) => (how !== 'window' && jumpTo({ chat: h.sessionId, at: h.at, text: h.snippet.replace(MARKS, '$1') }), openChat(h.sessionId, how)) })),
      ...actions
    ]
  }, [query, rows, found, only])
  useEffect(() => setAt(0), [query])
  useEffect(() => void list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }), [at])
  const pick = (hit: Hit | undefined, how: 'here' | 'split' | 'window'): void => {
    if (!hit) return
    close()
    hit.run(how)
  }
  let group = ''
  return (
    <DialogFrame title="Search" bare className="palette" onClose={close}>
      <label className="palette-field">
        <Search size={17} />
        <input
          data-first autoFocus value={query} placeholder={only ? 'Find a chat to go on with' : 'Search chats, messages and commands'} spellCheck={false} aria-label="Search" onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') (e.preventDefault(), setAt((n) => (hits.length ? (n + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length : 0)))
            else if (e.key === 'Enter') (e.preventDefault(), pick(hits[at], e.altKey ? 'split' : e.ctrlKey ? 'window' : 'here'))
          }}
        />
        {late.length > 1 && found?.query !== late && <Spinner size={13} />}
      </label>
      <div className="palette-list" ref={list} role="listbox" aria-label="Results">
        {hits.map((hit, n) => {
          const heading = hit.group !== group ? (group = hit.group) : ''
          return (
            <div key={hit.id}>
              {heading && <div className="menu-heading">{heading}</div>}
              <div role="option" aria-selected={n === at} className={cx('palette-row', n === at && 'at')} onPointerMove={() => n !== at && setAt(n)} onClick={(e) => pick(hit, e.altKey ? 'split' : e.ctrlKey ? 'window' : 'here')}>
                <hit.icon size={16} />
                <span className="palette-title">{hit.title}</span>
                {hit.detail && <span className="palette-detail">{hit.detail}</span>}
                <span className="palette-side">{hit.side}</span>
              </div>
            </div>
          )
        })}
        {hits.length === 0 && <div className="muted list-note">Nothing found</div>}
      </div>
      <div className="palette-foot muted">
        <span><kbd>Enter</kbd> open</span><span><kbd>Alt+Enter</kbd> split view</span><span><kbd>Ctrl+Enter</kbd> new window</span>
        {found?.indexing !== undefined && found.indexing > 1_000_000 && <span className="grow right">Still reading older messages ({bytes(found.indexing)} left)</span>}
      </div>
    </DialogFrame>
  )
}

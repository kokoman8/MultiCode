// Left side: navigation, all chats, the account.
import { ChevronDown, ChevronRight, Ellipsis, FolderKanban, ListFilter, Plug, Plus, Search } from 'lucide-react'
import { memo, useMemo, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import type { SessionRow } from '../../shared/types.ts'
import { call } from '../lib/api.ts'
import { attempt, confirm, focusedChat, go, newChat, openChat, openDialog, setSidebar, useApp, type View } from '../state/app.ts'
import { IconButton } from '../ui/basics.tsx'
import { StatusIcon } from '../ui/status.tsx'
import { menuAt, openMenu, type MenuItem } from '../ui/menu.tsx'
import { baseName, cx, drag, keep, plural, recall, when } from '../lib/util.ts'
import { AccountFooter } from './AccountMenu.tsx'
import { WindowButtons } from './Bar.tsx'
import { DEFAULT_LIST, sectionsOf, type ListOptions, type Node, type Section } from './list.ts'
import { archiveChat, groupWithNew, openAll, RenameField, sessionMenu, setGroup } from './session-menu.tsx'

interface ListState {
  options: ListOptions
  closed: Record<string, boolean>
  renaming?: string
}
export const useList = create<ListState>()(() => ({ options: { ...DEFAULT_LIST, ...recall<Partial<ListOptions>>('list', {}) }, closed: recall('closed', {}) }))
const setOptions = (change: Partial<ListOptions>): void => {
  useList.setState((s) => ({ options: { ...s.options, ...change } }))
  keep('list', useList.getState().options)
}
const setClosed = (id: string, closed: boolean): void => {
  useList.setState((s) => ({ closed: { ...s.closed, [id]: closed } }))
  keep('closed', useList.getState().closed)
}

export function useSections(): Section[] {
  const rows = useApp((s) => s.rows)
  const groups = useApp((s) => s.groups)
  const { options, closed } = useList()
  return useMemo(() => sectionsOf(rows, groups, options, closed), [rows, groups, options, closed])
}

export function Sidebar(): ReactNode {
  const width = useApp((s) => s.sidebar.width)
  const view = useApp((s) => s.view)
  const ready = useApp((s) => s.ready)
  const sections = useSections()
  const options = useList((s) => s.options)
  const filtered = options.show !== 'all' || options.provider !== 'all' || options.project !== undefined
  return (
    <aside className="sidebar" style={{ width }} aria-label="Sidebar">
      <div className="bar sidebar-bar"><WindowButtons /><span className="grow drag" /></div>
      <nav className="nav">
        <NavRow icon={Plus} label="New" on={view.page === 'new'} hint="Ctrl+N" onPick={() => newChat()} />
        <NavRow icon={Search} label="Search" hint="Ctrl+K" onPick={() => openDialog({ kind: 'palette' })} />
        <NavRow icon={FolderKanban} label="Projects" on={view.page === 'projects'} onPick={() => go({ page: 'projects' })} />
        <NavRow icon={Plug} label="Plugins" on={view.page === 'plugins'} onPick={() => go({ page: 'plugins' })} />
        <NavRow icon={Ellipsis} label="More" on={['memory', 'mcp', 'rules', 'import', 'sessions'].includes(view.page)} onPick={(e) => openMenu(e, moreMenu(view), { side: 'right' })} />
      </nav>
      <div className="sessions" role="tree" aria-label="Chats">
        {!ready && <div className="muted list-note"><StatusIcon mark="working" /> Reading your chats</div>}
        {filtered && <button type="button" className="list-filter" onClick={() => setOptions({ show: 'all', provider: 'all', project: undefined as never })}>Filtered{options.project ? `: ${baseName(options.project)}` : ''} · Clear</button>}
        {sections.map((s) => <SectionView key={s.id} section={s} view={view} />)}
        {ready && sections.every((s) => s.nodes.length === 0) && <div className="muted list-note">{filtered ? 'No chat matches the filter' : 'Your chats show up here'}</div>}
      </div>
      <AccountFooter />
    </aside>
  )
}

const moreMenu = (view: View): MenuItem[] => [
  { label: 'Memory', checked: view.page === 'memory', onPick: () => go({ page: 'memory' }) },
  { label: 'MCP servers', checked: view.page === 'mcp', onPick: () => go({ page: 'mcp' }) },
  { label: 'Permission rules', checked: view.page === 'rules', onPick: () => go({ page: 'rules' }) },
  { label: 'All chats', checked: view.page === 'sessions' && !view.archived, onPick: () => openAll() },
  { label: 'Archived chats', checked: view.page === 'sessions' && view.archived === true, onPick: () => openAll(true) },
  'line',
  { label: 'Import from Claude', checked: view.page === 'import', onPick: () => go({ page: 'import' }) },
  { label: 'Keyboard shortcuts', hint: 'Ctrl+/', onPick: () => openDialog({ kind: 'shortcuts' }) },
  { label: 'Settings', hint: 'Ctrl+,', onPick: () => openDialog({ kind: 'settings' }) }
]

function NavRow({ icon: Icon, label, on, hint, onPick }: { icon: typeof Plus; label: string; on?: boolean; hint?: string; onPick(button: Element): void }): ReactNode {
  return <button type="button" className={cx('nav-row', on && 'on')} aria-current={on ? 'page' : undefined} onClick={(e) => onPick(e.currentTarget)}><Icon size={16} strokeWidth={1.8} /><span>{label}</span>{hint && <kbd>{hint}</kbd>}</button>
}

export function listMenu(): MenuItem[] {
  const { options } = useList.getState()
  const { rows } = useApp.getState()
  const projects = [...new Map(rows.filter((r) => !r.scratch).map((r) => [r.project.toLowerCase(), r.project])).values()].slice(0, 30)
  const pick = <K extends keyof ListOptions>(key: K, value: ListOptions[K], label: string): MenuItem => ({ label, checked: options[key] === value, stay: true, onPick: () => setOptions({ [key]: value }) })
  return [
    { heading: 'Group by' }, pick('by', 'group', 'My groups'), pick('by', 'project', 'Project'), pick('by', 'date', 'Date'), pick('by', 'none', 'No groups'),
    'line',
    { heading: 'Sort by' }, pick('sort', 'recent', 'Last activity'), pick('sort', 'created', 'Created'), pick('sort', 'title', 'Name'),
    'line',
    { label: 'Show', hint: { all: 'All', waiting: 'Waiting for me', running: 'Running', unread: 'Unread' }[options.show], items: [pick('show', 'all', 'All'), pick('show', 'waiting', 'Waiting for me'), pick('show', 'running', 'Running'), pick('show', 'unread', 'Unread')] },
    { label: 'Provider', hint: { all: 'All', claude: 'Claude', codex: 'ChatGPT' }[options.provider], items: [pick('provider', 'all', 'All'), pick('provider', 'claude', 'Claude'), pick('provider', 'codex', 'ChatGPT')] },
    { label: 'Project', hint: options.project ? baseName(options.project) : 'All', items: [{ label: 'All', checked: !options.project, onPick: () => setOptions({ project: undefined as never }) }, ...projects.map((p): MenuItem => ({ label: baseName(p), detail: p, checked: options.project === p, onPick: () => setOptions({ project: p }) }))] },
    { label: 'Show archived', checked: options.archived, stay: true, onPick: () => setOptions({ archived: !useList.getState().options.archived }) },
    'line',
    { label: 'New group', onPick: () => openDialog({ kind: 'name', title: 'New group', label: 'Name', done: (name) => void (name && attempt(call('groups.create', { name }))) }) }
  ]
}

const groupMenu = (section: Section): MenuItem[] => [
  { label: 'Rename group', onPick: () => openDialog({ kind: 'name', title: 'Rename group', label: 'Name', value: section.name, done: (name) => void (name && attempt(call('groups.rename', { id: section.id, name }))) }) },
  { label: 'Remove group', danger: true, onPick: () => void confirm(`Remove the group “${section.name}”?`, 'Remove group', 'Its chats stay and move to Recents.').then((yes) => void (yes && attempt(call('groups.delete', { id: section.id })))) }
]

const DRAG = 'application/x-switchboard-chat'

function SectionView({ section: s, view }: { section: Section; view: View }): ReactNode {
  const rows = useApp((st) => st.rows)
  const [over, setOver] = useState(false)
  const toggle = (): void => {
    if (s.kind === 'group') void attempt(call('groups.collapse', { id: s.id, collapsed: !s.collapsed }))
    else setClosed(s.id, !s.collapsed)
  }
  const target = s.kind === 'group' || s.kind === 'recents' || s.kind === 'pinned'
  const drop = (id: string): void => {
    if (s.kind === 'pinned') void attempt(call('sessions.pin', { id, pinned: true }))
    else void setGroup(id, s.kind === 'group' ? s.id : null)
  }
  const waiting = s.collapsed && s.nodes.some((n) => n.row.status === 'waiting')
  return (
    <div
      className={cx('section', s.collapsed && 'collapsed', over && 'over')} role="group" aria-label={s.name}
      onDragOver={(e) => target && e.dataTransfer.types.includes(DRAG) && (e.preventDefault(), setOver(true))} onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        setOver(false)
        const id = e.dataTransfer.getData(DRAG)
        if (id && target) (e.preventDefault(), drop(id))
      }}
    >
      <div className="section-head" onContextMenu={(e) => menuAt(e, s.kind === 'group' ? groupMenu(s) : listMenu())}>
        <button type="button" aria-expanded={!s.collapsed} onClick={toggle} title={s.folder}>{s.name}{s.collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}{waiting && <StatusIcon mark="waiting" size={13} />}</button>
        <span className="grow" />
        {s.kind === 'group' && <IconButton icon={Ellipsis} size={14} className="small" label={`Options of ${s.name}`} onClick={(e) => openMenu(e.currentTarget, groupMenu(s), { align: 'end' })} />}
        {s.kind === 'project' && s.folder && <IconButton icon={Plus} size={14} className="small" label={`New chat in ${s.name}`} onClick={() => newChat({ folder: s.folder! })} />}
        <IconButton icon={ListFilter} size={14} className="small" label="Group, sort and filter" onClick={(e) => openMenu(e.currentTarget, listMenu, { align: 'end' })} />
      </div>
      {!s.collapsed && s.nodes.map((n) => <NodeView key={n.row.id} node={n} depth={0} view={view} />)}
      {!s.collapsed && s.nodes.length === 0 && s.kind === 'group' && !rows.some((r) => r.group === s.id) && <div className="muted list-note">Drag chats here</div>}
      {!s.collapsed && s.more > 0 && <button type="button" className="text-button view-all" onClick={() => openAll(s.kind === 'archived')}>View all ({s.more} more)</button>}
    </div>
  )
}

function NodeView({ node, depth, view }: { node: Node; depth: number; view: View }): ReactNode {
  const closed = useList((s) => s.closed[node.row.id] === true)
  const open = view.page === 'chats' ? view.ids.indexOf(node.row.id) : -1
  return (
    <>
      <Row row={node.row} depth={depth} selected={open >= 0} focused={open >= 0 && view.page === 'chats' && view.focus === open} childCount={node.children.length} closed={closed} waitingBelow={closed && node.children.some((c) => c.row.status === 'waiting')} />
      {!closed && node.children.map((c) => <NodeView key={c.row.id} node={c} depth={depth + 1} view={view} />)}
    </>
  )
}

export function StatusMark({ row }: { row: Pick<SessionRow, 'status' | 'unread' | 'waitingFor'> }): ReactNode {
  if (row.status === 'running' || row.status === 'starting') return <span className="row-status" data-tip="Running"><StatusIcon mark="working" /></span>
  if (row.status === 'waiting') return <span className="row-status" data-tip={row.waitingFor ?? 'Waits for you'}><StatusIcon mark="waiting" /></span>
  if (row.status === 'error') return <span className="row-status" data-tip="Stopped with an error"><StatusIcon mark="error" /></span>
  if (row.unread) return <span className="row-status" data-tip="Finished, not read yet"><StatusIcon mark="done" /></span>
  return null
}

const Row = memo(function Row({ row, depth, selected, focused, childCount, closed, waitingBelow }: { row: SessionRow; depth: number; selected: boolean; focused: boolean; childCount: number; closed: boolean; waitingBelow: boolean }): ReactNode {
  const renaming = useList((s) => s.renaming === row.id)
  const rename = (on: boolean): void => useList.setState({ renaming: on ? row.id : (undefined as never) })
  const menu = (): MenuItem[] => sessionMenu(row.id, { list: true, onRename: () => rename(true) })
  return (
    <div
      className={cx('session', selected && 'selected', selected && !focused && 'second', row.unread && 'unread', row.archived && 'archived')} style={{ paddingLeft: 10 + depth * 20 }} role="treeitem" aria-selected={selected} aria-level={depth + 1} data-session={row.id} draggable={!renaming} tabIndex={0}
      title={`${row.title}\n${row.scratch ? 'Scratch folder' : row.cwd}\n${when(row.updatedAt)}`}
      onClick={(e) => openChat(row.id, e.altKey ? 'split' : e.ctrlKey || e.metaKey ? 'window' : 'here')} onAuxClick={(e) => e.button === 1 && openChat(row.id, 'window')} onContextMenu={(e) => menuAt(e, menu())}
      onDragStart={(e) => (e.dataTransfer.setData(DRAG, row.id), (e.dataTransfer.effectAllowed = 'move'))}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return
        if (e.key === 'Enter' || e.key === ' ') (e.preventDefault(), openChat(row.id, e.altKey ? 'split' : e.ctrlKey ? 'window' : 'here'))
        else if (e.key === 'F2') (e.preventDefault(), rename(true))
        else if (e.key === 'Delete') (e.preventDefault(), row.archived ? openDialog({ kind: 'delete', id: row.id }) : void archiveChat(row.id))
        else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault()
          const all = [...document.querySelectorAll<HTMLElement>('.session')]
          all[all.indexOf(e.currentTarget) + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
        }
      }}
    >
      {renaming ? <RenameField id={row.id} title={row.title} onDone={() => rename(false)} /> : <span className="session-title">{row.title}</span>}
      {!renaming && childCount > 0 && <button type="button" className="session-children" aria-label={`${closed ? 'Show' : 'Hide'} ${plural(childCount, 'chat')} from this one`} aria-expanded={!closed} onClick={(e) => (e.stopPropagation(), setClosed(row.id, !closed))}>{closed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}</button>}
      <StatusMark row={waitingBelow && row.status === 'idle' ? { status: 'waiting', waitingFor: 'A chat below waits for you' } : row} />
      <button type="button" className="session-more" aria-label={`Options of ${row.title}`} onClick={(e) => (e.stopPropagation(), openMenu(e.currentTarget, menu(), { align: 'start', side: 'bottom' }))}><Ellipsis size={15} /></button>
    </div>
  )
})

export { focusedChat, groupWithNew, DRAG }

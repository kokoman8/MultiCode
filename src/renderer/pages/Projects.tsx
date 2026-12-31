// Folders I work in, with everything that belongs to each.
import { ArrowLeft, BookText, Brain, Folder, FolderOpen, Laptop, Plug, Plus, ShieldCheck, SquarePen } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import type { SessionRow } from '../../shared/types.ts'
import { call } from '../lib/api.ts'
import { openIn } from '../lib/open.ts'
import { attempt, go, newChat, openChat, openDialog, useApp } from '../state/app.ts'
import { sessionMenu } from '../shell/session-menu.tsx'
import { StatusMark } from '../shell/Sidebar.tsx'
import { Button, Chip, Empty, IconButton } from '../ui/basics.tsx'
import { menuAt } from '../ui/menu.tsx'
import { baseName, cx, dirName, fuzzy, plural, slashes, useLoad, when } from '../lib/util.ts'
import { PageFrame } from './Page.tsx'

const keyOf = (path: string): string => slashes(path).toLowerCase().replace(/\/$/, '')

export function Projects({ folder }: { folder?: string }): ReactNode {
  const rows = useApp((s) => s.rows)
  const environments = useApp((s) => s.environments)
  const [query, setQuery] = useState('')
  const notes = useLoad(() => call('memory.projects'), 'notes').value ?? []
  const projects = useMemo(() => {
    const found = new Map<string, { path: string; rows: SessionRow[] }>()
    for (const row of rows) {
      if (row.scratch) continue
      const known = found.get(keyOf(row.project)) ?? { path: row.project, rows: [] }
      known.rows.push(row)
      found.set(keyOf(row.project), known)
    }
    return [...found.values()].map((p) => ({ ...p, at: Math.max(...p.rows.map((r) => r.updatedAt)) })).sort((a, b) => b.at - a.at)
  }, [rows])
  if (folder) return <Project path={folder} rows={projects.find((p) => keyOf(p.path) === keyOf(folder))?.rows ?? []} />
  const shown = query.trim() ? projects.filter((p) => (fuzzy(p.path, query) ?? 0) > 6) : projects
  const open = async (): Promise<void> => {
    const dir = await attempt(call('files.pickFolder', { title: 'Open a project' }))
    if (dir) newChat({ folder: dir })
  }
  return (
    <PageFrame title="Projects" help="Every folder you have chatted in. Chats, instructions and memory belong to the folder." tools={<Button icon={Plus} tone="primary" onClick={() => void open()}>Open folder</Button>}>
      <input className="text-input page-search" value={query} placeholder="Find a project" aria-label="Find a project" onChange={(e) => setQuery(e.target.value)} />
      {shown.length === 0 ? <Empty icon={Folder} title={projects.length ? 'Nothing found' : 'No projects yet'}>{projects.length === 0 && 'Open a folder and start a chat in it.'}</Empty> : (
        <div className="cards">
          {shown.map((p) => {
            const memory = notes.find((n) => n.folder && keyOf(n.folder) === keyOf(p.path))?.count ?? 0
            const busy = p.rows.filter((r) => r.status === 'running' || r.status === 'starting').length
            const waiting = p.rows.filter((r) => r.status === 'waiting').length
            return (
              <button key={p.path} type="button" className="project-card" title={p.path} onClick={() => go({ page: 'projects', folder: p.path })}>
                <span className="project-name"><Folder size={16} /><b className="cut">{baseName(p.path)}</b>{waiting > 0 && <Chip tone="amber">{waiting} waiting</Chip>}{busy > 0 && <Chip tone="blue">{busy} running</Chip>}</span>
                <span className="muted cut">{dirName(p.path)}</span>
                <span className="muted">{plural(p.rows.length, 'chat')}{memory > 0 && ` · ${plural(memory, 'note')}`}{environments.some((e) => e.folder && keyOf(e.folder) === keyOf(p.path)) && ' · environment'} · {when(p.at)}</span>
              </button>
            )
          })}
        </div>
      )}
    </PageFrame>
  )
}

function Project({ path, rows }: { path: string; rows: SessionRow[] }): ReactNode {
  const environments = useApp((s) => s.environments).filter((e) => e.folder && keyOf(e.folder) === keyOf(path))
  const [archived, setArchived] = useState(false)
  const git = useLoad(() => call('git.info', { cwd: path }), path).value
  const memory = useLoad(() => call('memory.overview', { cwd: path }), path).value
  const list = rows.filter((r) => archived || !r.archived).sort((a, b) => b.updatedAt - a.updatedAt)
  const files = memory?.files.filter((f) => f.exists && f.scope !== 'auto').length ?? 0
  const notes = memory?.files.filter((f) => f.scope === 'auto' && !f.index).length ?? 0
  return (
    <PageFrame title={baseName(path)} help={<span className="mono">{path}</span>} tools={<><IconButton icon={ArrowLeft} label="All projects" onClick={() => go({ page: 'projects' })} /><IconButton icon={FolderOpen} label="Show in Explorer" onClick={() => void openIn(undefined, path, 'explorer')} /><Button icon={SquarePen} tone="primary" onClick={() => newChat({ folder: path })}>New session</Button></>}>
      <div className="tiles">
        <button type="button" onClick={() => go({ page: 'memory', folder: path, section: 'instructions' })}><BookText size={17} /><b>Instructions</b><span className="muted">{memory ? plural(files, 'file') : ''}</span></button>
        <button type="button" onClick={() => go({ page: 'memory', folder: path, section: 'memory' })}><Brain size={17} /><b>Memory</b><span className="muted">{memory ? plural(notes, 'note') : ''}</span></button>
        <button type="button" onClick={() => go({ page: 'rules', folder: path })}><ShieldCheck size={17} /><b>Permission rules</b><span className="muted">What runs without asking</span></button>
        <button type="button" onClick={() => go({ page: 'mcp', folder: path })}><Plug size={17} /><b>MCP servers</b><span className="muted">Tools for this folder</span></button>
        <button type="button" onClick={() => openDialog({ kind: 'environment', ...(environments[0] ? { env: environments[0] } : { folder: path }) })}><Laptop size={17} /><b>Environment</b><span className="muted">{environments[0]?.name ?? 'Set one up'}</span></button>
      </div>
      {git?.repo && <p className="muted">Git repository on {git.branch ?? 'no branch'}{git.dirty && ', with changes that are not committed'}</p>}
      <div className="page-head"><h3>Chats</h3><span className="grow" />{rows.some((r) => r.archived) && <button type="button" className="text-button" onClick={() => setArchived(!archived)}>{archived ? 'Hide archived' : 'Show archived'}</button>}</div>
      {list.length === 0 ? <Empty title="No chats yet" /> : <div className="chat-table">{list.map((r) => <ChatLine key={r.id} row={r} />)}</div>}
    </PageFrame>
  )
}

export function ChatLine({ row, side }: { row: SessionRow; side?: ReactNode }): ReactNode {
  return (
    <button type="button" className={cx('chat-line', row.archived && 'archived')} onClick={(e) => openChat(row.id, e.altKey ? 'split' : e.ctrlKey ? 'window' : 'here')} onContextMenu={(e) => menuAt(e, sessionMenu(row.id, { list: true, onRename: () => openDialog({ kind: 'rename', id: row.id }) }))}>
      <StatusMark row={row} /><span className="cut">{row.title}</span><span className="grow" />{row.provider === 'codex' && <Chip>ChatGPT</Chip>}{row.archived && <Chip>archived</Chip>}{side}<span className="muted">{when(row.updatedAt)}</span>
    </button>
  )
}

// Plugins, skills, subagents and the places plugins come from.
import { Bot, ChevronDown, Download, FileText, Plus, Puzzle, RefreshCw, Sparkles, Store, Trash2 } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import type { PluginInfo } from '../../shared/types.ts'
import { useCapabilities } from '../chat/pickers.tsx'
import { call } from '../lib/api.ts'
import { openIn } from '../lib/open.ts'
import { attempt, confirm, go, loadCapabilities, newChat, notify } from '../state/app.ts'
import { Button, Chip, Empty, IconButton, Loading, Segmented, Spinner, TextInput, Toggle } from '../ui/basics.tsx'
import { openMenu, type MenuItem } from '../ui/menu.tsx'
import { baseName, cx, fuzzy, plural, useLoad } from '../lib/util.ts'
import { PageFrame, ProjectSelect } from './Page.tsx'

type Tab = 'plugins' | 'skills' | 'agents' | 'markets'
type Scope = 'user' | 'project' | 'local'
const SCOPES: Record<string, string> = { user: 'All projects', project: 'This project, shared', local: 'This project, only you', managed: 'This PC' }

export function Plugins({ tab, folder }: { tab: Tab; folder?: string }): ReactNode {
  const [query, setQuery] = useState('')
  const change = (next: { tab?: Tab; folder?: string | undefined }): void => {
    const to = 'folder' in next ? next.folder : folder
    go({ page: 'plugins', tab: next.tab ?? tab, ...(to ? { folder: to } : {}) }, true)
  }
  return (
    <PageFrame title="Plugins" help="Plugins add skills, commands, subagents, hooks and MCP servers to Claude Code, here and in the terminal." tools={<ProjectSelect folder={folder} onChange={(f) => change({ folder: f })} />}>
      <div className="table-tools">
        <Segmented label="What to show" value={tab} options={[{ id: 'plugins', label: 'Plugins' }, { id: 'skills', label: 'Skills' }, { id: 'agents', label: 'Subagents' }, { id: 'markets', label: 'Marketplaces' }]} onChange={(t) => change({ tab: t })} />
        <span className="grow" />
        {tab !== 'markets' && <input className="text-input page-search" value={query} placeholder="Find" aria-label="Find" onChange={(e) => setQuery(e.target.value)} />}
      </div>
      {tab === 'plugins' ? <PluginList query={query} folder={folder} /> : tab === 'skills' ? <Skills query={query} folder={folder} /> : tab === 'agents' ? <Agents query={query} folder={folder} /> : <Markets folder={folder} />}
    </PageFrame>
  )
}

function PluginList({ query, folder }: { query: string; folder: string | undefined }): ReactNode {
  const list = useLoad(() => call('plugins.list', folder ? { cwd: folder } : {}), folder)
  const [busy, setBusy] = useState<string>()
  const [limit, setLimit] = useState(40)
  const q = query.trim()
  const [mine, offered] = useMemo(() => {
    const all = list.value?.plugins ?? []
    const fits = (p: PluginInfo): number => (q ? Math.max(fuzzy(p.name, q) ?? 0, (fuzzy(`${p.description ?? ''} ${p.category ?? ''}`, q) ?? 0) / 2) : 10)
    const found = all.map((p) => ({ p, score: fits(p) })).filter((x) => x.score > 5)
    return [
      found.filter((x) => x.p.installed?.length).map((x) => x.p).sort((a, b) => a.name.localeCompare(b.name)),
      found.filter((x) => !x.p.installed?.length).sort((a, b) => (q ? b.score - a.score : 0) || (b.p.installs ?? 0) - (a.p.installs ?? 0)).map((x) => x.p)
    ]
  }, [list.value, q])
  const act = async (p: PluginInfo, action: 'install' | 'uninstall' | 'enable' | 'disable' | 'update', scope?: Scope): Promise<void> => {
    if (action === 'install' && !(await confirm(`Install ${p.name}?`, 'Install', `It comes from ${p.marketplace}. A plugin can run commands on this computer and add instructions for Claude, so install only what you trust.`, false))) return
    if (action === 'uninstall' && !(await confirm(`Remove ${p.name}?`, 'Remove'))) return
    setBusy(p.id)
    const done = await attempt(call('plugins.act', { action, id: p.id, ...(scope ? { scope } : {}), ...(folder ? { cwd: folder } : {}) }), 'It did not work')
    setBusy(undefined)
    if (!done) return
    notify({ tone: done.ok ? 'success' : 'error', text: done.ok ? `${p.name}: done` : `${p.name}: it did not work`, detail: done.ok ? 'Open chats use it after /reload-plugins.' : done.message })
    if (done.ok) (list.reload(), loadCapabilities('claude', folder, true))
  }
  if (!list.value) return list.error ? <Empty icon={Puzzle} title="The plugins could not be read">{list.error}</Empty> : <Loading label="Asking Claude Code for its plugins" />
  const scopes = (p: PluginInfo): MenuItem[] => (['user', ...(folder ? (['project', 'local'] as const) : [])] as Scope[]).map((s) => ({ label: SCOPES[s]!, onPick: () => void act(p, 'install', s) }))
  return (
    <>
      {list.value.error && <div className="notice-row error">{list.value.error}</div>}
      <h3>Installed</h3>
      {mine.length === 0 && <p className="muted">{q ? 'Nothing found' : 'None yet'}</p>}
      {mine.map((p) => (
        <div key={p.id} className="item">
          <Puzzle size={18} />
          <div className="item-text"><div><b>{p.name}</b> <span className="muted">{p.marketplace}{p.version && ` · ${p.version}`}</span></div>{p.description && <div className="muted clamp">{p.description}</div>}
            {p.installed!.map((i) => <div key={i.scope} className="item-scope"><Toggle label={`${p.name} on`} on={i.enabled} disabled={i.scope === 'managed'} onChange={(on) => void act(p, on ? 'enable' : 'disable', i.scope as Scope)} /><span>{SCOPES[i.scope] ?? i.scope}{i.projectPath && <span className="muted"> · {baseName(i.projectPath)}</span>}</span></div>)}
          </div>
          {busy === p.id ? <Spinner /> : <><IconButton icon={RefreshCw} size={15} label="Update" onClick={() => void act(p, 'update', p.installed![0]!.scope as Scope)} /><IconButton icon={Trash2} size={15} label="Remove" onClick={() => void act(p, 'uninstall', p.installed![0]!.scope as Scope)} /></>}
        </div>
      ))}
      <h3>Available {offered.length > 0 && <span className="muted">{offered.length}</span>}</h3>
      {offered.length === 0 && <p className="muted">{q ? 'Nothing found' : 'Add a marketplace to find more.'}</p>}
      {offered.slice(0, limit).map((p) => (
        <div key={p.id} className="item">
          <Puzzle size={18} className="faint" />
          <div className="item-text"><div><b>{p.name}</b> <span className="muted">{p.marketplace}{p.author && ` · ${p.author}`}{p.installs ? ` · ${p.installs.toLocaleString('en')} installs` : ''}</span></div>{p.description && <div className="muted clamp">{p.description}</div>}</div>
          {busy === p.id ? <Spinner /> : <Button size="small" icon={Download} onClick={(e) => (folder ? openMenu(e.currentTarget, [{ heading: 'Install for' }, ...scopes(p)], { align: 'end' }) : void act(p, 'install', 'user'))}>Install{folder && <ChevronDown size={12} />}</Button>}
        </div>
      ))}
      {offered.length > limit && <button type="button" className="text-button" onClick={() => setLimit((l) => l + 60)}>Show more</button>}
    </>
  )
}

function Skills({ query, folder }: { query: string; folder: string | undefined }): ReactNode {
  const files = useLoad(() => call('skills.list', folder ? { cwd: folder } : {}), folder)
  const caps = useCapabilities('claude', folder)
  const list = useMemo(() => {
    const own = files.value ?? []
    const known = new Set(own.map((s) => s.name))
    const more = (caps?.commands ?? []).filter((c) => !known.has(c.name) && (c.source === 'skill' || c.source === 'plugin' || c.name.includes(':'))).map((c) => ({ name: c.name, description: c.description, source: c.name.includes(':') ? 'plugin' : 'Claude Code', path: undefined }))
    return [...own, ...more].filter((s) => !query.trim() || (fuzzy(`${s.name} ${s.description}`, query) ?? 0) > 6)
  }, [files.value, caps, query])
  if (!files.value) return <Loading />
  return list.length === 0 ? <Empty icon={Sparkles} title={query ? 'Nothing found' : 'No skills yet'}>A skill is a folder with a SKILL.md that tells Claude how to do one kind of task. Ask Claude to write one.</Empty> : (
    <>
      <p className="muted">{plural(list.length, 'skill')}. Type / in a chat to use one; Claude also picks them by itself.</p>
      {list.map((s) => (
        <div key={`${s.source}${s.name}`} className="item">
          <Sparkles size={17} />
          <div className="item-text"><div><b>{s.name}</b> <span className="muted">{SCOPES[s.source] ?? s.source}</span></div><div className="muted clamp">{s.description}</div></div>
          {s.path && <IconButton icon={FileText} size={15} label="Open the file" onClick={() => void openIn(undefined, s.path!, 'default')} />}
          <Button size="small" onClick={() => newChat({ text: `/${s.name} `, ...(folder ? { folder } : {}) })}>Use</Button>
        </div>
      ))}
    </>
  )
}

function Agents({ query, folder }: { query: string; folder: string | undefined }): ReactNode {
  const caps = useCapabilities('claude', folder)
  if (!caps) return <Loading label="Asking Claude Code" />
  const list = caps.agents.filter((a) => !query.trim() || (fuzzy(`${a.name} ${a.description ?? ''}`, query) ?? 0) > 6)
  return list.length === 0 ? <Empty icon={Bot} title="Nothing found" /> : (
    <>
      <p className="muted">Claude hands parts of a task to these. Write @ and a name to choose one yourself.</p>
      {list.map((a) => <div key={a.name} className="item"><Bot size={17} /><div className="item-text"><div><b>{a.name}</b>{a.model && <> <Chip>{a.model}</Chip></>}</div><div className="muted clamp">{a.description}</div></div></div>)}
    </>
  )
}

function Markets({ folder }: { folder: string | undefined }): ReactNode {
  const list = useLoad(() => call('plugins.list', folder ? { cwd: folder } : {}), `m${folder}`)
  const [source, setSource] = useState('')
  const [busy, setBusy] = useState<string>()
  const act = async (action: 'add' | 'remove' | 'update', what: string): Promise<void> => {
    if (action === 'remove' && !(await confirm(`Remove the marketplace ${what}?`, 'Remove', 'Plugins installed from it are removed too.'))) return
    setBusy(what)
    const done = await attempt(call('plugins.market', { action, source: what }), 'It did not work')
    setBusy(undefined)
    if (!done) return
    notify({ tone: done.ok ? 'success' : 'error', text: done.ok ? 'Done' : 'It did not work', detail: done.ok ? '' : done.message })
    if (done.ok) (setSource(''), list.reload())
  }
  return (
    <>
      <form className="field-line" onSubmit={(e) => { e.preventDefault(); if (source.trim()) void act('add', source.trim()) }}><TextInput value={source} placeholder="owner/repository, a web address or a folder" aria-label="Source of the marketplace" onChange={(e) => setSource(e.target.value)} /><Button tone="primary" icon={Plus} busy={busy === source.trim() && busy !== ''} disabled={!source.trim()} onClick={() => void act('add', source.trim())}>Add</Button></form>
      {!list.value ? <Loading /> : list.value.marketplaces.map((m) => (
        <div key={m.name} className={cx('item')}><Store size={17} /><div className="item-text"><b>{m.name}</b><div className="muted cut">{m.source}</div></div>{busy === m.name ? <Spinner /> : <><IconButton icon={RefreshCw} size={15} label="Update" onClick={() => void act('update', m.name)} /><IconButton icon={Trash2} size={15} label="Remove" onClick={() => void act('remove', m.name)} /></>}</div>
      ))}
    </>
  )
}

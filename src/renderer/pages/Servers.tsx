// MCP servers: state, tools, adding and removing.
import { ChevronRight, KeyRound, Plug, Plus, RefreshCw, Trash2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { McpConfigEntry } from '../../shared/ipc.ts'
import { call } from '../lib/api.ts'
import { attempt, confirm, go, notify, openDialog } from '../state/app.ts'
import { Button, Chip, Empty, IconButton, Loading, Segmented, Select, TextInput } from '../ui/basics.tsx'
import { cx, plural, useLoad } from '../lib/util.ts'
import { PageFrame, ProjectSelect } from './Page.tsx'
import { parseEnv } from '../dialogs/Environment.tsx'

const STATUS = { connected: ['Connected', 'green'], failed: ['Failed', 'red'], 'needs-auth': ['Needs sign-in', 'amber'], pending: ['Connecting', 'blue'], disabled: ['Off', undefined] } as const
const SCOPES: Record<string, string> = { user: 'All projects', project: 'This project, shared', local: 'This project, only you', claudeai: 'claude.ai', dynamic: 'Plugin', managed: 'This PC', enterprise: 'This PC' }
type Scope = 'user' | 'project' | 'local'

export function Servers({ folder }: { folder?: string }): ReactNode {
  const list = useLoad(() => call('mcp.list', folder ? { cwd: folder } : {}), folder)
  const [adding, setAdding] = useState(false)
  const reload = (): void => list.reload()
  const order = ['needs-auth', 'failed', 'pending', 'connected', 'disabled']
  const servers = [...(list.value ?? [])].sort((a, b) => order.indexOf(a.status) - order.indexOf(b.status) || a.name.localeCompare(b.name))
  return (
    <PageFrame
      title="MCP servers" help="Servers give Claude more tools. They come from your Claude Code settings, the project and plugins."
      tools={<><IconButton icon={RefreshCw} size={15} label="Check again" className={cx(list.loading && 'spinning')} onClick={reload} /><ProjectSelect folder={folder} onChange={(f) => go({ page: 'mcp', ...(f ? { folder: f } : {}) }, true)} /><Button icon={Plus} tone="primary" onClick={() => setAdding(true)}>Add server</Button></>}
    >
      {adding && <AddServer folder={folder} onDone={(changed) => (setAdding(false), changed && reload())} />}
      {!list.value ? list.error ? <Empty icon={Plug} title="The servers could not be read">{list.error}</Empty> : <Loading label="Connecting to the servers" /> : servers.length === 0 ? <Empty icon={Plug} title="No servers yet" /> : servers.map((s) => <Server key={`${s.scope}${s.name}`} server={s} folder={folder} onChanged={reload} />)}
    </PageFrame>
  )
}

function Server({ server: s, folder, onChanged }: { server: McpConfigEntry; folder: string | undefined; onChanged(): void }): ReactNode {
  const [open, setOpen] = useState(false)
  const [name, tone] = STATUS[s.status]
  const mine = s.scope === 'user' || s.scope === 'project' || s.scope === 'local'
  const quote = (text: string): string => `'${text.replaceAll("'", "''")}'`
  const signIn = (): void => openDialog({
    kind: 'terminal', title: `Sign in to ${s.name}`, text: 'Press Enter to run the command. Claude Code opens the sign-in page in your browser; MultiCode does not see it.',
    command: `${folder ? `Set-Location -LiteralPath ${quote(folder)}; ` : ''}claude mcp login ${quote(s.name)}`, done: onChanged
  })
  const remove = async (): Promise<void> => {
    if (!(await confirm(`Remove ${s.name}?`, 'Remove', 'It is also gone in the terminal. A stored sign-in for it is deleted.'))) return
    const done = await attempt(call('mcp.act', { action: 'remove', name: s.name, scope: s.scope as Scope, ...(folder ? { cwd: folder } : {}) }))
    if (done) notify({ tone: done.ok ? 'success' : 'error', text: done.ok ? `${s.name} is removed` : 'It was not removed', detail: done.ok ? '' : done.message })
    onChanged()
  }
  return (
    <div className="item server">
      <Plug size={17} />
      <div className="item-text">
        <div><b>{s.name}</b> <Chip {...(tone ? { tone } : {})}>{name}</Chip> <span className="muted">{SCOPES[s.scope ?? ''] ?? s.scope}</span></div>
        {s.command && <div className="muted mono cut">{s.command}</div>}
        {s.error && <div className="red">{s.error}</div>}
        {(s.tools?.length ?? 0) > 0 && <button type="button" className="text-button" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronRight size={13} className={cx('turn', open && 'open')} />{plural(s.tools!.length, 'tool')}</button>}
        {open && <ul className="tool-names">{s.tools!.map((t) => <li key={t.name}><b className="mono">{t.name}</b> <span className="muted">{t.description}</span></li>)}</ul>}
      </div>
      {s.status === 'needs-auth' && (s.scope === 'claudeai' ? <span className="muted">Sign in on claude.ai</span> : <Button size="small" icon={KeyRound} onClick={signIn}>Sign in</Button>)}
      {mine && <IconButton icon={Trash2} size={15} label="Remove" onClick={() => void remove()} />}
    </div>
  )
}

function AddServer({ folder, onDone }: { folder: string | undefined; onDone(changed: boolean): void }): ReactNode {
  const [kind, setKind] = useState<'web' | 'program'>('web')
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  const [transport, setTransport] = useState<'http' | 'sse'>('http')
  const [command, setCommand] = useState('')
  const [env, setEnv] = useState('')
  const [scope, setScope] = useState<Scope>(folder ? 'local' : 'user')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  // Splits like a shell would, without ever starting one.
  const parts = [...command.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!)
  const ready = /^[\w-]+$/.test(name) && (kind === 'web' ? /^https?:\/\/\S+/.test(url) : parts.length > 0)
  const add = async (): Promise<void> => {
    setBusy(true)
    const done = await attempt(call('mcp.act', { action: 'add', name, scope, ...(folder ? { cwd: folder } : {}), ...(kind === 'web' ? { url, transport } : { command: parts[0]!, args: parts.slice(1), env: Object.fromEntries(parseEnv(env).map((v) => [v.name, v.value])) }) }))
    setBusy(false)
    if (!done) return
    if (!done.ok) return setError(done.message)
    notify({ tone: 'success', text: `${name} is added`, detail: 'Open chats use it after /restart.' })
    onDone(true)
  }
  return (
    <form className="panel" onSubmit={(e) => { e.preventDefault(); if (ready) void add() }}>
      <div className="dialog-tools"><Segmented label="Kind of server" value={kind} options={[{ id: 'web', label: 'Web address' }, { id: 'program', label: 'Program on this PC' }]} onChange={setKind} /></div>
      <label className="field"><span>Name</span><TextInput autoFocus value={name} placeholder="sentry" onChange={(e) => setName(e.target.value)} /></label>
      {kind === 'web' ? (
        <div className="field"><span>Address</span><div className="field-line"><TextInput value={url} placeholder="https://mcp.example.com/mcp" aria-label="Address" onChange={(e) => setUrl(e.target.value)} /><Select label="Transport" value={transport} options={[{ id: 'http', label: 'HTTP' }, { id: 'sse', label: 'SSE (older)' }]} onChange={setTransport} /></div></div>
      ) : (
        <>
          <label className="field"><span>Command</span><TextInput className="mono" value={command} placeholder="npx -y @example/server" onChange={(e) => setCommand(e.target.value)} /></label>
          <label className="field"><span>Variables, one per line</span><textarea className="text-input mono" rows={2} value={env} placeholder="API_URL=https://example.com" onChange={(e) => setEnv(e.target.value)} /></label>
          <p className="muted">Keys you write here are stored in the Claude Code settings in plain text.</p>
        </>
      )}
      <div className="field"><span>For</span><Select label="For" value={scope} options={[{ id: 'user', label: SCOPES['user']! }, ...(folder ? [{ id: 'local' as const, label: SCOPES['local']! }, { id: 'project' as const, label: SCOPES['project']!, detail: 'Written to .mcp.json' }] : [])]} onChange={setScope} /></div>
      {error && <div className="notice-row error">{error}</div>}
      <div className="field-line"><span className="grow" /><Button onClick={() => onDone(false)}>Cancel</Button><Button tone="primary" busy={busy} disabled={!ready} onClick={() => void add()}>Add</Button></div>
    </form>
  )
}

// Status, hooks, shortcuts and commands: things to read.
import { FolderOpen, Search } from 'lucide-react'
import { useMemo, useState, type ReactNode } from 'react'
import { menuCommands } from '../../shared/commands.ts'
import { effortName, modeName } from '../../shared/defaults.ts'
import { modelOf, PROVIDERS, useCapabilities } from '../chat/pickers.tsx'
import { call } from '../lib/api.ts'
import { SHORTCUTS } from '../lib/keys.ts'
import { openIn } from '../lib/open.ts'
import { closeDialog, useApp, type Dialog } from '../state/app.ts'
import { useChat, useMeta } from '../state/chats.ts'
import { Button, Empty, Keys, Loading, Segmented } from '../ui/basics.tsx'
import { DialogFrame } from '../ui/dialog.tsx'
import { baseName, fullTime, fuzzy, plural, tokens, useLoad } from '../lib/util.ts'

export function StatusDialog({ dialog: d }: { dialog: Extract<Dialog, { kind: 'status' }> }): ReactNode {
  const info = useApp((s) => s.info)
  const accounts = useApp((s) => s.accounts)
  const codex = useApp((s) => s.codex)
  const meta = useMeta(d.id)
  const state = useChat(d.id)?.state
  const claude = useCapabilities('claude', meta?.cwd)
  const models = meta?.provider === 'codex' ? codex.models : (claude?.models ?? [])
  const account = accounts.accounts.find((a) => a.active)
  const line = (name: string, value: ReactNode): ReactNode => (value === undefined || value === '' || value === false ? null : <tr key={name}><th>{name}</th><td>{value}</td></tr>)
  return (
    <DialogFrame title={d.id ? 'Status' : 'About MultiCode'} className="medium" onClose={() => closeDialog(d)} footer={<><Button icon={FolderOpen} onClick={() => info && void openIn(undefined, info.dataFolder, 'explorer')}>Data folder</Button><span className="grow" /><Button tone="primary" data-first onClick={() => closeDialog(d)}>Close</Button></>}>
      <table className="facts">
        <tbody>
          {meta && (
            <>
              {line('Chat', meta.title)}
              {line('Session', <span className="mono">{meta.id}</span>)}
              {line('Folder', <span className="mono">{meta.cwd}</span>)}
              {line('Branch', meta.worktree?.branch ?? meta.branch)}
              {line('Provider', PROVIDERS[meta.provider])}
              {line('Model', modelOf(models, state?.model ?? meta.model)?.name ?? state?.model ?? meta.model)}
              {line('Effort', effortName(state?.effort))}
              {line('Permission mode', modeName(state?.mode ?? 'default'))}
              {line('Context', state?.context && `${tokens(state.context.used)} of ${tokens(state.context.max)} tokens (${Math.round(state.context.percent)}%)`)}
              {line('MCP servers', state?.mcp && `${state.mcp.filter((m) => m.status === 'connected').length} of ${state.mcp.length} connected`)}
              {line('Started', fullTime(meta.createdAt))}
              {line('Process', state?.live ? 'Running' : 'Starts with the next message')}
            </>
          )}
          {line('Account', account && `${account.label}${account.plan ? ` · ${account.plan}` : ''}`)}
          {line('MultiCode', info?.version)}
          {line('Claude Code', info ? (info.claudeFound ? info.claudeVersion : 'Not found') : '')}
          {line('Codex', codex.status === 'missing' ? 'Not installed' : (codex.version ?? info?.codexVersion))}
          {!d.id && line('Electron', info?.electron)}
          {!d.id && line('Claude CLI', <span className="mono">{info?.claudePath}</span>)}
          {!d.id && line('cswap', <span className="mono">{accounts.status === 'missing' ? 'Not found' : info?.cswapPath}</span>)}
        </tbody>
      </table>
      {!d.id && <p className="muted">MultiCode is a personal app and not made by Anthropic or OpenAI. It sends no usage data anywhere.</p>}
    </DialogFrame>
  )
}

export function HooksDialog({ dialog: d }: { dialog: Extract<Dialog, { kind: 'hooks' }> }): ReactNode {
  const hooks = useLoad(() => call('hooks.list', d.folder ? { cwd: d.folder } : {}), d.folder)
  return (
    <DialogFrame title="Hooks" className="wide" onClose={() => closeDialog(d)} footer={<Button data-first onClick={() => closeDialog(d)}>Close</Button>}>
      <p className="muted">Commands that Claude Code runs by itself at certain points{d.folder ? `, as set up for ${baseName(d.folder)}` : ''}. They are written in the settings files; ask Claude to change one, or open the file.</p>
      {!hooks.value ? hooks.error ? <Empty title="The hooks could not be read">{hooks.error}</Empty> : <Loading /> : hooks.value.length === 0 ? <Empty title="No hooks are set up" /> : (
        <table className="list-table">
          <thead><tr><th>When</th><th>For</th><th>Command</th><th>Where</th></tr></thead>
          <tbody>{hooks.value.map((h, n) => <tr key={n}><td>{h.event}</td><td>{h.matcher || <span className="muted">everything</span>}</td><td className="mono wrap">{h.command}</td><td><button type="button" className="text-link" title={h.file} onClick={() => void openIn(undefined, h.file, 'default')}>{h.scope}</button></td></tr>)}</tbody>
        </table>
      )}
    </DialogFrame>
  )
}

export function ShortcutsDialog({ dialog: d }: { dialog: Extract<Dialog, { kind: 'shortcuts' }> }): ReactNode {
  const [tab, setTab] = useState(d.tab ?? 'keys')
  const [query, setQuery] = useState('')
  const caps = useCapabilities('claude')
  const commands = useMemo(() => menuCommands(caps?.commands ?? []), [caps])
  const fits = (text: string): boolean => !query.trim() || (fuzzy(text, query) ?? 0) > 6
  const groups = ['Sessions', 'Panes', 'Message', 'App'] as const
  return (
    <DialogFrame title={tab === 'keys' ? 'Keyboard shortcuts' : 'Commands'} className="wide shortcuts" onClose={() => closeDialog(d)}>
      <div className="dialog-tools">
        <Segmented label="What to list" value={tab} options={[{ id: 'keys', label: 'Shortcuts' }, { id: 'commands', label: 'Commands' }]} onChange={setTab} />
        <label className="search-field"><Search size={14} /><input data-first value={query} placeholder="Find" aria-label="Find" onChange={(e) => setQuery(e.target.value)} /></label>
      </div>
      {tab === 'keys' ? (
        <div className="shortcut-groups">
          {groups.map((g) => {
            const list = SHORTCUTS.filter((s) => s.group === g && fits(`${s.name} ${s.keys}`))
            return list.length > 0 && <section key={g}><h3>{g}</h3>{list.map((s) => <div key={s.keys} className="shortcut"><span>{s.name}</span><Keys keys={s.keys} /></div>)}</section>
          })}
        </div>
      ) : (
        <div className="command-list">
          <p className="muted">{plural(commands.length, 'command')} and skills. Type them in the message box after a slash.</p>
          {commands.filter((c) => fits(`${c.name} ${c.description ?? ''}`)).map((c) => <div key={c.name} className="command-line"><b className="mono">/{c.name}</b><span className="muted">{c.description}</span></div>)}
        </div>
      )}
    </DialogFrame>
  )
}

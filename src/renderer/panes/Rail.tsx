// Session details beside the chat: environment, changes, context, servers, results.
import { BookText, Brain, ChartNoAxesColumn, ChevronRight, File as FileIcon, FileDiff, Folder, Gauge, GitBranch, Globe, Image as ImageIcon, Laptop, X } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { totalsOf } from '../../shared/stats.ts'
import { call } from '../lib/api.ts'
import { fileMenu, openFile, openIn, openWeb } from '../lib/open.ts'
import { attempt, go, openDialog, useApp } from '../state/app.ts'
import { useChat, useMeta } from '../state/chats.ts'
import { showPane, useLayout } from '../state/layouts.ts'
import { outputsOf } from '../chat/blocks.ts'
import { Counts } from '../chat/Diff.tsx'
import { addFolder } from '../chat/pickers.tsx'
import { IconButton } from '../ui/basics.tsx'
import { menuAt } from '../ui/menu.tsx'
import { baseName, slashes, tokens, useLoad } from '../lib/util.ts'
import { costOf } from '../ui/tokens.tsx'
import { MiniPanes } from './Area.tsx'
import { PullRequests } from './PullRequests.tsx'

const driveOf = (path: string): string => /^[a-zA-Z]:/.exec(path)?.[0].toUpperCase().concat('\\') ?? ''

export function Rail({ id, width }: { id: string; width: number }): ReactNode {
  const meta = useMeta(id)!
  const chat = useChat(id)
  const environments = useApp((s) => s.environments)
  const layout = useLayout(id)
  const env = environments.find((e) => e.id === meta.environment)
  const state = chat?.state
  const memory = useLoad(() => call('memory.overview', { cwd: meta.cwd }), `${meta.cwd}${state?.status}`).value
  const changes = useLoad(() => call('changes.list', { id }), `${id}${state?.status === 'running'}`)
  const stats = useLoad(() => call('stats.chat', { id }), `${id}${state?.status === 'running'}${state?.costUsd}${state?.context?.at}`).value
  const used = stats && totalsOf(stats.models)
  const outputs = useMemo(() => outputsOf(chat?.timeline.items ?? []), [chat?.timeline.items])
  const [all, setAll] = useState(false)
  const [servers, setServers] = useState(state?.mcp)
  useEffect(() => setServers(state?.mcp), [state?.mcp])
  const trouble = (servers ?? []).filter((m) => m.status === 'needs-auth' || m.status === 'failed')
  const instructions = (memory?.files ?? []).filter((f) => f.exists && f.scope !== 'auto')
  const context = state?.context
  const folder = meta.worktree?.root ?? meta.cwd
  return (
    <aside className="rail" style={{ width }} aria-label="Session details">
      <h3>Environment</h3>
      <div className="rail-row"><Laptop size={17} strokeWidth={1.7} /><span>{env?.name ?? 'Local'}</span><span className="grow" />{!env && <button type="button" className="text-link" onClick={() => openDialog({ kind: 'environment', folder: meta.cwd })}>Save</button>}</div>
      <button type="button" className="rail-row" title={meta.cwd} onClick={() => showPane(id, 'files')} onContextMenu={(e) => menuAt(e, [{ label: 'Show in Explorer', onPick: () => void openIn(id, meta.cwd, 'explorer') }, { label: 'Add a folder', onPick: () => void addFolder(id, state?.live) }])}>
        <Folder size={17} strokeWidth={1.7} /><span>{meta.scratch ? 'Scratch folder' : baseName(folder)}<span className="muted"> · {driveOf(folder)}</span></span>
      </button>
      {meta.worktree && <div className="rail-row" title={meta.worktree.path}><GitBranch size={17} strokeWidth={1.7} /><span className="cut">{meta.worktree.branch}</span></div>}
      {(meta.extraDirs ?? []).map((dir) => (
        <div key={dir} className="rail-row" title={dir} onContextMenu={(e) => menuAt(e, [{ label: 'Remove this folder', onPick: () => void attempt(call('sessions.removeDir', { id, dir })) }])}>
          <Folder size={17} strokeWidth={1.7} /><span className="cut">{baseName(dir)}</span><span className="grow" /><IconButton icon={X} size={13} className="small" label="Remove this folder" onClick={() => void attempt(call('sessions.removeDir', { id, dir }))} />
        </div>
      ))}
      <button type="button" className="rail-row" onClick={() => go({ page: 'memory', folder: meta.cwd, section: 'instructions' })}><BookText size={17} strokeWidth={1.7} /><span>Instructions</span><span className="grow" /><span className="muted">{instructions.length || ''}</span></button>
      <button type="button" className="rail-row" onClick={() => go({ page: 'memory', folder: meta.cwd, section: 'memory' })}><Brain size={17} strokeWidth={1.7} /><span>Memory</span><span className="grow" />{memory?.autoEnabled === false && <span className="muted">off</span>}</button>
      {changes.value && changes.value.source !== 'none' && <button type="button" className="rail-row" onClick={() => showPane(id, 'changes')}><FileDiff size={17} strokeWidth={1.7} /><span>Changes</span><span className="grow" />{changes.value.files.length ? <Counts added={changes.value.added} removed={changes.value.removed} /> : <span className="muted">none</span>}</button>}
      {context && <button type="button" className="rail-row" onClick={() => document.querySelector<HTMLElement>(`[data-chat="${id}"] [data-picker="context"]`)?.click()}><Gauge size={17} strokeWidth={1.7} /><span>Context</span><span className="grow" /><span className="muted">{Math.round(context.percent)}% of {tokens(context.max)}</span></button>}
      {used && used.in + used.out > 0 && <button type="button" className="rail-row" data-tip="Tokens in and out, and the cost at API prices" onClick={() => openDialog({ kind: 'stats', id })}><ChartNoAxesColumn size={17} strokeWidth={1.7} /><span>Tokens</span><span className="grow" /><span className="muted">{tokens(used.in + used.out)} · {costOf(used)}</span></button>}
      <PullRequests chatId={id} />
      {(servers?.length ?? 0) > 0 && (
        <>
          <hr />
          <button type="button" className="rail-row head" onClick={() => go({ page: 'mcp', folder: meta.cwd })}><b>MCP servers</b><ChevronRight size={14} /><span className="grow" /><span className="muted">{trouble.length ? `${trouble.length} to reconnect` : `${servers!.filter((m) => m.status === 'connected').length} connected`}</span></button>
        </>
      )}
      {outputs.length > 0 && (
        <>
          <hr />
          <h3>Outputs</h3>
          {(all ? outputs : outputs.slice(0, 5)).map((o) => (
            <button key={o.path ?? o.url} type="button" className="rail-row" title={o.path ?? o.url} onClick={() => (o.path ? void openFile(id, slashes(o.path)) : void openWeb(id, o.url!, true))} onContextMenu={(e) => o.path && menuAt(e, fileMenu(id, o.path))}>
              {o.url ? <Globe size={17} strokeWidth={1.7} /> : /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(o.name) ? <ImageIcon size={17} strokeWidth={1.7} /> : <FileIcon size={17} strokeWidth={1.7} />}<span className="cut">{o.name}</span>
            </button>
          ))}
          {outputs.length > 5 && <button type="button" className="text-button muted" onClick={() => setAll(!all)}>{all ? 'Show less' : 'Show more'}</button>}
        </>
      )}
      {layout.mini.length > 0 && <><hr /><MiniPanes chatId={id} docked /></>}
    </aside>
  )
}

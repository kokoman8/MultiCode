// Tool calls: folded groups, single rows and what a row shows when it is open.
import { ArrowDownToLine, ChevronRight, CircleAlert, CircleSlash, Hourglass } from 'lucide-react'
import { memo, useContext, useState, type ReactNode } from 'react'
import type { ImageRef, ToolItem, ViewMode } from '../../shared/types.ts'
import { call } from '../lib/api.ts'
import { highlight } from '../lib/highlight.ts'
import { fileMenu, openFile, openWeb } from '../lib/open.ts'
import { attempt, openDialog } from '../state/app.ts'
import { metaOf } from '../state/chats.ts'
import { Button, Spinner } from '../ui/basics.tsx'
import { menuAt } from '../ui/menu.tsx'
import { cx, relative, seconds } from '../lib/util.ts'
import { describeGroup, look } from './describe.ts'
import { Counts, countsOf, Diff } from './Diff.tsx'
import { ChatContext, CopyButton, Markdown } from './Markdown.tsx'

const active = (t: ToolItem): boolean => t.status === 'pending' || t.status === 'running' || t.status === 'waiting'

export const ToolGroup = memo(function ToolGroup({ tools, view }: { tools: ToolItem[]; view: ViewMode }): ReactNode {
  const [open, setOpen] = useState<boolean>()
  if (view === 'verbose') return <div className="tool-list">{tools.map((t) => <ToolRow key={t.id} tool={t} start />)}</div>
  const group = describeGroup(tools)
  const shown = open ?? false
  const images = shown ? [] : tools.flatMap((t) => t.result?.images ?? [])
  if (tools.length === 1) return <div className="tool-list"><ToolRow tool={tools[0]!} /></div>
  return (
    <div className="tool-group">
      <button type="button" className={cx('tool-summary', group.running && 'busy')} aria-expanded={shown} onClick={() => setOpen(!shown)}>
        {group.running && <Spinner size={12} />}
        <span className="tool-words">{group.running ? look(group.running).doing : group.text}</span>
        <Counts added={group.added} removed={group.removed} />
        {group.failed > 0 && <span className="tool-failed">{group.failed} failed</span>}
        <ChevronRight size={14} className={cx('turn', shown && 'open')} />
      </button>
      {shown && <div className="tool-list nested">{tools.map((t) => <ToolRow key={t.id} tool={t} />)}</div>}
      {images.length > 0 && <Thumbs images={images} />}
    </div>
  )
}, (a, b) => a.view === b.view && a.tools.length === b.tools.length && a.tools.every((t, n) => t === b.tools[n]))

export function Thumbs({ images, max = 6 }: { images: ImageRef[]; max?: number }): ReactNode {
  const shown = images.slice(0, max)
  return (
    <div className="thumbs">
      {shown.map((image, n) => (
        <button key={image.src} type="button" className="thumb" aria-label={`Enlarge ${image.name ?? `picture ${n + 1}`}`} onClick={() => openDialog({ kind: 'image', images, at: n })}>
          <img src={image.src} alt={image.name ?? ''} loading="lazy" decoding="async" />
          {n === max - 1 && images.length > max && <span>+{images.length - max}</span>}
        </button>
      ))}
    </div>
  )
}

export const ToolRow = memo(function ToolRow({ tool, start }: { tool: ToolItem; start?: boolean }): ReactNode {
  const chatId = useContext(ChatContext)
  const [open, setOpen] = useState(start ?? false)
  const l = look(tool)
  const busy = active(tool)
  const counts = l.family === 'edit' || l.family === 'create' || l.family === 'delete' ? countsOf(tool.result?.patch) : undefined
  const images = !open ? (tool.result?.images ?? []) : []
  const exit = tool.result?.exitCode
  return (
    <div className={cx('tool', tool.status, open && 'open')}>
      <button
        type="button" className={cx('tool-line', busy && 'busy')} aria-expanded={open} onClick={() => setOpen(!open)}
        onContextMenu={(e) => l.file && chatId && menuAt(e, fileMenu(chatId, l.line ? `${l.file}:${l.line}` : l.file))}
      >
        {busy && tool.status !== 'waiting' ? <Spinner size={13} /> : tool.status === 'waiting' ? <Hourglass size={14} className="tool-icon amber" /> : tool.status === 'error' ? <CircleAlert size={14} className="tool-icon red" /> : tool.status === 'denied' || tool.status === 'stopped' ? <CircleSlash size={14} className="tool-icon" /> : <l.icon size={14} className="tool-icon" />}
        <span className="tool-words" title={l.file}>{busy ? l.doing : l.done}</span>
        {counts && <Counts {...counts} />}
        {tool.status === 'waiting' && <span className="tool-side">waits for you</span>}
        {tool.status === 'denied' && <span className="tool-side">denied</span>}
        {tool.status === 'stopped' && <span className="tool-side">stopped</span>}
        {exit !== undefined && exit !== 0 && <span className="tool-side">exit code {exit}</span>}
        {busy && tool.elapsed !== undefined && tool.elapsed > 2 && <span className="tool-side">{seconds(tool.elapsed * 1000)}</span>}
        <ChevronRight size={14} className={cx('turn', open && 'open')} />
      </button>
      {open && <ToolBody tool={tool} />}
      {images.length > 0 && <Thumbs images={images} />}
    </div>
  )
})

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

export function Output({ tool, text }: { tool: ToolItem; text: string }): ReactNode {
  const chatId = useContext(ChatContext)
  const [all, setAll] = useState(false)
  const lines = text.split('\n')
  const cutHere = !all && lines.length > 24
  const more = tool.result?.fullLength
  if (!text.trim()) return null
  return (
    <div className={cx('tool-output', tool.status === 'error' && 'red')}>
      <CopyButton text={text} label="Copy output" />
      <pre>{cutHere ? lines.slice(0, 20).join('\n') : text}</pre>
      {cutHere && <button type="button" className="text-button" onClick={() => setAll(true)}>Show {lines.length - 20} more lines</button>}
      {more !== undefined && !cutHere && chatId && (
        <button type="button" className="text-button" onClick={() => void attempt(call('sessions.output', { id: chatId, itemId: tool.id, ...(tool.parent ? { parent: tool.parent } : {}) })).then((whole) => whole !== undefined && openDialog({ kind: 'text', title: 'Whole output', text: whole, mono: true }))}>
          Show the whole output ({Math.round(more / 1000).toLocaleString('en')} thousand characters)
        </button>
      )}
    </div>
  )
}

export function ToolBody({ tool }: { tool: ToolItem }): ReactNode {
  const chatId = useContext(ChatContext)
  const { name, input, result } = tool
  const cwd = (chatId && metaOf(chatId)?.cwd) || ''
  const path = str(input['file_path']) || str(input['notebook_path'])
  const pathLine = path && (
    <button type="button" className="tool-path" onClick={() => chatId && void openFile(chatId, path, 'files')} onContextMenu={(e) => chatId && menuAt(e, fileMenu(chatId, path))}>{relative(path, cwd)}</button>
  )
  const images = result?.images?.length ? <Thumbs images={result.images} max={40} /> : null

  if (name === 'Bash' || name === 'PowerShell' || name === 'Shell') {
    const command = str(input['command'])
    const html = highlight(command, name === 'Bash' ? 'bash' : 'powershell')
    return (
      <div className="tool-body">
        <div className="tool-command">
          <CopyButton text={command} label="Copy command" />
          <pre>{html === undefined ? command : <code dangerouslySetInnerHTML={{ __html: html }} />}</pre>
        </div>
        {result && <Output tool={tool} text={result.text} />}
        {tool.status === 'running' && chatId && !input['run_in_background'] && <Button size="small" icon={ArrowDownToLine} onClick={() => void attempt(call('sessions.background', { id: chatId, toolUseId: tool.id }))}>Move to background</Button>}
        {images}
      </div>
    )
  }
  if (name === 'Edit' || name === 'MultiEdit' || name === 'Write' || name === 'NotebookEdit' || name === 'Delete') {
    const content = str(input['content'])
    return (
      <div className="tool-body">
        {pathLine}
        {result?.patch ? <Diff hunks={result.patch} path={path} limit={200} /> : content && !result ? <pre className="tool-raw">{content.slice(-4000)}</pre> : null}
        {result?.text && <Output tool={tool} text={result.text} />}
      </div>
    )
  }
  if (name === 'Read') {
    const facts = result?.data as { numLines?: number; startLine?: number; totalLines?: number } | undefined
    return (
      <div className="tool-body">
        {pathLine}
        {facts?.numLines !== undefined && <div className="tool-fact">Lines {facts.startLine ?? 1} to {(facts.startLine ?? 1) + facts.numLines - 1}{facts.totalLines ? ` of ${facts.totalLines.toLocaleString('en')}` : ''}</div>}
        {images ?? (result?.text && <Output tool={tool} text={result.text} />)}
      </div>
    )
  }
  if (result?.links?.length) {
    return (
      <div className="tool-body">
        <ul className="tool-links">
          {result.links.map((l, n) => <li key={n}><a className="link" href={l.url} title={l.url} onClick={(e) => (e.preventDefault(), void openWeb(chatId, l.url, e.ctrlKey))}>{l.title}</a> <span className="muted">{l.url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0]}</span></li>)}
        </ul>
        {name === 'WebFetch' && result.text && <div className="tool-markdown"><Markdown text={result.text.slice(0, 6000)} /></div>}
      </div>
    )
  }
  const args = Object.entries(input).filter(([, v]) => v !== undefined && v !== '')
  return (
    <div className="tool-body">
      {args.length > 0 && (
        <dl className="tool-args">
          {args.map(([key, value]) => {
            const text = typeof value === 'string' ? value : JSON.stringify(value, null, 1)
            return <div key={key}><dt>{key.replaceAll('_', ' ')}</dt><dd>{text.length > 1500 ? `${text.slice(0, 1500)}…` : text}</dd></div>
          })}
        </dl>
      )}
      {args.length === 0 && tool.partial && <pre className="tool-raw">{tool.partial.slice(-2000)}</pre>}
      {result?.text && <Output tool={tool} text={result.text} />}
      {images}
    </div>
  )
}

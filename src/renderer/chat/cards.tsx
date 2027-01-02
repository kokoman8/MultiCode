// Cards inside the chat: questions, plans, subagents, files, widgets, follow-up tasks.
import { modelName } from '../../shared/models.ts'
import { Bot, Check, ChevronDown, ChevronRight, Circle, CircleCheck, CircleDot, CircleX, ClipboardList, ExternalLink, File, FileText, Globe, Image as ImageIcon, MessageCircleQuestion, PanelRightOpen, Square, X } from 'lucide-react'
import { memo, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Attachment, FileCard, ImageRef, TodoItem, ToolItem } from '../../shared/types.ts'
import { call } from '../lib/api.ts'
import { fileMenu, openFile, openIn, openWeb } from '../lib/open.ts'
import { attempt, createChat, focusedChat, notify, openChat, openDialog, useApp } from '../state/app.ts'
import { focusBox, insertText, metaOf, sendMessage, setDraft, useChat } from '../state/chats.ts'
import { showPane } from '../state/layouts.ts'
import { Button, Chip, IconButton, Spinner } from '../ui/basics.tsx'
import { menuAt, openMenu } from '../ui/menu.tsx'
import { bytes, cx, keep, plural, recall, seconds, tokens, useNow } from '../lib/util.ts'
import { ChatContext, Markdown } from './Markdown.tsx'
import type { Card } from './blocks.ts'
import { cardOf } from './blocks.ts'

const str = (value: unknown): string => (typeof value === 'string' ? value : '')
const list = <T,>(value: unknown): T[] => (Array.isArray(value) ? (value as T[]) : [])

export const ToolCard = memo(function ToolCard({ card, tool, current }: { card: Card; tool: ToolItem; current: boolean }): ReactNode {
  switch (card) {
    case 'question': return <QuestionCard tool={tool} />
    case 'plan': return <PlanCard tool={tool} />
    case 'agent': return <AgentCard tool={tool} />
    case 'files': return <FilesCard tool={tool} />
    case 'widget': return <WidgetCard tool={tool} />
    case 'next': return <NextCard tool={tool} current={current} />
    case 'task': return <TaskCards tools={[tool]} />
    case 'chapter': return <div className="divider chapter"><span>{str(tool.input['title'])}</span></div>
    case 'review': return <ReviewCard tool={tool} />
    case 'artifact': return <ArtifactCard tool={tool} />
    case 'todos': return <TodoSummary tool={tool} />
  }
})

// ---------------------------------------------------------------- dismissed cards

const dismissed = new Set(recall<string[]>('dismissed', []))
function useDismissed(id: string): [gone: boolean, dismiss: () => void] {
  const [gone, setGone] = useState(() => dismissed.has(id))
  return [gone, () => {
    dismissed.add(id)
    keep('dismissed', [...dismissed].slice(-400))
    setGone(true)
  }]
}

// ---------------------------------------------------------------- questions and plans, after they were answered

function QuestionCard({ tool }: { tool: ToolItem }): ReactNode {
  const questions = list<{ question: string; header?: string }>(tool.input['questions'])
  const answers = tool.result?.answers ?? {}
  if (tool.status === 'waiting' || tool.status === 'running' || tool.status === 'pending') return <div className="card-line"><MessageCircleQuestion size={15} /> {questions.length > 1 ? `${questions.length} questions wait for you below` : 'A question waits for you below'}</div>
  return (
    <div className="card answered">
      {questions.map((q, n) => (
        <div key={n}>
          <div className="muted">{q.question}</div>
          <div>{answers[q.question] ?? <span className="muted">{tool.status === 'stopped' ? 'Stopped' : 'Not answered'}</span>}</div>
        </div>
      ))}
    </div>
  )
}

function PlanCard({ tool }: { tool: ToolItem }): ReactNode {
  const chatId = useContext(ChatContext)
  const [open, setOpen] = useState(false)
  const plan = str(tool.input['plan']) || str((tool.result?.data as { plan?: string } | undefined)?.plan)
  const waiting = tool.status === 'waiting' || tool.status === 'running' || tool.status === 'pending'
  const state = waiting ? 'Waiting for you' : tool.status === 'done' ? 'Approved' : 'Sent back'
  return (
    <div className="card plan-card">
      <div className="card-head">
        <ClipboardList size={15} />
        <b>Plan</b>
        <Chip {...(tool.status === 'done' ? { tone: 'green' as const } : waiting ? { tone: 'amber' as const } : {})}>{state}</Chip>
        <span className="grow" />
        {chatId && <Button size="small" tone="ghost" icon={PanelRightOpen} onClick={() => showPane(chatId, 'plan')}>Open</Button>}
      </div>
      {plan && !waiting && (
        <>
          <div className={cx('plan-text', !open && 'folded')}><Markdown text={plan} /></div>
          <button type="button" className="text-button" onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show whole plan'}</button>
        </>
      )}
    </div>
  )
}

// ---------------------------------------------------------------- subagents

export function AgentCard({ tool }: { tool: ToolItem }): ReactNode {
  const chatId = useContext(ChatContext)
  const sub = tool.subagent
  const running = sub ? sub.status === 'running' : tool.status === 'running' || tool.status === 'pending'
  const now = useNow(running ? 1000 : 3_600_000)
  const took = sub?.durationMs ?? (tool.endedAt ? tool.endedAt - tool.at : running ? now - tool.at : undefined)
  const title = sub?.description ?? (str(tool.input['description']) || 'Subagent')
  const type = sub?.agentType ?? str(tool.input['subagent_type'])
  const bad = sub?.status === 'failed' || (!sub && tool.status === 'error')
  const model = sub?.model
  const facts = [model ? modelName(model) : running ? 'Checking model' : 'Model unavailable', sub?.toolUses ? plural(sub.toolUses, 'tool call') : '', sub?.tokens ? `${tokens(sub.tokens)} tokens` : '', took !== undefined && took > 900 ? seconds(took) : ''].filter(Boolean)
  return (
    <div className="card agent-card">
      <button type="button" className="agent-line" onClick={() => chatId && showPane(chatId, 'subagent', tool.id, title)}>
        <span className="agent-icon">{running ? <Spinner size={15} /> : bad ? <CircleX size={16} className="red" /> : sub?.status === 'stopped' || tool.status === 'stopped' ? <Square size={14} /> : <Bot size={16} />}</span>
        <span className="agent-text">
          <span className="agent-title">{title}{type && type !== 'general-purpose' && <Chip>{type}</Chip>}{sub?.background && <Chip>background</Chip>}</span>
          <span className="muted">{running ? (sub?.lastTool ?? tool.progress ?? 'Starting') : bad ? 'Failed' : sub?.status === 'stopped' ? 'Stopped' : 'Done'}{facts.length > 0 && ` · ${facts.join(' · ')}`}</span>
        </span>
        <ChevronRight size={15} />
      </button>
      {running && chatId && sub?.taskId && <IconButton icon={Square} size={13} label="Stop this subagent" onClick={() => void attempt(call('sessions.stopTask', { id: chatId, taskId: sub.taskId! }))} />}
    </div>
  )
}

// ---------------------------------------------------------------- files

const iconFor = (file: FileCard): typeof File => (file.mediaType?.startsWith('image/') ? ImageIcon : /\.html?$/i.test(file.name) ? Globe : /\.(pdf|docx?|md|txt)$/i.test(file.name) ? FileText : File)

export function FileCardRow({ file }: { file: FileCard }): ReactNode {
  const chatId = useContext(ChatContext)
  const Icon = iconFor(file)
  if (!chatId) return null
  return (
    <div className="card file-card" onContextMenu={(e) => menuAt(e, fileMenu(chatId, file.path))}>
      <button type="button" className="file-card-main" onClick={() => void openFile(chatId, file.path)}>
        <span className="file-icon"><Icon size={18} strokeWidth={1.6} /></span>
        <span><b>{file.name}</b><span className="muted">{[file.name.includes('.') ? file.name.split('.').pop()!.toUpperCase() : 'File', file.size !== undefined ? bytes(file.size) : ''].filter(Boolean).join(' · ')}</span></span>
      </button>
      <Button size="small" onClick={() => void openIn(chatId, file.path, 'default')}>Open</Button>
      <IconButton icon={ChevronDown} label="More" onClick={(e) => openMenu(e.currentTarget, fileMenu(chatId, file.path), { align: 'end' })} />
    </div>
  )
}

function FilesCard({ tool }: { tool: ToolItem }): ReactNode {
  const chatId = useContext(ChatContext)
  const listed = tool.result?.files ?? []
  const [known, setKnown] = useState<Attachment[]>([])
  const paths = listed.map((f) => f.path).join('\n')
  useEffect(() => {
    if (!chatId || !paths) return
    let alive = true
    void Promise.all(paths.split('\n').map(async (path): Promise<Attachment> => {
      const found = await call('files.resolve', { sessionId: chatId, path })
      const [file] = found.exists ? await call('files.describe', { paths: [found.path], sessionId: chatId }) : []
      return { kind: 'file', name: path, ...file, path }
    })).then((all) => alive && setKnown(all), () => {})
    return () => {
      alive = false
    }
  }, [chatId, paths])
  const files = listed.map((f): FileCard => {
    const file = known.find((k) => k.path === f.path)
    return { ...f, ...(file?.size !== undefined ? { size: file.size } : {}), ...(file?.mediaType ? { mediaType: file.mediaType } : {}) }
  })
  const images: ImageRef[] = tool.result?.images ?? (tool.input['display'] === 'attach' ? [] : known.flatMap((k) => (k.src ? [{ src: k.src, mediaType: k.mediaType ?? 'image/png', name: k.name }] : [])))
  const caption = str(tool.input['caption'])
  if (tool.status !== 'done') return <div className="card-line">{tool.status === 'error' ? `A file could not be shown: ${tool.result?.text ?? ''}` : <><Spinner size={12} /> Preparing a file</>}</div>
  const shownAsImage = new Set(images.map((i) => i.name))
  return (
    <div className="files-card">
      {images.map((image, n) => (
        <button key={image.src} type="button" className="big-image" aria-label={`Enlarge ${image.name ?? 'picture'}`} onClick={() => openDialog({ kind: 'image', images, at: n })}>
          <img src={image.src} alt={image.name ?? caption} loading="lazy" />
        </button>
      ))}
      {files.filter((f) => !shownAsImage.has(f.name)).map((file) => <FileCardRow key={file.path} file={file} />)}
      {caption && <div className="caption">{caption}</div>}
    </div>
  )
}

function ArtifactCard({ tool }: { tool: ToolItem }): ReactNode {
  const chatId = useContext(ChatContext)
  const link = tool.result?.links?.[0]
  const title = str(tool.input['title']) || link?.title || 'Published page'
  if (!link) return <div className="card-line">{tool.status === 'running' ? <><Spinner size={12} /> Publishing {title}</> : `${title}: no link came back`}</div>
  return (
    <div className="card file-card">
      <button type="button" className="file-card-main" onClick={() => void openWeb(chatId, link.url, true)}>
        <span className="file-icon"><Globe size={18} strokeWidth={1.6} /></span>
        <span><b>{title}</b><span className="muted">{link.url.replace(/^https?:\/\//, '')}</span></span>
      </button>
      <Button size="small" icon={ExternalLink} onClick={() => void openWeb(chatId, link.url, true)}>Open</Button>
    </div>
  )
}

// ---------------------------------------------------------------- widgets

function WidgetCard({ tool }: { tool: ToolItem }): ReactNode {
  const chatId = useContext(ChatContext)
  const dark = useApp((s) => s.dark)
  const frame = useRef<HTMLIFrameElement>(null)
  const [first] = useState(dark)
  const [height, setHeight] = useState(() => Number(tool.input['height']) || 220)
  const ready = tool.status === 'done'
  const code = str(tool.input['code']) || str(tool.input['widget_code'])
  useEffect(() => frame.current?.contentWindow?.postMessage({ theme: dark ? 'dark' : 'light' }, '*'), [dark])
  useEffect(() => {
    if (!ready || !chatId) return
    const hear = (e: MessageEvent): void => {
      // Only this frame may talk to this card.
      if (e.source !== frame.current?.contentWindow) return
      const message = e.data as { switchboard?: string; value?: unknown } | null
      if (message?.switchboard === 'height' && typeof message.value === 'number') setHeight(Math.min(1600, Math.max(40, Math.ceil(message.value))))
      // A widget can only fill the message box. Sending stays with me.
      else if (message?.switchboard === 'prompt') insertText(chatId, String(message.value).slice(0, 4000))
      else if (message?.switchboard === 'link' && /^https?:\/\//i.test(String(message.value))) void openWeb(chatId, String(message.value))
    }
    addEventListener('message', hear)
    return () => removeEventListener('message', hear)
  }, [ready, chatId])
  if (!ready || !code || !chatId) return <div className="card-line">{tool.status === 'error' || tool.status === 'denied' ? 'A drawing could not be shown' : <><Spinner size={12} /> Drawing {str(tool.input['title']).replaceAll('_', ' ')}</>}</div>
  return <iframe ref={frame} className="widget" title={str(tool.input['title']) || 'Widget'} sandbox="allow-scripts" src={`sb-widget://w/${encodeURIComponent(chatId)}/${encodeURIComponent(tool.id)}?theme=${first ? 'dark' : 'light'}`} style={{ height }} />
}

// ---------------------------------------------------------------- what could come next

const APP_ACTIONS: Record<string, string> = { commit: 'Commit the changes', create_pr: 'Open a pull request', merge: 'Merge the pull request', fix_ci: 'Fix the failing checks', address_comments: 'Address the review comments', resolve_conflicts: 'Resolve the merge conflicts', verify: 'Check it in the running app' }

function NextCard({ tool, current }: { tool: ToolItem; current: boolean }): ReactNode {
  const chatId = useContext(ChatContext)
  const chat = useChat(chatId)
  const question = str(tool.input['question']) || str(tool.input['ask'])
  const actions = list<{ label?: string; prompt?: string; action?: string }>(tool.input['actions'])
    .map((a) => ({ label: a.label || APP_ACTIONS[a.action ?? ''] || '', prompt: a.prompt || a.label || APP_ACTIONS[a.action ?? ''] || '' }))
    .filter((a) => a.label)
    .slice(0, 3)
  const usable = current && chat?.state.status !== 'running' && chat?.state.status !== 'starting' && !chat?.state.pending.length
  const send = (prompt: string): void => void (chatId && sendMessage(chatId, prompt, [], 'button'))
  useEffect(() => {
    if (!usable || !actions[0]) return
    const key = (e: KeyboardEvent): void => {
      const box = document.activeElement as HTMLTextAreaElement | null
      const typing = box?.closest('.composer') && box.value?.trim()
      if (e.key !== 'Enter' || !e.ctrlKey || typing || e.defaultPrevented || document.querySelector('.menu, .popover, .dialog-layer')) return
      // Nothing has the focus after a click on plain text; then the chat in front counts.
      if (!box || box === document.body ? focusedChat() !== chatId : !document.querySelector(`[data-chat="${chatId}"]`)?.contains(box)) return
      e.preventDefault()
      send(actions[0]!.prompt)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [usable, tool.id])
  return (
    <div className="card next-card">
      <div className="muted">{str(tool.input['recap'])}</div>
      {current && question && <div className="next-question">{question}</div>}
      {current && actions.length > 0 && (
        <div className="next-actions">
          {actions.map((a, n) => (
            <Button key={n} tone={n === 0 ? 'primary' : 'plain'} disabled={!usable} title={a.prompt !== a.label ? a.prompt : undefined} {...(n === 0 ? { keys: 'Ctrl+Enter' } : {})} onClick={() => send(a.prompt)} onContextMenu={(e) => menuAt(e, [{ label: 'Edit before sending', onPick: () => chatId && (setDraft(chatId, { text: a.prompt }), focusBox(chatId)) }])}>
              {a.label}
            </Button>
          ))}
        </div>
      )}
    </div>
  )
}

export function TaskCards({ tools }: { tools: ToolItem[] }): ReactNode {
  const chatId = useContext(ChatContext)
  const [started, setStarted] = useState<Record<string, string>>(() => recall('started-tasks', {}))
  const open = tools.filter((t) => t.status === 'done' && !started[t.id])
  if (!chatId) return null
  const start = async (tool: ToolItem, how: 'split' | 'none' = 'none'): Promise<void> => {
    const meta = metaOf(chatId)
    const { title, prompt } = taskOf(tool)
    const id = await createChat({ provider: 'claude', text: prompt, title, parentId: chatId, ...(meta?.cwd ? { cwd: meta.cwd } : {}), ...(meta?.provider === 'claude' && meta.model ? { model: meta.model } : {}), ...(meta?.effort ? { effort: meta.effort } : {}), ...(meta?.mode && meta.mode !== 'bypassPermissions' ? { mode: meta.mode } : {}) }, how)
    if (!id) return
    setStarted((s) => {
      const next = { ...recall<Record<string, string>>('started-tasks', {}), ...s, [tool.id]: id }
      keep('started-tasks', Object.fromEntries(Object.entries(next).slice(-200)))
      return next
    })
    notify({ tone: 'success', text: `Started “${title}”`, sessionId: id })
  }
  return (
    <div className="task-cards">
      {tools.map((t) => <TaskCard key={t.id} tool={t} chatId={chatId} started={started[t.id]} onStart={start} />)}
      {open.length > 1 && <Button size="small" onClick={() => void Promise.all(open.map((t) => start(t)))}>Start all {open.length}</Button>}
    </div>
  )
}

const taskOf = (tool: ToolItem): { title: string; summary: string; prompt: string } => {
  const { input } = tool
  return { title: str(input['title']) || 'Follow-up', summary: str(input['summary']) || str(input['tldr']) || str(input['background']), prompt: str(input['prompt']) || str(input['brief']) || str(input['summary']) || str(input['title']) }
}

function TaskCard({ tool, chatId, started, onStart }: { tool: ToolItem; chatId: string; started: string | undefined; onStart(tool: ToolItem, how?: 'split' | 'none'): Promise<void> }): ReactNode {
  const [gone, dismiss] = useDismissed(tool.id)
  const [open, setOpen] = useState(false)
  const { title, summary, prompt } = taskOf(tool)
  if (gone || tool.status === 'error') return null
  return (
    <div className="card task-card">
      <div className="card-head">
        <span className="chip-label">Suggested task</span>
        <span className="grow" />
        <IconButton icon={X} size={14} label="Dismiss" onClick={dismiss} />
      </div>
      <b>{title}</b>
      {summary && <div className="muted">{summary}</div>}
      {open && <div className="task-prompt"><Markdown text={prompt} /></div>}
      <div className="next-actions">
        {started ? <Button size="small" onClick={() => openChat(started)}>Open chat</Button> : (
          <>
            <Button size="small" tone="primary" onClick={() => void onStart(tool)}>Start session</Button>
            <Button size="small" onClick={() => openDialog({ kind: 'task', from: chatId, title, prompt })}>Options</Button>
            <Button size="small" onClick={() => (dismiss(), void sendMessage(chatId, prompt, [], 'button'))}>Do it here</Button>
          </>
        )}
        <button type="button" className="text-button" onClick={() => setOpen(!open)}>{open ? 'Hide details' : 'Details'}</button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- code review

export interface Finding {
  file: string
  line?: number
  summary: string
  failure_scenario?: string
  severity?: 'important' | 'pre_existing' | 'nit'
  category?: string
  verdict?: string
  outcome?: string
}
const SEVERITY: Record<string, { name: string; tone?: 'red' | 'amber' }> = { important: { name: 'Important', tone: 'red' }, pre_existing: { name: 'Was there before', tone: 'amber' }, nit: { name: 'Minor' } }

function ReviewCard({ tool }: { tool: ToolItem }): ReactNode {
  const chatId = useContext(ChatContext)
  const findings = list<Finding>(tool.input['findings'])
  const [skipped, setSkipped] = useState<number[]>(() => recall(`review-${tool.id}`, []))
  const skip = (n: number): void => {
    const next = [...skipped, n]
    setSkipped(next)
    keep(`review-${tool.id}`, next)
  }
  if (!chatId) return null
  if (tool.status === 'running' || tool.status === 'pending') return <div className="card-line"><Spinner size={12} /> Collecting the findings</div>
  if (findings.length === 0) return <div className="card card-line"><CircleCheck size={16} className="green" /> The review found no problems</div>
  const left = findings.map((f, n) => ({ f, n })).filter(({ n }) => !skipped.includes(n))
  const words = (all: Finding[]): string => ['Please fix these findings from the review:', ...all.map((f) => `- ${f.file}${f.line ? `:${f.line}` : ''}: ${f.summary}${f.failure_scenario ? ` (${f.failure_scenario})` : ''}`)].join('\n')
  const fixed = findings.some((f) => f.outcome)
  return (
    <div className="card review-card">
      <div className="card-head">
        <b>Code review</b>
        <span className="muted">{plural(findings.length, 'finding')}</span>
        <span className="grow" />
        <Button size="small" tone="ghost" onClick={() => showPane(chatId, 'changes')}>Walk through in changes</Button>
      </div>
      {left.map(({ f, n }) => (
        <FindingRow key={n} finding={f} actions={!fixed && (
          <>
            <Button size="small" onClick={() => (skip(n), void sendMessage(chatId, words([f]), [], 'button'))}>Fix this one</Button>
            <Button size="small" tone="ghost" onClick={() => skip(n)}>Dismiss</Button>
          </>
        )} />
      ))}
      {left.length === 0 && <div className="muted">All findings are settled.</div>}
      {!fixed && left.length > 0 && (
        <div className="next-actions">
          <Button tone="primary" onClick={() => void sendMessage(chatId, words(left.map(({ f }) => f)), [], 'button')}>{left.length === findings.length ? 'Apply fixes' : `Apply ${plural(left.length, 'fix', 'fixes')}`}</Button>
        </div>
      )}
    </div>
  )
}

const OUTCOMES: Record<string, string> = { fixed: 'Fixed', skipped: 'Skipped', no_change_needed: 'No change needed' }
export function FindingRow({ finding: f, actions }: { finding: Finding; actions?: ReactNode }): ReactNode {
  const chatId = useContext(ChatContext)
  const [open, setOpen] = useState(false)
  const severity = SEVERITY[f.severity ?? '']
  return (
    <div className="finding">
      <div className="finding-head">
        {severity && <Chip {...(severity.tone ? { tone: severity.tone } : {})}>{severity.name}</Chip>}
        <button type="button" className="file-link" onClick={() => chatId && void openFile(chatId, `${f.file}${f.line ? `:${f.line}` : ''}`, 'files')} onContextMenu={(e) => chatId && menuAt(e, fileMenu(chatId, `${f.file}${f.line ? `:${f.line}` : ''}`))}>{f.file}{f.line ? `:${f.line}` : ''}</button>
        {f.outcome && <Chip tone={f.outcome === 'fixed' ? 'green' : 'blue'}>{OUTCOMES[f.outcome] ?? f.outcome}</Chip>}
      </div>
      <div>{f.summary}</div>
      {f.failure_scenario && (open ? <div className="muted">{f.failure_scenario}</div> : <button type="button" className="text-button" onClick={() => setOpen(true)}>When does it fail?</button>)}
      {actions && <div className="finding-actions">{actions}</div>}
    </div>
  )
}

// ---------------------------------------------------------------- task list

export const todosFrom = (tool: ToolItem): TodoItem[] =>
  list<{ content?: string; activeForm?: string; status?: string }>(tool.input['todos']).map((t, n) => ({ id: String(n), text: str(t.content), ...(t.activeForm ? { activeText: t.activeForm } : {}), status: t.status === 'completed' || t.status === 'in_progress' ? t.status : 'pending' }))

export function TodoList({ todos }: { todos: TodoItem[] }): ReactNode {
  return (
    <ul className="todos">
      {todos.map((t) => (
        <li key={t.id} className={t.status}>
          {t.status === 'completed' ? <CircleCheck size={15} /> : t.status === 'in_progress' ? <CircleDot size={15} className="pulse" /> : <Circle size={15} />}
          <span>{t.status === 'in_progress' ? (t.activeText ?? t.text) : t.text}</span>
        </li>
      ))}
    </ul>
  )
}

function TodoSummary({ tool }: { tool: ToolItem }): ReactNode {
  const [open, setOpen] = useState(false)
  const todos = todosFrom(tool)
  const done = todos.filter((t) => t.status === 'completed').length
  if (todos.length === 0) return null
  return (
    <div className="tool-group">
      <button type="button" className="tool-summary" aria-expanded={open} onClick={() => setOpen(!open)}>
        {done === todos.length && <Check size={14} />}
        <span className="tool-words">{done} of {plural(todos.length, 'task')} done</span>
        <ChevronRight size={14} className={cx('turn', open && 'open')} />
      </button>
      {open && <TodoList todos={todos} />}
    </div>
  )
}

export { cardOf }

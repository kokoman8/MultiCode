// Messages, reasoning, notices and dividers.
import { Brain, ChevronRight, CircleAlert, CircleCheck, FileText, Folder, GitFork, History, Info, ListChecks, MessagesSquare, MousePointerClick, SquareTerminal, TriangleAlert, Ellipsis, Zap } from 'lucide-react'
import { memo, useContext, useState, type ReactNode } from 'react'
import type { Attachment, CommandItem, DividerItem, NoticeAction, NoticeItem, TextItem, ThinkingItem, TimelineItem, ToolItem, UserItem, ViewMode } from '../../shared/types.ts'
import { call } from '../lib/api.ts'
import { copy, fileMenu, openFile, runInTerminal } from '../lib/open.ts'
import { attempt, openChat, openDialog } from '../state/app.ts'
import { sendMessage, sendNow, useChat } from '../state/chats.ts'
import { showPane } from '../state/layouts.ts'
import { Button, IconButton } from '../ui/basics.tsx'
import { menuAt, openMenu, type MenuItem } from '../ui/menu.tsx'
import { bytes, cx, fullTime, when } from '../lib/util.ts'
import { ReadAloud } from './Voice.tsx'
import { ChatContext, CopyButton, Markdown } from './Markdown.tsx'

type Plain = Exclude<TimelineItem, ToolItem>

export const Item = memo(function Item({ item, view, last }: { item: Plain; view: ViewMode; last?: boolean }): ReactNode {
  switch (item.type) {
    case 'user': return <UserMessage item={item} />
    case 'text': return <Answer item={item} last={last === true} />
    case 'thinking': return <Thinking item={item} open={view === 'verbose' || item.streaming === true} />
    case 'notice': return <NoticeRow item={item} />
    case 'divider': return <Divider item={item} />
    case 'command': return <CommandOutput item={item} />
  }
})

async function fork(chatId: string, at: string | undefined, how: 'here' | 'split' = 'here'): Promise<void> {
  const made = await attempt(call('sessions.fork', { id: chatId, ...(at ? { at } : {}) }), 'The chat could not be copied')
  if (made) openChat(made.id, how)
}

export function AttachmentChip({ item, onRemove }: { item: Attachment; onRemove?: () => void }): ReactNode {
  const chatId = useContext(ChatContext)
  const Icon = item.kind === 'folder' ? Folder : item.kind === 'element' ? MousePointerClick : FileText
  const open = (): void => {
    if (item.src && item.kind === 'image') openDialog({ kind: 'image', images: [{ src: item.src, mediaType: item.mediaType ?? 'image/png', name: item.name }], at: 0 })
    else if (item.path && chatId) void openFile(chatId, item.path, 'files')
  }
  return (
    <span className={cx('attachment', item.kind === 'image' && item.src && 'picture')} title={item.path ?? item.note ?? item.name} onContextMenu={(e) => item.path && chatId && menuAt(e, fileMenu(chatId, item.path))}>
      <button type="button" onClick={open} aria-label={`Open ${item.name}`}>
        {item.kind === 'image' && item.src ? <img src={item.src} alt={item.name} /> : <><Icon size={15} /><span>{item.name}</span>{item.size !== undefined && item.kind !== 'image' && <small>{bytes(item.size)}</small>}</>}
      </button>
      {onRemove && <button type="button" className="attachment-remove" aria-label={`Remove ${item.name}`} onClick={onRemove}>×</button>}
    </span>
  )
}

const FROM: Record<string, string> = { task: 'Background task', comments: 'Your comments', handoff: 'Handoff' }

function UserMessage({ item }: { item: UserItem }): ReactNode {
  const chatId = useContext(ChatContext)
  const [open, setOpen] = useState(false)
  const from = item.from
  const long = item.text.length > 1600 || item.text.split('\n').length > 18
  if (from?.kind === 'task') {
    return (
      <div className="card-line from-task">
        <ListChecks size={14} />
        <button type="button" className="tool-summary" aria-expanded={open} onClick={() => setOpen(!open)}><span className="tool-words">{from.name ?? 'A background task reported back'}</span><ChevronRight size={14} className={cx('turn', open && 'open')} /></button>
        {open && <div className="from-text"><Markdown text={item.text} /></div>}
      </div>
    )
  }
  const menu = (): MenuItem[] => [
    { label: 'Copy', onPick: () => copy(item.text) },
    ...(chatId && item.uuid ? ([
      { label: 'Rewind to here', icon: History, onPick: () => openDialog({ kind: 'rewind', id: chatId, uuid: item.uuid! }) },
      { label: 'Fork from here', icon: GitFork, onPick: () => void fork(chatId, item.uuid) }
    ] satisfies MenuItem[]) : [])
  ]
  return (
    <div className={cx('user', item.queued && 'queued', item.failed && 'failed')} data-user={item.uuid ?? item.id}>
      {from && from.kind !== 'button' && (
        <div className="user-from">{from.kind === 'session' ? <button type="button" className="text-button" onClick={() => from.sessionId && openChat(from.sessionId)}><MessagesSquare size={12} /> From {from.name ?? 'another chat'}</button> : FROM[from.kind]}</div>
      )}
      {item.attachments && item.attachments.length > 0 && <div className="attachments">{item.attachments.map((a, n) => <AttachmentChip key={n} item={a} />)}</div>}
      {item.text && (
        <div className="user-bubble" onContextMenu={(e) => !getSelection()?.toString() && menuAt(e, menu())}>
          <div className={cx('user-text', long && !open && 'folded')}>{item.text}</div>
          {long && <button type="button" className="text-button" onClick={() => setOpen(!open)}>{open ? 'Show less' : 'Show more'}</button>}
        </div>
      )}
      <div className="message-tools">
        {item.failed ? <span className="red">{item.failed}</span> : item.queued ? <><span>Queued</span>{chatId && <button type="button" className="text-button strong" data-tip="Stops the current step. Ctrl+Enter" onClick={() => void sendNow(chatId, item.uuid ?? item.id)}><Zap size={12} /> Send now</button>}</> : <time title={fullTime(item.at)}>{when(item.at)}</time>}
        {item.failed && chatId && <button type="button" className="text-button" onClick={() => void sendMessage(chatId, item.text, item.attachments ?? [])}>Send again</button>}
        {item.text && <CopyButton text={item.text} label="Copy message" />}
        {chatId && item.uuid && <IconButton icon={Ellipsis} size={14} className="small" label="More" onClick={(e) => openMenu(e.currentTarget, menu(), { align: 'end' })} />}
      </div>
    </div>
  )
}

function Answer({ item, last }: { item: TextItem; last: boolean }): ReactNode {
  const chatId = useContext(ChatContext)
  return (
    <div className="answer">
      <Markdown text={item.text} streaming={item.streaming === true} />
      {last && !item.streaming && (
        <div className="message-tools">
          <CopyButton text={item.text} label="Copy answer" />
          <ReadAloud text={item.text} />
          {chatId && item.uuid && <IconButton icon={GitFork} size={14} className="small" label="Fork from here" onClick={() => void fork(chatId, item.uuid)} />}
          <time title={fullTime(item.at)}>{when(item.at)}</time>
        </div>
      )}
    </div>
  )
}

function Thinking({ item, open: start }: { item: ThinkingItem; open: boolean }): ReactNode {
  const [chosen, setChosen] = useState<boolean>()
  const open = chosen ?? start
  return (
    <div className="thinking">
      <button type="button" className={cx('tool-summary', item.streaming && 'busy')} aria-expanded={open} onClick={() => setChosen(!open)}>
        <Brain size={14} className="tool-icon" />
        <span className="tool-words">{item.streaming ? 'Thinking' : 'Thought about it'}</span>
        <ChevronRight size={14} className={cx('turn', open && 'open')} />
      </button>
      {open && <div className="thinking-text"><Markdown text={item.text} streaming={item.streaming === true} /></div>}
    </div>
  )
}

const TONES = { info: Info, success: CircleCheck, warning: TriangleAlert, error: CircleAlert }

function NoticeRow({ item }: { item: NoticeItem }): ReactNode {
  const chatId = useContext(ChatContext)
  const Icon = TONES[item.tone]
  // Trying again makes sense only while nothing else has happened since.
  const newest = useChat(chatId)?.timeline.items.at(-1)?.id === item.id
  const again = item.action?.kind === 'retry' || item.action?.kind === 'restart'
  return (
    <div className={cx('notice-row', item.tone)} role={item.tone === 'error' ? 'alert' : 'status'}>
      <Icon size={15} />
      <div>
        <div>{item.text}</div>
        {item.detail && <div className="muted">{item.detail}</div>}
      </div>
      {item.action && chatId && (newest || !again) && <NoticeButton action={item.action} chatId={chatId} />}
    </div>
  )
}

function NoticeButton({ action, chatId }: { action: NoticeAction; chatId: string }): ReactNode {
  switch (action.kind) {
    case 'retry': return <Button size="small" onClick={() => void sendMessage(chatId, 'Continue where you stopped.', [], 'button')}>Try again</Button>
    case 'open-usage': return <Button size="small" onClick={() => openDialog({ kind: 'settings', page: 'usage' })}>See usage</Button>
    case 'open-settings': return <Button size="small" onClick={() => openDialog({ kind: 'settings', page: action.page })}>Open settings</Button>
    case 'open-terminal': return <Button size="small" icon={SquareTerminal} onClick={() => (action.command ? runInTerminal(chatId, action.command) : showPane(chatId, 'terminal'))}>Open terminal</Button>
    case 'copy': return <Button size="small" onClick={() => copy(action.text)}>Copy</Button>
    case 'restart': return <Button size="small" onClick={() => void attempt(call('sessions.restart', { id: chatId }))}>Restart</Button>
  }
}

function Divider({ item }: { item: DividerItem }): ReactNode {
  const [open, setOpen] = useState(false)
  return (
    <div className={cx('divider', item.kind)}>
      <span>
        {item.detail ? <button type="button" className="text-button" aria-expanded={open} onClick={() => setOpen(!open)}>{item.text}<ChevronRight size={12} className={cx('turn', open && 'open')} /></button> : item.text}
      </span>
      {open && item.detail && <div className="divider-detail"><Markdown text={item.detail} /></div>}
    </div>
  )
}

const looksLikeMarkdown = (text: string): boolean => /^(#{1,4} |\s*[-*] |\|.*\|)/m.test(text)

function CommandOutput({ item }: { item: CommandItem }): ReactNode {
  return (
    <div className={cx('command', item.failed && 'failed')}>
      {item.command && <div className="command-name">{item.command}</div>}
      {item.output && (looksLikeMarkdown(item.output) ? <div className="command-output"><Markdown text={item.output} /></div> : <pre className="command-output">{item.output}</pre>)}
    </div>
  )
}

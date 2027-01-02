// The scrolling part of a chat.
import { ArrowDown, ChevronDown } from 'lucide-react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { SessionState, ViewMode } from '../../shared/types.ts'
import { attempt, useApp } from '../state/app.ts'
import { jumpTo, loadOlder, useJump, type Chat } from '../state/chats.ts'
import { IconButton, Spinner } from '../ui/basics.tsx'
import { StatusIcon } from '../ui/status.tsx'
import { Safe } from '../ui/Safe.tsx'
import { cx, plural, seconds, tokens, useNow } from '../lib/util.ts'
import { blocksOf, type Block } from './blocks.ts'
import { TaskCards, TodoList, ToolCard } from './cards.tsx'
import { Item } from './items.tsx'
import { QuoteBar, quoteMenu } from './Quote.tsx'
import { ToolGroup } from './ToolRow.tsx'

const sameTools = (a: Block, b: Block): boolean => 'tools' in a && 'tools' in b && a.tools.length === b.tools.length && a.tools.every((t, n) => t === b.tools[n])
const sameBlock = (a: Block, b: Block): boolean => {
  if (a.kind !== b.kind) return false
  if (a.kind === 'item' && b.kind === 'item') return a.item === b.item && a.lastInTurn === b.lastInTurn
  if (a.kind === 'card' && b.kind === 'card') return a.tool === b.tool && a.current === b.current
  if (a.kind === 'tasks' && b.kind === 'tasks') return a.current === b.current && sameTools(a, b)
  return sameTools(a, b)
}

const BlockView = memo(function BlockView({ block, view }: { block: Block; view: ViewMode }): ReactNode {
  switch (block.kind) {
    case 'item': return <Item item={block.item} view={view} {...(block.lastInTurn ? { last: true } : {})} />
    case 'tools': return <ToolGroup tools={block.tools} view={view} />
    case 'card': return <ToolCard card={block.card} tool={block.tool} current={block.current} />
    case 'tasks': return <TaskCards tools={block.tools} />
  }
}, (a, b) => a.view === b.view && sameBlock(a.block, b.block))

export function Transcript({ chat, view, children }: { chat: Chat; view: ViewMode; children?: ReactNode }): ReactNode {
  const scroller = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLDivElement>(null)
  const stuck = useRef(true)
  const [away, setAway] = useState(false)
  const scrollOnSend = useApp((s) => s.settings.scrollOnSend)
  const { items } = chat.timeline
  const running = chat.state.status === 'running' || chat.state.status === 'starting'
  const blocks = useMemo(() => blocksOf(items, view, running), [items, view, running])

  // A delayed scroll event may arrive after estimated row heights have changed.
  const pinnedTop = useRef(0)
  const pin = useCallback((box: HTMLElement) => {
    box.scrollTop = box.scrollHeight
    pinnedTop.current = box.scrollTop
  }, [])

  const toEnd = useCallback((smooth = false) => {
    const box = scroller.current
    if (!box) return
    stuck.current = true
    setAway(false)
    if (smooth) box.scrollTo({ top: box.scrollHeight, behavior: 'smooth' })
    else pin(box)
  }, [pin])

  // Follows new text only while the end is in view.
  useLayoutEffect(() => {
    const box = scroller.current
    if (!box || !inner.current) return
    pin(box)
    const observer = new ResizeObserver(() => {
      if (stuck.current) pin(box)
    })
    observer.observe(inner.current)
    observer.observe(box)
    return () => observer.disconnect()
  }, [pin])

  const onScroll = (): void => {
    const box = scroller.current
    if (!box) return
    const gap = box.scrollHeight - box.scrollTop - box.clientHeight
    if (stuck.current && gap >= 40 && box.scrollTop === pinnedTop.current) {
      pin(box)
      return
    }
    stuck.current = gap < 40
    if (stuck.current) {
      pinnedTop.current = box.scrollTop
      anchor.current = undefined
    }
    setAway(gap > 240)
    if (box.scrollTop < 600 && chat.more && !chat.older) older()
  }

  // Earlier messages come in at the top while what I read stays in place.
  const anchor = useRef<number>(undefined)
  const older = (): void => {
    const box = scroller.current
    if (!box) return
    anchor.current = box.scrollHeight - box.scrollTop
    void attempt(loadOlder(chat.id), 'Earlier messages could not be read')
  }
  const firstId = items[0]?.id
  useLayoutEffect(() => {
    const box = scroller.current
    if (box && !stuck.current && anchor.current !== undefined) box.scrollTop = box.scrollHeight - anchor.current
    anchor.current = undefined
  }, [firstId])

  // A message of mine moves the view to it, wherever I was reading.
  const lastUser = useMemo(() => items.findLast((i) => i.type === 'user' && i.from?.kind !== 'task')?.id, [items])
  const known = useRef(lastUser)
  useEffect(() => {
    if (lastUser && lastUser !== known.current && scrollOnSend) toEnd()
    known.current = lastUser
  }, [lastUser, scrollOnSend])
  useEffect(() => {
    const go = (e: Event): void => {
      if ((e as CustomEvent<{ id: string }>).detail.id === chat.id) toEnd()
    }
    addEventListener('chat-end', go)
    return () => removeEventListener('chat-end', go)
  }, [chat.id])

  // A search result opens the chat at the message that was found.
  const jump = useJump((s) => (s.jump?.chat === chat.id ? s.jump : undefined))
  const pages = useRef(0)
  useEffect(() => {
    if (!jump) return void (pages.current = 0)
    if (chat.older) return
    const plain = (text: string): string => text.replace(/\s+/g, ' ').toLowerCase()
    const words = plain(jump.text.replace(/^…|…$/g, '')).trim()
    const said = items.filter((i) => i.type === 'user' || i.type === 'text')
    const item = said.find((i) => i.at === jump.at && plain(i.text).includes(words)) ?? said.findLast((i) => words !== '' && plain(i.text).includes(words)) ?? said.find((i) => i.at === jump.at)
    if (!item && chat.more && pages.current++ < 60) return void loadOlder(chat.id).catch(() => jumpTo(undefined))
    jumpTo(undefined)
    if (!item) return
    stuck.current = false
    const show = (): HTMLElement | null => {
      const row = inner.current?.querySelector<HTMLElement>(`[data-item="${CSS.escape(item.id)}"]`) ?? null
      void row?.scrollIntoView({ block: 'center' })
      return row
    }
    show()
    // Rows further up get their real height only now, so the place is corrected once.
    setTimeout(() => {
      const row = show()
      row?.classList.add('found')
      setTimeout(() => row?.classList.remove('found'), 2200)
    }, 60)
  }, [jump, items, chat.older])

  return (
    <div className="transcript-wrap">
      <div className="transcript" ref={scroller} onScroll={onScroll} onContextMenu={(e) => quoteMenu(e, chat.id)} tabIndex={-1}>
        <div className="transcript-inner" ref={inner}>
          {chat.more && <div className="older">{chat.older ? <><Spinner size={12} /> Loading earlier messages</> : <button type="button" className="text-button" onClick={older}>Load earlier messages</button>}</div>}
          {blocks.map((block) => (
            <div key={block.id} className={`block is-${block.kind === 'item' ? block.item.type : block.kind}`} data-item={block.id}>
              <Safe name="This part of the chat" as="line"><BlockView block={block} view={view} /></Safe>
            </div>
          ))}
          <Working state={chat.state} />
          {children}
        </div>
      </div>
      <QuoteBar chatId={chat.id} area={scroller} />
      {away && <IconButton icon={ArrowDown} label="Go to the latest message" className="to-end" onClick={() => toEnd(true)} />}
    </div>
  )
}

/** Line under a running turn: what happens now, for how long, and the task list. */
function Working({ state }: { state: SessionState }): ReactNode {
  const running = state.waitingForTasks || state.status === 'running' || state.status === 'starting'
  const now = useNow(running ? 1000 : 3_600_000)
  const [open, setOpen] = useState(true)
  const last = state.lastTurn
  if (!running) return last ? <div className="working-line ended"><StatusIcon mark="done" size={16} /><span>Finished{last.ms >= 1000 ? ` in ${seconds(last.ms)}` : ''}</span></div> : null
  const waits = state.pending.length > 0
  const activity = state.activity
  const since = activity ? now - activity.since : 0
  const done = state.todos.filter((t) => t.status === 'completed').length
  const facts = [since > 2500 ? seconds(since) : '', activity?.tokens ? `${tokens(activity.tokens)} tokens` : ''].filter(Boolean).join(' · ')
  return (
    <div className="working">
      {waits ? <div className="working-line waits" role="status"><StatusIcon mark="waiting" size={16} /><span>Waits for you</span></div> : <div className="working-line" role="status" aria-live="off">
        <StatusIcon mark="working" size={18} />
        <span className="shimmer">{activity?.label ?? (state.waitingForTasks ? 'Working in the background' : state.status === 'starting' ? 'Starting' : 'Working')}</span>
        {facts && <span className="muted">{facts}</span>}
      </div>}
      {state.todos.length > 0 && (
        <div className="card todo-live">
          <button type="button" className="tool-summary" aria-expanded={open} onClick={() => setOpen(!open)}><span className="tool-words">{done} of {plural(state.todos.length, 'task')}</span><ChevronDown size={14} className={cx('turn-down', open && 'open')} /></button>
          {open && <TodoList todos={state.todos} />}
        </div>
      )}
    </div>
  )
}

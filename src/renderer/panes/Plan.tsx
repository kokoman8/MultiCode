// The latest plan, with comments on single passages.
import { ClipboardList, MessageSquarePlus, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Markdown } from '../chat/Markdown.tsx'
import { decide, sendMessage, useChat } from '../state/chats.ts'
import { Button, Chip, Empty, GrowingText, IconButton } from '../ui/basics.tsx'
import { plural, when } from '../lib/util.ts'

const STATES = { proposed: ['Waiting for you', 'amber'], approved: ['Approved', 'green'], revising: ['Being revised', 'blue'] } as const

export function PlanPane({ chatId }: { chatId: string }): ReactNode {
  const chat = useChat(chatId)
  const [comments, setComments] = useState<{ quote: string; text: string }[]>([])
  const [picked, setPicked] = useState<{ quote: string; top: number }>()
  const [writing, setWriting] = useState<string>()
  const plan = chat?.state.plan
  const request = chat?.state.pending.find((p) => p.kind === 'plan')
  if (!plan?.text) return <Empty icon={ClipboardList} title="No plan yet">Switch to Plan mode and Claude proposes one before it changes anything.</Empty>
  const [name, tone] = STATES[plan.status]
  const send = (): void => {
    const message = comments.map((c) => `> ${c.quote.replace(/\n+/g, '\n> ')}\n${c.text}`).join('\n\n')
    if (request) void decide(chatId, request.id, { kind: 'revise-plan', message })
    else void sendMessage(chatId, `About the plan:\n\n${message}`, [], 'comments')
    setComments([])
  }
  const onUp = (e: React.PointerEvent<HTMLElement>): void => {
    const quote = getSelection()?.toString().trim()
    const box = e.currentTarget.getBoundingClientRect()
    setPicked(quote && quote.length > 1 ? { quote: quote.slice(0, 600), top: e.clientY - box.top + e.currentTarget.scrollTop } : undefined)
  }
  return (
    <div className="pane-fill">
      <div className="pane-tools"><Chip tone={tone}>{name}</Chip><span className="muted">{when(plan.at)}</span><span className="grow" /><span className="muted">Select text to comment on it</span></div>
      <div className="pane-scroll plan-doc" onPointerUp={onUp}>
        <Markdown text={plan.text} />
        {picked && writing === undefined && <Button size="small" icon={MessageSquarePlus} className="plan-comment" style={{ top: picked.top + 12 }} onPointerDown={(e) => e.preventDefault()} onClick={() => setWriting('')}>Comment</Button>}
      </div>
      {(comments.length > 0 || writing !== undefined) && (
        <div className="comment-tray">
          {comments.map((c, n) => <div key={n} className="comment"><div><q>{c.quote.slice(0, 120)}</q><div>{c.text}</div></div><IconButton icon={X} size={13} label="Remove comment" onClick={() => setComments((all) => all.filter((_, m) => m !== n))} /></div>)}
          {writing !== undefined && picked && (
            <form onSubmit={(e) => { e.preventDefault(); if (writing.trim()) setComments((all) => [...all, { quote: picked.quote, text: writing.trim() }]); setWriting(undefined); setPicked(undefined) }}>
              <q className="muted">{picked.quote.slice(0, 120)}</q>
              <GrowingText autoFocus value={writing} placeholder="What should change here?" onChange={(e) => setWriting(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), e.currentTarget.form?.requestSubmit()); if (e.key === 'Escape') (e.stopPropagation(), setWriting(undefined)) }} />
            </form>
          )}
          {comments.length > 0 && <Button tone="primary" onClick={send}>Send {plural(comments.length, 'comment')}</Button>}
        </div>
      )}
    </div>
  )
}

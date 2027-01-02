// What one subagent does, step by step.
import { modelName } from '../../shared/models.ts'
import { Bot, Square } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { TimelineItem } from '../../shared/types.ts'
import { blocksOf } from '../chat/blocks.ts'
import { ToolCard } from '../chat/cards.tsx'
import { Item } from '../chat/items.tsx'
import { Markdown } from '../chat/Markdown.tsx'
import { ToolGroup } from '../chat/ToolRow.tsx'
import { call } from '../lib/api.ts'
import { attempt } from '../state/app.ts'
import { findTool, useChat } from '../state/chats.ts'
import { Button, Chip, Empty, Spinner } from '../ui/basics.tsx'
import { plural, seconds, tokens, useNow } from '../lib/util.ts'

export function SubagentPane({ chatId, toolId }: { chatId: string; toolId: string }): ReactNode {
  const chat = useChat(chatId)
  const live = chat?.timeline.children[toolId]
  const tool = chat ? findTool(chatId, toolId) : undefined
  const [stored, setStored] = useState<TimelineItem[]>()
  const sub = tool?.subagent
  const running = sub?.status === 'running' || (!sub && tool?.status === 'running')
  useEffect(() => {
    if (running) return
    let alive = true
    call('sessions.subagent', { id: chatId, toolUseId: toolId }).then((list) => alive && setStored(list), () => alive && setStored([]))
    return () => {
      alive = false
    }
  }, [chatId, toolId, running])
  // A finished subagent is read from its own file; a running one is followed live.
  const items = !running && stored?.length ? stored : (live ?? stored ?? [])
  const blocks = useMemo(() => blocksOf(items, 'thinking', running), [items, running])
  const now = useNow(running ? 1000 : 3_600_000)
  const box = useRef<HTMLDivElement>(null)
  const stuck = useRef(true)
  useEffect(() => {
    if (stuck.current && box.current) box.current.scrollTop = box.current.scrollHeight
  }, [blocks])
  if (!tool && items.length === 0) return <Empty icon={Bot} title="This subagent is gone">Its chat no longer has it.</Empty>
  const prompt = String(tool?.input['prompt'] ?? '')
  const reply = items.find(i => i.type === 'text' && i.model)
  const model = (reply?.type === 'text' && reply.model) || sub?.model
  const facts = [model ? modelName(model) : running ? 'Checking model' : 'Model unavailable', sub?.toolUses ? plural(sub.toolUses, 'tool call') : '', sub?.tokens ? `${tokens(sub.tokens)} tokens` : '', tool ? seconds(sub?.durationMs ?? (tool.endedAt ?? now) - tool.at) : ''].filter(Boolean).join(' · ')
  return (
    <div className="pane-fill">
      <div className="pane-tools">
        {running && <Spinner size={13} />}
        <Chip>{sub?.agentType ?? (String(tool?.input['subagent_type'] ?? '') || 'general-purpose')}</Chip>
        <span className="muted">{facts}</span>
        <span className="grow" />
        {running && sub?.taskId && <Button size="small" icon={Square} onClick={() => void attempt(call('sessions.stopTask', { id: chatId, taskId: sub.taskId! }))}>Stop</Button>}
      </div>
      <div className="pane-scroll padded sub-timeline" ref={box} onScroll={(e) => (stuck.current = e.currentTarget.scrollHeight - e.currentTarget.scrollTop - e.currentTarget.clientHeight < 40)}>
        {prompt && <div className="user"><div className="user-bubble"><Markdown text={prompt} /></div></div>}
        {blocks.map((b) => (
          <div key={b.id} className="block">
            {b.kind === 'item' ? <Item item={b.item} view="thinking" /> : b.kind === 'tools' ? <ToolGroup tools={b.tools} view="normal" /> : b.kind === 'card' ? <ToolCard card={b.card} tool={b.tool} current={false} /> : null}
          </div>
        ))}
        {!running && items.length === 0 && stored && (tool?.result?.text ? <Markdown text={tool.result.text} /> : <div className="muted">It left no steps to show.</div>)}
      </div>
    </div>
  )
}

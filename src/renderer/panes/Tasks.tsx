// Subagents, background commands and other work that runs beside the chat.
import { Bot, ChevronRight, CircleCheck, CircleX, Eye, ListChecks, Square, SquareTerminal, Workflow } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import type { BackgroundTask } from '../../shared/types.ts'
import { call } from '../lib/api.ts'
import { attempt } from '../state/app.ts'
import { useChat } from '../state/chats.ts'
import { showFile } from '../lib/open.ts'
import { showPane } from '../state/layouts.ts'
import { TodoList } from '../chat/cards.tsx'
import { Empty, IconButton, Spinner } from '../ui/basics.tsx'
import { plural, seconds, tokens, useNow, when } from '../lib/util.ts'

const ICONS = { agent: Bot, shell: SquareTerminal, monitor: Eye, workflow: Workflow, other: ListChecks }

export function TasksPane({ chatId }: { chatId: string }): ReactNode {
  const state = useChat(chatId)?.state
  const running = (state?.background ?? []).filter((t) => t.status === 'running' || t.status === 'paused')
  const done = (state?.background ?? []).filter((t) => !running.includes(t)).sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
  const todos = state?.todos ?? []
  if (!running.length && !done.length && !todos.length) return <Empty icon={ListChecks} title="Nothing runs in the background">Subagents and long commands show up here while they work.</Empty>
  return (
    <div className="pane-scroll padded">
      {todos.length > 0 && <><h3>Task list</h3><TodoList todos={todos} /></>}
      {running.length > 0 && <><h3>Running</h3>{running.map((t) => <TaskRow key={t.id} task={t} chatId={chatId} />)}</>}
      {done.length > 0 && <><h3>Finished</h3>{done.map((t) => <TaskRow key={t.id} task={t} chatId={chatId} />)}</>}
    </div>
  )
}

function TaskRow({ task: t, chatId }: { task: BackgroundTask; chatId: string }): ReactNode {
  const running = t.status === 'running' || t.status === 'paused'
  const now = useNow(running ? 1000 : 3_600_000)
  const [open, setOpen] = useState(false)
  const Icon = ICONS[t.kind]
  const facts = [t.agentType, t.toolUses ? plural(t.toolUses, 'tool call') : '', t.tokens ? `${tokens(t.tokens)} tokens` : '', seconds((t.endedAt ?? now) - t.startedAt), running ? '' : t.endedAt ? when(t.endedAt) : ''].filter(Boolean).join(' · ')
  const show = (): void => {
    if (t.kind === 'agent' && t.toolUseId) showPane(chatId, 'subagent', t.toolUseId, t.description)
    else if (t.outputFile) showFile(chatId, t.outputFile)
    else setOpen(!open)
  }
  return (
    <div className="card agent-card">
      <button type="button" className="agent-line" onClick={show}>
        <span className="agent-icon">{running ? <Spinner size={15} /> : t.status === 'completed' ? <CircleCheck size={16} className="green" /> : t.status === 'failed' ? <CircleX size={16} className="red" /> : <Icon size={16} />}</span>
        <span className="agent-text"><span className="agent-title">{t.description || 'Task'}</span><span className="muted">{running ? (t.status === 'paused' ? 'Paused' : (t.lastTool ?? 'Working')) : { completed: 'Done', failed: 'Failed', stopped: 'Stopped', running: '', paused: '' }[t.status]}{facts && ` · ${facts}`}</span>{open && t.summary && <span className="task-summary">{t.summary}</span>}</span>
        <ChevronRight size={15} />
      </button>
      {running && <IconButton icon={Square} size={13} label="Stop" onClick={() => void attempt(call('sessions.stopTask', { id: chatId, taskId: t.id }), 'It could not be stopped')} />}
    </div>
  )
}

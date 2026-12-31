// Sorts a timeline into what the chat draws: messages, folded tool calls, cards.
import type { ThinkingItem, TimelineItem, ToolItem, ViewMode } from '../../shared/types.ts'
import { mcpName } from './describe.ts'

export type Card = 'question' | 'plan' | 'agent' | 'files' | 'widget' | 'next' | 'task' | 'chapter' | 'review' | 'artifact' | 'todos'

/** Calls that are drawn as a card of their own. Names from the Claude app are known too, for its old chats. */
export function cardOf(tool: ToolItem): Card | undefined {
  switch (tool.name) {
    case 'AskUserQuestion': return 'question'
    case 'ExitPlanMode': return 'plan'
    case 'Agent':
    case 'Task': return 'agent'
    case 'SendUserFile': return 'files'
    case 'ReportFindings': return 'review'
    case 'Artifact': return 'artifact'
    case 'TodoWrite': return 'todos'
    case 'MarkChapter': return 'chapter'
  }
  const mcp = mcpName(tool.name)
  if (!mcp) return undefined
  if (mcp.tool === 'show_widget') return 'widget'
  if (mcp.tool === 'mark_chapter') return 'chapter'
  if (mcp.server === 'switchboard' && mcp.tool === 'send_file') return 'files'
  if ((mcp.server === 'switchboard' && mcp.tool === 'suggest_next') || mcp.tool === 'wrap_up') return 'next'
  if ((mcp.server === 'switchboard' && mcp.tool === 'suggest_task') || mcp.tool === 'spawn_task' || (mcp.tool === 'start_session' && tool.input['initiation'] === 'own_initiative')) return 'task'
  return undefined
}

export type Block =
  | { kind: 'item'; id: string; item: Exclude<TimelineItem, ToolItem>; lastInTurn?: boolean }
  | { kind: 'tools'; id: string; tools: ToolItem[] }
  | { kind: 'card'; id: string; card: Card; tool: ToolItem; current: boolean }
  | { kind: 'tasks'; id: string; tools: ToolItem[]; current: boolean }

const isTurnStart = (item: TimelineItem): boolean => item.type === 'user' && !item.queued && item.from?.kind !== 'task'

export function blocksOf(items: TimelineItem[], view: ViewMode, running: boolean): Block[] {
  const blocks: Block[] = []
  let group: ToolItem[] = []
  let next: ToolItem | undefined
  let tasks: ToolItem[] = []
  let todos: ToolItem | undefined
  let lastText: Extract<Block, { kind: 'item' }> | undefined
  const lastTurn = items.findLastIndex(isTurnStart)

  const flush = (): void => {
    // Focus leaves the way to the answer out.
    if (group.length && view !== 'focus') blocks.push({ kind: 'tools', id: group[0]!.id, tools: group })
    group = []
  }
  /** Cards about the whole turn go to its end, whenever they were made. */
  const endTurn = (current: boolean): void => {
    flush()
    // The buttons belong under the finished answer, not under every remark on the way.
    if (lastText && !(current && running)) lastText.lastInTurn = true
    lastText = undefined
    // While the turn runs, the live list under it shows the same thing.
    if (todos && !(current && running)) blocks.push({ kind: 'card', id: `todos-${todos.id}`, card: 'todos', tool: todos, current })
    if (tasks.length) blocks.push({ kind: 'tasks', id: tasks[0]!.id, tools: tasks, current })
    if (next && !(current && running)) blocks.push({ kind: 'card', id: next.id, card: 'next', tool: next, current })
    next = undefined
    tasks = []
    todos = undefined
  }

  items.forEach((item, index) => {
    if (isTurnStart(item) && index > 0) endTurn(false)
    if (item.type === 'tool') {
      const card = cardOf(item)
      if (!card) {
        group.push(item)
        return
      }
      if (card === 'next') next = item
      else if (card === 'task') tasks.push(item)
      else if (card === 'todos') {
        todos = item
        if (view === 'verbose') group.push(item)
      } else if (item.status === 'error' && card !== 'agent' && card !== 'plan' && card !== 'question') group.push(item)
      else {
        flush()
        blocks.push({ kind: 'card', id: item.id, card, tool: item, current: index > lastTurn })
      }
      return
    }
    if (item.type === 'thinking' && (view === 'normal' || view === 'focus' || !(item as ThinkingItem).text.trim())) return
    if (item.type === 'text' && !item.text.trim()) return
    flush()
    const block: Extract<Block, { kind: 'item' }> = { kind: 'item', id: item.id, item }
    if (item.type === 'text') {
      if (view === 'focus' && lastText) blocks.splice(blocks.indexOf(lastText), 1)
      lastText = block
    }
    blocks.push(block)
  })
  endTurn(true)
  return blocks
}

/** Cards of the app tools a chat produced: files shown to me and published pages. */
export function outputsOf(items: TimelineItem[]): { name: string; path?: string; url?: string; at: number }[] {
  const found = new Map<string, { name: string; path?: string; url?: string; at: number }>()
  for (const item of items) {
    if (item.type !== 'tool' || item.status !== 'done') continue
    for (const file of item.result?.files ?? []) found.set(file.path.toLowerCase(), { name: file.name, path: file.path, at: item.at })
    if (item.name === 'Artifact') for (const link of item.result?.links ?? []) found.set(link.url, { name: link.title, url: link.url, at: item.at })
  }
  return [...found.values()].reverse()
}

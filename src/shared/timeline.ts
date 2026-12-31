// Applies chat changes to a list. The main process and the interface both use
// this, so their copies cannot drift apart.
import type { TimelineItem, TimelineOp } from './types.ts'

export interface Timeline {
  items: TimelineItem[]
  /** Items of subagents, by the tool call that started them. */
  children: Record<string, TimelineItem[]>
}

export const emptyTimeline = (): Timeline => ({ items: [], children: {} })

const indexFromEnd = (list: TimelineItem[], id: string): number => {
  for (let i = list.length - 1; i >= 0; i--) if (list[i]!.id === id) return i
  return -1
}

/** Returns new lists where something changed and keeps the others as they were. */
export function applyOps(state: Timeline, ops: TimelineOp[]): Timeline {
  let items = state.items
  let children = state.children
  const copied = new Set<string>()

  const listFor = (parent: string | undefined): TimelineItem[] => {
    const key = parent ?? ''
    if (!copied.has(key)) {
      copied.add(key)
      if (parent) {
        if (children === state.children) children = { ...children }
        children[parent] = [...(children[parent] ?? [])]
      } else items = [...items]
    }
    return parent ? children[parent]! : items
  }

  for (const op of ops) {
    if (op.op === 'add') {
      const list = listFor(op.item.parent)
      const at = indexFromEnd(list, op.item.id)
      if (at >= 0) list[at] = op.item
      else list.push(op.item)
      continue
    }
    const list = listFor(op.parent)
    const at = indexFromEnd(list, op.id)
    if (at < 0) continue
    if (op.op === 'remove') list.splice(at, 1)
    else if (op.op === 'append') {
      const item = list[at]!
      if ('text' in item) list[at] = { ...item, text: item.text + op.text } as TimelineItem
    } else list[at] = { ...list[at]!, ...op.patch } as TimelineItem
  }
  return items === state.items && children === state.children ? state : { items, children }
}

/** Puts an earlier page in front, without repeating anything. */
export function prepend(state: Timeline, earlier: Timeline): Timeline {
  const known = new Set(state.items.map((i) => i.id))
  const children = { ...earlier.children }
  for (const [parent, list] of Object.entries(state.children)) {
    const before = children[parent] ?? []
    const ids = new Set(list.map((i) => i.id))
    children[parent] = [...before.filter((i) => !ids.has(i.id)), ...list]
  }
  return { items: [...earlier.items.filter((i) => !known.has(i.id)), ...state.items], children }
}

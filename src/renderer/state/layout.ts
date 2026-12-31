// Where the panes of a chat are. Pure functions, so they can be tested alone.
// A chat has columns, a column has stacks from top to bottom, a stack has tabs.
export type PaneKind = 'changes' | 'terminal' | 'files' | 'browser' | 'plan' | 'tasks' | 'subagent' | 'side' | 'empty'

export interface Pane {
  id: string
  kind: PaneKind
  /** The subagent's tool call, the side chat or the terminal this pane shows. */
  arg?: string
  title?: string
}
export interface Stack {
  id: string
  panes: Pane[]
  active: string
  size: number
}
export interface Column {
  id: string
  stacks: Stack[]
  size: number
}
export interface Layout {
  /** Columns left and right of the chat. */
  left: Column[]
  right: Column[]
  /** Share of the width the chat has; columns have theirs in `size`. */
  chat: number
  hidden: boolean
  /** Pane with the keyboard; undefined means the chat. */
  focus?: string
  /** Small floating copies in a corner. */
  mini: { pane: Pane; corner: Corner; width: number; height: number }[]
}
export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
export type Edge = 'center' | 'left' | 'right' | 'top' | 'bottom'

export const emptyLayout = (): Layout => ({ left: [], right: [], chat: 1, hidden: false, mini: [] })

let count = 0
const id = (): string => `${Date.now().toString(36)}${(count++).toString(36)}`

export const paneId = (kind: PaneKind, arg?: string): string => (arg ? `${kind}:${arg}` : kind)
export const makePane = (kind: PaneKind, arg?: string, title?: string): Pane => ({ id: paneId(kind, arg), kind, ...(arg ? { arg } : {}), ...(title ? { title } : {}) })

const newStack = (pane: Pane): Stack => ({ id: id(), panes: [pane], active: pane.id, size: 1 })
const newColumn = (pane: Pane, size = 1): Column => ({ id: id(), stacks: [newStack(pane)], size })

export const columnsOf = (layout: Layout): Column[] => [...layout.left, ...layout.right]
export const stacksOf = (layout: Layout): Stack[] => columnsOf(layout).flatMap((c) => c.stacks)
export const panesOf = (layout: Layout): Pane[] => stacksOf(layout).flatMap((s) => s.panes)
export const findStack = (layout: Layout, pane: string): Stack | undefined => stacksOf(layout).find((s) => s.panes.some((p) => p.id === pane))
/** Panes one can see now. */
export const visiblePanes = (layout: Layout): Pane[] => (layout.hidden ? [] : stacksOf(layout).flatMap((s) => s.panes.filter((p) => p.id === s.active)))

const mapStacks = (layout: Layout, change: (stack: Stack) => Stack | undefined): Layout => {
  const columns = (list: Column[]): Column[] =>
    list.flatMap((column) => {
      const stacks = column.stacks.flatMap((s) => change(s) ?? [])
      return stacks.length ? [{ ...column, stacks }] : []
    })
  return { ...layout, left: columns(layout.left), right: columns(layout.right) }
}

export function removePane(layout: Layout, pane: string): Layout {
  const next = mapStacks(layout, (stack) => {
    const at = stack.panes.findIndex((p) => p.id === pane)
    if (at < 0) return stack
    const panes = stack.panes.filter((p) => p.id !== pane)
    if (panes.length === 0) return undefined
    return { ...stack, panes, active: stack.active === pane ? (panes[Math.min(at, panes.length - 1)] ?? panes[0]!).id : stack.active }
  })
  const { focus, ...rest } = next
  const mini = layout.mini.filter((m) => m.pane.id !== pane)
  return { ...rest, mini, ...(focus && focus !== pane ? { focus } : {}), ...(columnsOf(next).length === 0 ? { hidden: false } : {}) }
}

export const activate = (layout: Layout, pane: string): Layout => ({
  ...mapStacks(layout, (stack) => (stack.panes.some((p) => p.id === pane) ? { ...stack, active: pane } : stack)),
  hidden: false,
  focus: pane
})

/** Shows a pane: in front when it is open already, else as a tab in the stack used last or in a new column. */
export function openPane(layout: Layout, pane: Pane, options: { stack?: string; background?: boolean } = {}): Layout {
  const mini = layout.mini.filter((m) => m.pane.id !== pane.id)
  const base = { ...layout, mini }
  if (findStack(base, pane.id)) return options.background ? base : activate(base, pane.id)
  const target = stacksOf(base).find((s) => s.id === options.stack) ?? (base.focus ? findStack(base, base.focus) : undefined) ?? base.right.at(-1)?.stacks[0] ?? base.left[0]?.stacks[0]
  if (!target) return { ...base, right: [newColumn(pane)], hidden: options.background === true, ...(options.background ? {} : { focus: pane.id }) }
  const opened = mapStacks(base, (stack) => {
    if (stack.id !== target.id) return stack
    // The list of panes gives its place to the pane picked from it.
    const panes = [...stack.panes.filter((p) => p.kind !== 'empty'), pane]
    return { ...stack, panes, active: options.background ? stack.active : pane.id }
  })
  return options.background ? opened : { ...opened, hidden: false, focus: pane.id }
}

export const togglePane = (layout: Layout, pane: Pane): Layout => {
  const visible = visiblePanes(layout).some((p) => p.id === pane.id)
  return visible ? removePane(layout, pane.id) : openPane(layout, pane)
}

/** Moves a pane next to, above, below or into another stack, or beside the chat. */
export function movePane(layout: Layout, paneKey: string, target: { stack: string; edge: Edge; before?: string } | { chat: 'left' | 'right' }): Layout {
  const pane = panesOf(layout).find((p) => p.id === paneKey) ?? layout.mini.find((m) => m.pane.id === paneKey)?.pane
  if (!pane) return layout
  const from = findStack(layout, paneKey)
  if ('stack' in target && target.stack === from?.id && (from.panes.length === 1 || (target.edge === 'center' && !target.before))) return activate(layout, paneKey)
  const without = removePane(layout, paneKey)
  const focused = { hidden: false, focus: pane.id }
  if ('chat' in target) {
    const column = newColumn(pane)
    return target.chat === 'left' ? { ...without, left: [...without.left, column], ...focused } : { ...without, right: [column, ...without.right], ...focused }
  }
  if (!stacksOf(without).some((s) => s.id === target.stack)) return layout
  if (target.edge === 'center') {
    return {
      ...mapStacks(without, (stack) => {
        if (stack.id !== target.stack) return stack
        const at = target.before ? stack.panes.findIndex((p) => p.id === target.before) : -1
        const panes = stack.panes.filter((p) => p.kind !== 'empty')
        panes.splice(at < 0 ? panes.length : at, 0, pane)
        return { ...stack, panes, active: pane.id }
      }),
      ...focused
    }
  }
  const place = (list: Column[]): Column[] =>
    list.flatMap((column) => {
      const at = column.stacks.findIndex((s) => s.id === target.stack)
      if (at < 0) return [column]
      if (target.edge === 'left' || target.edge === 'right') {
        const half = column.size / 2
        const fresh = newColumn(pane, half)
        const old = { ...column, size: half }
        return target.edge === 'left' ? [fresh, old] : [old, fresh]
      }
      const stacks = [...column.stacks]
      const half = stacks[at]!.size / 2
      stacks[at] = { ...stacks[at]!, size: half }
      stacks.splice(target.edge === 'top' ? at : at + 1, 0, { ...newStack(pane), size: half })
      return [{ ...column, stacks }]
    })
  return { ...without, left: place(without.left), right: place(without.right), ...focused }
}

/** Moves the border between two neighbours; `share` is the part of both that goes to the first one. */
export function resizeColumns(layout: Layout, first: string, second: string, share: number): Layout {
  const sizeOf = (key: string): number => (key === 'chat' ? layout.chat : (columnsOf(layout).find((c) => c.id === key)?.size ?? 1))
  const sum = sizeOf(first) + sizeOf(second)
  const s = Math.min(0.92, Math.max(0.08, share))
  const size = (key: string, old: number): number => (key === first ? sum * s : key === second ? sum * (1 - s) : old)
  const change = (list: Column[]): Column[] => list.map((c) => ({ ...c, size: size(c.id, c.size) }))
  return { ...layout, chat: size('chat', layout.chat), left: change(layout.left), right: change(layout.right) }
}
export function resizeStacks(layout: Layout, first: string, second: string, share: number): Layout {
  const all = stacksOf(layout)
  const sum = (all.find((s) => s.id === first)?.size ?? 1) + (all.find((s) => s.id === second)?.size ?? 1)
  const s = Math.min(0.9, Math.max(0.1, share))
  return mapStacks(layout, (stack) => (stack.id === first ? { ...stack, size: sum * s } : stack.id === second ? { ...stack, size: sum * (1 - s) } : stack))
}

export function minimise(layout: Layout, paneKey: string): Layout {
  const pane = panesOf(layout).find((p) => p.id === paneKey)
  if (!pane) return layout
  const without = removePane(layout, paneKey)
  const corners: Corner[] = ['bottom-right', 'top-right', 'bottom-left', 'top-left']
  const corner = corners.find((c) => !without.mini.some((m) => m.corner === c)) ?? 'bottom-right'
  return { ...without, mini: [...without.mini, { pane, corner, width: 340, height: 220 }] }
}
export const changeMini = (layout: Layout, paneKey: string, change: Partial<Layout['mini'][number]>): Layout => ({ ...layout, mini: layout.mini.map((m) => (m.pane.id === paneKey ? { ...m, ...change } : m)) })

/** A layout read from storage, without anything this version does not know. */
export function cleanLayout(raw: unknown): Layout {
  const value = raw as Partial<Layout> | null
  if (!value || !Array.isArray(value.left) || !Array.isArray(value.right)) return emptyLayout()
  const kinds: PaneKind[] = ['changes', 'terminal', 'files', 'browser', 'plan', 'tasks', 'subagent']
  const columns = (list: Column[]): Column[] => list.filter((c) => Array.isArray(c?.stacks)).map((c) => ({ ...c, stacks: c.stacks.filter((s) => Array.isArray(s?.panes)) }))
  // Side chats and the empty list end with the window.
  const base: Layout = { left: columns(value.left), right: columns(value.right), chat: Number(value.chat) || 1, hidden: value.hidden === true, mini: (Array.isArray(value.mini) ? value.mini : []).filter((m) => kinds.includes(m?.pane?.kind)) }
  const cleaned = mapStacks(base, (stack) => {
    const panes = stack.panes.filter((p) => kinds.includes(p?.kind))
    return panes.length ? { ...stack, panes, active: panes.some((p) => p.id === stack.active) ? stack.active : panes[0]!.id } : undefined
  })
  return columnsOf(cleaned).length ? cleaned : { ...emptyLayout(), mini: cleaned.mini }
}

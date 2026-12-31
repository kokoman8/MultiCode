// Pane layouts of all chats, remembered per chat.
import { create } from 'zustand'
import { keep, recall } from '../lib/util.ts'
import { activate, cleanLayout, emptyLayout, findStack, makePane, openPane, removePane, togglePane, visiblePanes, type Layout, type PaneKind } from './layout.ts'

const stored = recall<Record<string, unknown>>('layouts', {})
export const useLayouts = create<{ layouts: Record<string, Layout>; rail: boolean }>()(() => ({
  layouts: Object.fromEntries(Object.entries(stored).map(([id, raw]) => [id, cleanLayout(raw)])),
  rail: recall('rail', true)
}))
const none = emptyLayout()

export const useLayout = (id: string): Layout => useLayouts((s) => s.layouts[id] ?? none)
export const layoutOf = (id: string): Layout => useLayouts.getState().layouts[id] ?? none

let timer: ReturnType<typeof setTimeout> | undefined
const touched = new Set<string>()
export function changeLayout(id: string, change: (layout: Layout) => Layout): void {
  useLayouts.setState((s) => {
    const { [id]: old = none, ...rest } = s.layouts
    // Last used at the end, so the oldest ones go first when there are too many.
    return { layouts: { ...rest, [id]: change(old) } }
  })
  touched.add(id)
  clearTimeout(timer)
  timer = setTimeout(() => {
    // Other windows save here too, so only what changed in this one is replaced.
    const all = Object.entries(recall<Record<string, unknown>>('layouts', {})).filter(([key]) => !touched.has(key))
    const mine = [...touched].filter((key) => !key.startsWith('side-')).map((key) => [key, layoutOf(key)] as const)
    keep('layouts', Object.fromEntries([...all, ...mine].slice(-200)))
    touched.clear()
  }, 300)
}

export const showPane = (id: string, kind: PaneKind, arg?: string, title?: string, background = false): void => changeLayout(id, (l) => openPane(l, makePane(kind, arg, title), { background }))
export const switchPane = (id: string, kind: PaneKind): void => changeLayout(id, (l) => togglePane(l, makePane(kind)))
export const closePane = (id: string, pane: string): void => changeLayout(id, (l) => removePane(l, pane))
export const isOpen = (id: string, pane: string): boolean => visiblePanes(layoutOf(id)).some((p) => p.id === pane)
export const focusPane = (id: string, pane: string | undefined): void => {
  const layout = layoutOf(id)
  if (layout.focus === pane) return
  changeLayout(id, (l) => {
    if (pane && findStack(l, pane)) return activate(l, pane)
    const { focus: _, ...rest } = l
    return rest
  })
}

/** The side panel: shows the hidden panes, hides them, or starts with the list of panes. */
export function toggleSide(id: string): void {
  changeLayout(id, (l) => {
    if (l.left.length + l.right.length === 0) return openPane(l, makePane('empty'))
    const only = [...l.left, ...l.right].flatMap((c) => c.stacks).flatMap((s) => s.panes)
    if (!l.hidden && only.every((p) => p.kind === 'empty')) return emptyLayout()
    return { ...l, hidden: !l.hidden }
  })
}
export function setRail(rail: boolean): void {
  useLayouts.setState({ rail })
  keep('rail', rail)
}

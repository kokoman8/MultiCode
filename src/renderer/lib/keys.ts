// Keyboard shortcuts of the whole window.
import type { ViewMode } from '../../shared/types.ts'
import { VIEW_MODES } from '../../shared/defaults.ts'
import { attempt, closeDialog, focusedChat, leaveChat, newChat, notify, openChat, openDialog, setSidebar, step, useApp } from '../state/app.ts'
import { focusBoxNow, metaOf } from '../state/chats.ts'
import { closePane, layoutOf, switchPane } from '../state/layouts.ts'
import { flat, sectionsOf } from '../shell/list.ts'
import { useList } from '../shell/Sidebar.tsx'
import { call, on } from './api.ts'
import { openPicker, openSide } from './commands.ts'
import { digitOf } from './util.ts'

export interface Shortcut {
  keys: string
  name: string
  group: 'Sessions' | 'Panes' | 'Message' | 'App'
  /** Handled where it happens; listed here so it can be found. */
  elsewhere?: boolean
  run?(): unknown
}

const rootOf = (): Element | null => {
  const id = focusedChat()
  return document.querySelector(id ? `[data-chat="${id}"]` : '.new-session')
}
const inChat = (run: (id: string) => unknown) => (): unknown => {
  const id = focusedChat()
  return id ? run(id) : notify({ tone: 'info', text: 'Open a chat first' })
}
const move = (by: 1 | -1): void => {
  const { rows, groups } = useApp.getState()
  const { options, closed } = useList.getState()
  const ids = flat(sectionsOf(rows, groups, options, closed), closed)
  if (!ids.length) return
  const now = focusedChat()
  const at = now ? ids.indexOf(now) : -1
  openChat(ids[at < 0 ? (by > 0 ? 0 : ids.length - 1) : (at + by + ids.length) % ids.length]!)
}
export const nextView = (id: string): ViewMode => {
  const now = metaOf(id)?.viewMode ?? useApp.getState().settings.viewMode
  return VIEW_MODES[(VIEW_MODES.findIndex((v) => v.id === now) + 1) % VIEW_MODES.length]!.id
}

export const SHORTCUTS: Shortcut[] = [
  { keys: 'Ctrl+N', name: 'New session', group: 'Sessions', run: () => newChat() },
  { keys: 'Ctrl+W', name: 'Close session', group: 'Sessions', run: () => { const id = focusedChat(); if (id) leaveChat(id) } },
  { keys: 'Ctrl+Tab', name: 'Next session', group: 'Sessions', run: () => move(1) },
  { keys: 'Ctrl+Shift+Tab', name: 'Previous session', group: 'Sessions', run: () => move(-1) },
  { keys: 'Ctrl+Shift+]', name: 'Next session', group: 'Sessions', run: () => move(1) },
  { keys: 'Ctrl+Shift+[', name: 'Previous session', group: 'Sessions', run: () => move(-1) },
  { keys: 'Ctrl+Alt+W', name: 'Take session out of split view', group: 'Sessions', run: () => { const { view } = useApp.getState(); if (view.page === 'chats' && view.ids.length > 1) leaveChat(view.ids[view.focus]!) } },
  { keys: 'Alt+click', name: 'Open session in split view', group: 'Sessions', elsewhere: true },
  { keys: 'Ctrl+click', name: 'Open session in a new window', group: 'Sessions', elsewhere: true },
  { keys: 'Alt+1…9', name: 'Choose an environment on the new-session screen', group: 'Sessions', elsewhere: true },
  { keys: 'Alt+0', name: 'New environment on the new-session screen', group: 'Sessions', elsewhere: true },

  { keys: 'Ctrl+Shift+D', name: 'Changes pane', group: 'Panes', run: inChat((id) => switchPane(id, 'changes')) },
  { keys: 'Ctrl+Shift+B', name: 'Browser pane', group: 'Panes', run: inChat((id) => switchPane(id, 'browser')) },
  { keys: 'Ctrl+Shift+F', name: 'Files pane', group: 'Panes', run: inChat((id) => switchPane(id, 'files')) },
  { keys: 'Ctrl+`', name: 'Terminal pane', group: 'Panes', run: inChat((id) => switchPane(id, 'terminal')) },
  { keys: 'Ctrl+;', name: 'Side chat', group: 'Panes', run: inChat((id) => openSide(id)) },
  { keys: 'Ctrl+Shift+S', name: 'Pick an element in the Browser pane', group: 'Panes', run: inChat((id) => attempt(call('browser.pick', { sessionId: id, on: true }))) },
  { keys: 'Ctrl+\\', name: 'Close the focused pane', group: 'Panes', run: inChat((id) => { const { focus } = layoutOf(id); if (focus) closePane(id, focus) }) },

  { keys: 'Enter', name: 'Send', group: 'Message', elsewhere: true },
  { keys: 'Ctrl+Enter', name: 'Send now and interrupt, while Claude works', group: 'Message', elsewhere: true },
  { keys: 'Shift+Enter', name: 'New line', group: 'Message', elsewhere: true },
  { keys: 'Alt+Enter', name: 'New line', group: 'Message', elsewhere: true },
  { keys: 'Esc', name: 'Stop the answer', group: 'Message', elsewhere: true },
  { keys: 'Tab', name: 'Accept the suggested message', group: 'Message', elsewhere: true },
  { keys: 'Up', name: 'Earlier messages, in an empty box', group: 'Message', elsewhere: true },
  { keys: '@', name: 'Mention a file or subagent', group: 'Message', elsewhere: true },
  { keys: '/', name: 'Commands and skills', group: 'Message', elsewhere: true },
  { keys: 'Ctrl+Enter', name: 'Allow once, approve or take the first suggestion', group: 'Message', elsewhere: true },
  { keys: 'Ctrl+Shift+Enter', name: 'Always allow', group: 'Message', elsewhere: true },
  { keys: 'Ctrl+O', name: 'Switch between Normal, Focus, Thinking and Verbose', group: 'Message', run: inChat((id) => attempt(call('sessions.set', { id, viewMode: nextView(id) }))) },
  { keys: 'Ctrl+Shift+M', name: 'Permission mode', group: 'Message', run: () => openPicker(rootOf(), 'mode') },
  { keys: 'Ctrl+Shift+I', name: 'Model', group: 'Message', run: () => openPicker(rootOf(), 'model') },
  { keys: 'Ctrl+Shift+E', name: 'Effort', group: 'Message', run: () => openPicker(rootOf(), 'effort') },
  { keys: '1…9', name: 'Pick an item in an open menu or question', group: 'Message', elsewhere: true },

  { keys: 'Ctrl+K', name: 'Search chats, messages and commands', group: 'App', run: () => openDialog({ kind: 'palette' }) },
  { keys: 'Ctrl+,', name: 'Settings', group: 'App', run: () => openDialog({ kind: 'settings' }) },
  { keys: 'Ctrl+/', name: 'Keyboard shortcuts', group: 'App', run: () => (useApp.getState().dialogs.some((d) => d.kind === 'shortcuts') ? closeDialog() : openDialog({ kind: 'shortcuts' })) },
  { keys: 'Ctrl+B', name: 'Show or hide the sidebar', group: 'App', run: () => setSidebar({ open: !useApp.getState().sidebar.open }) },
  { keys: 'Alt+Left', name: 'Back', group: 'App', run: () => step('back') },
  { keys: 'Alt+Right', name: 'Forward', group: 'App', run: () => step('forward') }
]

/** Key names as the browser reports them, in one fixed order. */
const comboOf = (e: { ctrlKey: boolean; metaKey: boolean; shiftKey: boolean; altKey: boolean; key: string; code?: string }): string => {
  // Shift changes the character of some keys, and layouts differ, so the position decides for those.
  const byCode: Record<string, string> = { BracketLeft: '[', BracketRight: ']', Backquote: '`', Backslash: '\\', Semicolon: ';', Slash: '/', Comma: ',' }
  const letter = /^Key([A-Z])$/.exec(e.code ?? '')?.[1]
  const key = letter && /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() : e.ctrlKey && byCode[e.code ?? ''] ? byCode[e.code!]! : e.key.toLowerCase()
  return [(e.ctrlKey || e.metaKey) && 'ctrl', e.altKey && 'alt', e.shiftKey && 'shift', key].filter(Boolean).join('+')
}
const NAMES: Record<string, string> = { left: 'arrowleft', right: 'arrowright' }
const byCombo = new Map<string, Shortcut>()
for (const s of SHORTCUTS) {
  if (!s.run) continue
  const parts = s.keys.toLowerCase().split(/(?<=.)\+/)
  const key = parts.pop()!
  byCombo.set([parts.includes('ctrl') && 'ctrl', parts.includes('alt') && 'alt', parts.includes('shift') && 'shift', NAMES[key] ?? key].filter(Boolean).join('+'), s)
}

/** In a dialog only the keys that belong to the app itself work. */
const IN_DIALOG = new Set(['ctrl+/', 'ctrl+k', 'ctrl+,'])

function press(combo: string): boolean {
  const shortcut = byCombo.get(combo)
  if (!shortcut?.run) return false
  const { dialogs, mode } = useApp.getState()
  if (dialogs.length && !IN_DIALOG.has(combo)) return false
  // A window for one chat has no sidebar.
  if (mode.chat && combo === 'ctrl+b') return false
  shortcut.run()
  return true
}

export function startKeys(): void {
  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.isComposing) return
    const combo = comboOf(e)
    if (!combo.includes('+')) return
    // The terminal needs its own Ctrl keys; only the ones that no shell uses go to the app.
    const inTerminal = (e.target as Element | null)?.closest?.('.xterm') != null
    if (inTerminal && ['ctrl+w', 'ctrl+n', 'ctrl+o', 'ctrl+k', 'ctrl+b', 'ctrl+\\', 'ctrl+/', 'alt+arrowleft', 'alt+arrowright'].includes(combo)) return
    if (press(combo)) {
      e.preventDefault()
      e.stopPropagation()
    }
  }, true)
  on('menu', ({ command }) => {
    if (command === 'new') return newChat()
    if (!command.startsWith('key:')) return
    const parts = command.slice(4).split('+')
    const key = parts.at(-1) || '+'
    press([parts.includes('ctrl') && 'ctrl', parts.includes('alt') && 'alt', parts.includes('shift') && 'shift', key].filter(Boolean).join('+'))
  })
  // Any other letter goes to the message box, as long as nothing else wants it.
  addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || document.activeElement !== document.body) return
    const id = focusedChat()
    const { view, dialogs, covers } = useApp.getState()
    if (dialogs.length || covers || (digitOf(e) && document.querySelector('.request'))) return
    // At once, so this letter already lands there.
    if (id) focusBoxNow(id)
    else if (view.page === 'new') focusBoxNow('new')
  })
}

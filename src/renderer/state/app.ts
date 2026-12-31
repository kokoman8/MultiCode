// State of this window: what is open, the lists from the main process, dialogs and notices.
import { create } from 'zustand'
import { DEFAULT_SETTINGS } from '../../shared/defaults.ts'
import type { AppInfo, NewSession, WorktreeState } from '../../shared/ipc.ts'
import type { AccountsState, Capabilities, CodexState, Environment, Group, ImageRef, Notice, Provider, SessionRow, Settings } from '../../shared/types.ts'
import { call, messageOf, on } from '../lib/api.ts'
import { keep, recall } from '../lib/util.ts'

export type View =
  | { page: 'new'; folder?: string; environment?: string; text?: string; key?: number }
  | { page: 'chats'; ids: string[]; focus: number; sizes: number[] }
  | { page: 'projects'; folder?: string }
  | { page: 'sessions'; archived?: boolean }
  | { page: 'memory'; folder?: string; section?: 'instructions' | 'memory' }
  | { page: 'plugins'; tab?: 'plugins' | 'skills' | 'agents' | 'markets'; folder?: string }
  | { page: 'mcp'; folder?: string }
  | { page: 'rules'; folder?: string }
  | { page: 'import' }

export type Dialog =
  | { kind: 'settings'; page?: string }
  | { kind: 'palette'; mode?: 'all' | 'resume'; query?: string }
  | { kind: 'shortcuts'; tab?: 'keys' | 'commands' }
  | { kind: 'status'; id?: string }
  | { kind: 'stats'; id: string }
  | { kind: 'hooks'; folder?: string }
  | { kind: 'environment'; env?: Environment; folder?: string }
  | { kind: 'handoff'; id: string; to: Provider; model?: string; effort?: string }
  | { kind: 'delete'; id: string }
  | { kind: 'rename'; id: string }
  | { kind: 'name'; title: string; label: string; value?: string; done(name: string | undefined): void }
  | { kind: 'rewind'; id: string; uuid?: string }
  | { kind: 'worktree'; state: WorktreeState; verb: string; done(choice: 'keep' | 'discard' | undefined): void }
  | { kind: 'image'; images: ImageRef[]; at: number }
  | { kind: 'task'; from: string; title: string; prompt: string }
  | { kind: 'text'; title: string; text: string; mono?: boolean }
  /** A terminal with a command typed in; I run it myself. */
  | { kind: 'voice'; draftKey: string }
  | { kind: 'connection'; mode: 'ssh' | 'wsl' | 'remote'; provider: Provider; folder?: string }
  | { kind: 'terminal'; title: string; text: string; command: string; done?(): void }
  | { kind: 'choose'; title: string; text?: string; options: { id: string; label: string; tone?: 'primary' | 'danger' }[]; done(id: string | undefined): void }

export interface WindowMode {
  /** A second window shows one chat, or one pane of it. */
  chat?: string
  pane?: string
}

interface AppState {
  mode: WindowMode
  info?: AppInfo
  settings: Settings
  accounts: AccountsState
  codex: CodexState
  rows: SessionRow[]
  byId: Record<string, SessionRow>
  groups: Group[]
  ready: boolean
  environments: Environment[]
  capabilities: Record<string, Capabilities>
  notices: Notice[]
  view: View
  back: View[]
  forward: View[]
  sidebar: { open: boolean; width: number }
  dialogs: Dialog[]
  /** Menus and dialogs that are open; native views have to make room for them. */
  covers: number
  dark: boolean
}

const readMode = (): WindowMode => {
  const [, chat, pane] = /^#\/window\/([^/]+)\/([^/]*)/.exec(location.hash) ?? []
  return chat ? { chat, ...(pane ? { pane: decodeURIComponent(pane) } : {}) } : {}
}
const mode = readMode()

const startView = (): View => {
  if (mode.chat) return { page: 'chats', ids: [mode.chat], focus: 0, sizes: [1] }
  const last = recall<View | null>('view', null)
  return last?.page === 'chats' && last.ids.length ? last : { page: 'new' }
}

export const useApp = create<AppState>()(() => ({
  mode,
  settings: DEFAULT_SETTINGS,
  accounts: { status: 'loading', accounts: [], auto: { running: false, threshold: 90 } },
  codex: { status: 'loading', limits: [], models: [] },
  rows: [],
  byId: {},
  groups: [],
  ready: false,
  environments: [],
  capabilities: {},
  notices: [],
  view: startView(),
  back: [],
  forward: [],
  sidebar: recall('sidebar', { open: true, width: 277 }),
  dialogs: [],
  covers: 0,
  dark: matchMedia('(prefers-color-scheme: dark)').matches
}))

const { setState: set, getState: get } = useApp

// ---------------------------------------------------------------- notices

export function notify(notice: Omit<Notice, 'id'> & { id?: string }): void {
  const full: Notice = { ...notice, id: notice.id ?? crypto.randomUUID() }
  set((s) => ({ notices: [...s.notices.filter((n) => n.id !== full.id && n.text !== full.text), full].slice(-4) }))
  if (!full.sticky) setTimeout(() => dismiss(full.id), full.tone === 'error' ? 9_000 : 5_000)
}
export const dismiss = (id: string): void => set((s) => ({ notices: s.notices.filter((n) => n.id !== id) }))

/** Runs something and shows the reason when it fails. */
export async function attempt<T>(work: Promise<T> | (() => Promise<T>), what?: string): Promise<T | undefined> {
  try {
    return await (typeof work === 'function' ? work() : work)
  } catch (error) {
    notify({ tone: 'error', text: what ?? messageOf(error), ...(what ? { detail: messageOf(error) } : {}) })
    return undefined
  }
}

// ---------------------------------------------------------------- dialogs

export const openDialog = (dialog: Dialog): void => set((s) => ({ dialogs: [...s.dialogs.filter((d) => d.kind !== dialog.kind || d.kind === 'choose'), dialog] }))
export const closeDialog = (dialog?: Dialog): void => set((s) => ({ dialogs: dialog ? s.dialogs.filter((d) => d !== dialog) : s.dialogs.slice(0, -1) }))

export const choose = (title: string, options: { id: string; label: string; tone?: 'primary' | 'danger' }[], text?: string): Promise<string | undefined> =>
  new Promise((done) => openDialog({ kind: 'choose', title, options, done, ...(text ? { text } : {}) }))
export const confirm = async (title: string, yes: string, text?: string, danger = true): Promise<boolean> =>
  (await choose(title, [{ id: 'no', label: 'Cancel' }, { id: 'yes', label: yes, tone: danger ? 'danger' : 'primary' }], text)) === 'yes'

export function cover(): () => void {
  set((s) => ({ covers: s.covers + 1 }))
  let open = true
  return () => {
    if (open) set((s) => ({ covers: s.covers - 1 }))
    open = false
  }
}

// ---------------------------------------------------------------- moving around

const sameView = (a: View, b: View): boolean => JSON.stringify({ ...a, focus: 0, sizes: 0 }) === JSON.stringify({ ...b, focus: 0, sizes: 0 })

export function go(view: View, replace = false): void {
  set((s) => (replace || sameView(s.view, view) ? { view } : { view, back: [...s.back, s.view].slice(-60), forward: [] }))
}
export function step(direction: 'back' | 'forward'): void {
  set((s) => {
    const from = s[direction]
    const next = from.at(-1)
    if (!next) return {}
    return direction === 'back' ? { view: next, back: from.slice(0, -1), forward: [...s.forward, s.view] } : { view: next, forward: from.slice(0, -1), back: [...s.back, s.view] }
  })
}

export const focusedChat = (view = get().view): string | undefined => (view.page === 'chats' ? view.ids[view.focus] : undefined)

export function openChat(id: string, how: 'here' | 'split' | 'window' = 'here'): void {
  if (how === 'window') return void attempt(call('window.open', { sessionId: id }))
  const { view } = get()
  if (view.page === 'chats') {
    const at = view.ids.indexOf(id)
    if (at >= 0) return go({ ...view, focus: at }, true)
    if (how === 'split') {
      if (view.ids.length >= 4) return notify({ tone: 'info', text: 'Split view shows up to four chats', detail: 'Take one out with Ctrl+Alt+W first.' })
      return go({ page: 'chats', ids: [...view.ids, id], focus: view.ids.length, sizes: [...view.sizes, 1] })
    }
    if (view.ids.length > 1) return go({ ...view, ids: view.ids.map((x, n) => (n === view.focus ? id : x)) })
  }
  go({ page: 'chats', ids: [id], focus: 0, sizes: [1] })
}

/** Takes a chat out of split view, or leaves for the new-session screen when it was alone. */
export function leaveChat(id: string): void {
  const { view, mode: window_ } = get()
  if (view.page !== 'chats' || !view.ids.includes(id)) return
  if (window_.chat) return window.close()
  const at = view.ids.indexOf(id)
  const ids = view.ids.filter((x) => x !== id)
  if (ids.length) go({ page: 'chats', ids, focus: Math.min(view.focus > at ? view.focus - 1 : view.focus, ids.length - 1), sizes: view.sizes.filter((_, n) => n !== at) })
  else go({ page: 'new' })
}

/** Forgets a chat that no longer exists, also in the history. */
export function dropChat(id: string): void {
  leaveChat(id)
  const clean = (list: View[]): View[] => list.filter((v) => v.page !== 'chats' || !v.ids.includes(id))
  set((s) => ({ back: clean(s.back), forward: clean(s.forward) }))
}

export const newChat = (more: Omit<Extract<View, { page: 'new' }>, 'page' | 'key'> = {}): void => go({ page: 'new', ...more, key: Date.now() })

export async function createChat(input: NewSession, how: 'here' | 'split' | 'none' = 'here'): Promise<string | undefined> {
  const made = await attempt(call('sessions.create', input), 'The chat could not be started')
  if (made && how !== 'none') openChat(made.id, how)
  return made?.id
}

// ---------------------------------------------------------------- lists from the main process

export const capabilityKey = (provider: Provider, cwd?: string): string => `${provider}:${(cwd ?? '').toLowerCase()}`
const asking = new Set<string>()
export function loadCapabilities(provider: Provider, cwd?: string, refresh = false): void {
  const key = capabilityKey(provider, cwd)
  if (asking.has(key) || (!refresh && get().capabilities[key])) return
  asking.add(key)
  call('capabilities.get', { provider, ...(cwd ? { cwd } : {}), ...(refresh ? { refresh } : {}) })
    .then((caps) => set((s) => ({ capabilities: { ...s.capabilities, [key]: caps } })), () => {})
    .finally(() => asking.delete(key))
}
/** The app asks the CLI again when its list is old; a newer one arrives as an event. */
export const renewCapabilities = (provider: Provider, cwd?: string): void => void (provider === 'claude' && call('capabilities.get', { provider, ...(cwd ? { cwd } : {}) }).catch(() => {}))

export async function saveSettings(change: Partial<Settings>): Promise<void> {
  set((s) => ({ settings: { ...s.settings, ...change } }))
  const saved = await attempt(call('settings.set', change), 'The setting was not saved')
  if (saved) set({ settings: saved })
}
export function setSidebar(change: Partial<AppState['sidebar']>): void {
  set((s) => ({ sidebar: { ...s.sidebar, ...change } }))
  keep('sidebar', get().sidebar)
}
export const setEnvironments = (environments: Environment[]): void => set({ environments })
export const setAccounts = (accounts: AccountsState): void => set({ accounts })

const takeRows = (rows: SessionRow[], groups: Group[], ready: boolean): void => set({ rows, groups, ready, byId: Object.fromEntries(rows.map((r) => [r.id, r])) })

/** Connects this window; resolves once there is something to draw. */
export async function connect(): Promise<void> {
  on('rows', ({ rows, groups, ready }) => takeRows(rows, groups, ready))
  on('settings', (settings) => set({ settings }))
  on('accounts', (accounts) => set({ accounts }))
  on('codex', (codex) => set({ codex }))
  on('capabilities', ({ cwd, home, caps }) => set((s) => ({ capabilities: { ...s.capabilities, [capabilityKey('claude', cwd)]: caps, ...(home ? { [capabilityKey('claude')]: caps } : {}) } })))
  on('notice', notify)
  matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => set({ dark: e.matches }))
  useApp.subscribe((s, before) => {
    if (s.view !== before.view && !s.mode.chat) keep('view', s.view)
  })
  const [settings, list] = await Promise.all([call('settings.get'), call('sessions.list')])
  set({ settings })
  takeRows(list.rows, list.groups, list.ready)
  void call('app.info').then((info) => {
    set({ info })
    if (get().mode.chat) return
    if (info.firstLaunch && !settings.setupSeen) {
      openDialog({ kind: 'settings', page: 'setup' })
      void saveSettings({ setupSeen: true })
    }
    if (info.testMode) return
    const check = () => {
      if (!get().settings.checkUpdates) return
      void call('updates.check').then(version => {
        if (version && get().settings.checkUpdates) notify({ tone: 'info', text: 'MultiCode ' + version + ' is available', detail: 'Open Settings > App to download and install.', sticky: true })
      }).catch(() => {})
    }
    check()
    setInterval(check, 24 * 60 * 60 * 1000)
  })
  void call('accounts.get').then((accounts) => set({ accounts }))
  void call('codex.get', {}).then((codex) => set({ codex })).catch(() => {})
  void call('env.list').then((environments) => set({ environments }))
}

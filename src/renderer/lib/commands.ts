// Runs what is typed after a slash.
import { modeName } from '../../shared/defaults.ts'
import { routeCommand, type AppCommand, type NativeCommand } from '../../shared/commands.ts'
import type { Attachment, Provider } from '../../shared/types.ts'
import { attempt, capabilityKey, leaveChat, loadCapabilities, newChat, notify, openChat, openDialog, go, saveSettings, useApp } from '../state/app.ts'
import { chatOf, metaOf, sendMessage, stopChat, useSideChats } from '../state/chats.ts'
import { showPane } from '../state/layouts.ts'
import { openMenu } from '../ui/menu.tsx'
import { call } from './api.ts'
import { copy, openIn } from './open.ts'
import { fuzzy } from './util.ts'

export interface Place {
  draftKey?: string
  chatId?: string
  cwd?: string
  provider: Provider
  /** Changes the choices of a chat that does not exist yet. */
  choose?(change: { model?: string; effort?: string; mode?: 'plan' }): void
  /** Element the pickers open at. */
  root?: Element | null
}

/** Opens one of the pickers under the message box, for shortcuts and commands. */
export const openPicker = (root: Element | null | undefined, which: 'model' | 'effort' | 'mode' | 'provider' | 'context' | 'plus'): boolean => {
  const button = root?.querySelector<HTMLElement>(`[data-picker="${which}"]`)
  button?.click()
  return Boolean(button)
}

/** True when the text was a command and has been dealt with. */
export async function runCommand(text: string, attachments: Attachment[], place: Place, send: (text: string, attachments: Attachment[]) => void): Promise<void> {
  const caps = useApp.getState().capabilities[capabilityKey(place.provider, place.cwd)]
  const route = routeCommand(text, caps?.commands ?? [], place.provider)
  if (!route || route.to === 'cli') return send(text, attachments)
  if (route.to === 'elsewhere') {
    const id = crypto.randomUUID()
    notify({ id, tone: 'info', text: `/${route.name}`, detail: route.text, sticky: true })
    if (route.terminal && place.chatId) offerTerminal.set(id, { chatId: place.chatId, command: route.terminal })
    return
  }
  if (route.to === 'unknown') {
    // The list may be old, or the text may start with a slash without being a command.
    loadCapabilities(place.provider, place.cwd, true)
    const { choose } = await import('../state/app.ts')
    const answer = await choose(`There is no command /${route.name}`, [{ id: 'no', label: 'Cancel' }, { id: 'send', label: 'Send as a message', tone: 'primary' }], 'Neither MultiCode nor Claude Code offers it in this folder. Type / to see the list.')
    if (answer === 'send') send(text, attachments)
    return
  }
  await native(route.command, route.args, place, send)
}

/** Notices that can open a terminal, by notice. */
export const offerTerminal = new Map<string, { chatId: string; command: string }>()

async function native(command: AppCommand, args: string, place: Place, send: (text: string, attachments: Attachment[]) => void): Promise<void> {
  const { chatId, cwd } = place
  const folder = cwd ? { folder: cwd } : {}
  const withChat = (run: (id: string) => unknown): unknown => (chatId ? run(chatId) : notify({ tone: 'info', text: `/${command.name} needs an open chat` }))
  const actions: Record<NativeCommand, () => unknown> = {
    voice: () => openDialog({ kind: 'voice', draftKey: place.draftKey ?? chatId ?? 'new' }),
    connection: () => openDialog({ kind: 'connection', mode: command.name === 'ssh' || command.name === 'wsl' ? command.name : 'remote', provider: place.provider, ...folder }),
    resume: () => openDialog({ kind: 'palette', mode: 'resume', ...(args ? { query: args } : {}) }),
    clear: () => newChat(folder),
    settings: () => {
      const theme = /^theme=(light|dark|system)$/i.exec(args)?.[1]?.toLowerCase()
      if (theme) return saveSettings({ theme: theme as 'light' | 'dark' | 'system' })
      // Other "key=value" pairs are settings of Claude Code itself.
      if (args.includes('=') && place.provider === 'claude') return send(`/config ${args}`, [])
      openDialog({ kind: 'settings', ...(args ? { page: args } : {}) })
    },
    appearance: () => openDialog({ kind: 'settings', page: 'appearance' }),
    notifications: () => openDialog({ kind: 'settings', page: 'notifications' }),
    rules: () => go({ page: 'rules', ...folder }),
    hooks: () => openDialog({ kind: 'hooks', ...folder }),
    memory: () => go({ page: 'memory', ...folder }),
    mcp: () => go({ page: 'mcp', ...folder }),
    plugins: () => go({ page: 'plugins', tab: 'plugins', ...folder }),
    skills: () => go({ page: 'plugins', tab: 'skills', ...folder }),
    agents: () => go({ page: 'plugins', tab: 'agents', ...folder }),
    changes: () => withChat((id) => showPane(id, 'changes')),
    tasks: () => withChat((id) => showPane(id, 'tasks')),
    plan: async () => {
      if (args === 'open') return withChat((id) => showPane(id, 'plan'))
      if (chatId) await attempt(call('sessions.set', { id: chatId, mode: 'plan' }))
      else place.choose?.({ mode: 'plan' })
      if (args) send(args, [])
      else notify({ tone: 'info', text: `${modeName('plan')} mode is on`, detail: 'Claude looks around and proposes a plan before it changes anything.' })
    },
    side: () => withChat(async (chat) => {
      const id = await openSide(chat)
      if (id && args) void sendMessage(id, args)
    }),
    fork: () => withChat(async (id) => {
      const made = await attempt(call('sessions.fork', { id }), 'The chat could not be copied')
      if (!made) return
      openChat(made.id)
      if (args) void sendMessage(made.id, args)
    }),
    rewind: () => withChat((id) => openDialog({ kind: 'rewind', id })),
    'add-dir': () => withChat(async (id) => {
      const dir = args || (await call('files.pickFolder', { title: 'Add a folder to this chat' }))
      if (dir && (await attempt(call('sessions.addDir', { id, dir }).then(() => true), 'The folder was not added'))) notify({ tone: 'success', text: 'Folder added', detail: dir })
    }),
    cd: async () => {
      const dir = args || (await call('files.pickFolder', { title: 'Go on in another folder' }))
      if (!dir) return
      if (!chatId) return newChat({ folder: dir })
      const made = await attempt(call('sessions.fork', { id: chatId, cwd: dir }), 'The folder could not be changed')
      if (!made) return
      openChat(made.id)
      notify({ tone: 'success', text: `Goes on in ${dir}`, detail: 'This is a copy with the whole history. The earlier chat stays where it was.' })
    },
    rename: () => withChat(async (id) => {
      if (args) await attempt(call('sessions.rename', { id, title: args }))
      else openDialog({ kind: 'rename', id })
    }),
    copy: () => withChat((id) => {
      const answers = chatOf(id)?.timeline.items.filter((i) => i.type === 'text' && i.text.trim()) ?? []
      const item = answers.at(-(Number(args) || 1))
      if (item?.type === 'text') copy(item.text, 'Answer copied')
      else notify({ tone: 'info', text: 'There is no answer to copy yet' })
    }),
    export: () => withChat(async (id) => {
      const path = await attempt(call('sessions.export', { id, format: args === 'text' ? 'text' : 'markdown' }), 'The chat could not be saved')
      if (path) notify({ tone: 'success', text: 'Chat saved', detail: path })
    }),
    stop: () => withChat(stopChat),
    exit: () => withChat((id) => leaveChat(id)),
    model: async () => {
      const models = useApp.getState().capabilities[capabilityKey(place.provider, cwd)]?.models ?? []
      if (!args) return void openPicker(place.root, 'model')
      const best = models.map((m) => ({ m, score: m.id === args ? 9999 : fuzzy(`${m.name} ${m.id}`, args) })).filter((x) => x.score !== undefined).sort((a, b) => b.score! - a.score!)[0]?.m
      const model = best?.id ?? args
      if (chatId) await attempt(call('sessions.set', { id: chatId, model }))
      else place.choose?.({ model })
      notify({ tone: 'success', text: `Model: ${best?.name ?? model}` })
    },
    effort: async () => {
      if (!args) return void openPicker(place.root, 'effort')
      const effort = args.toLowerCase() === 'extra' ? 'xhigh' : args.toLowerCase()
      if (chatId) await attempt(call('sessions.set', { id: chatId, effort }))
      else place.choose?.({ effort })
      notify({ tone: 'success', text: `Effort: ${args}` })
    },
    style: () => {
      const caps = useApp.getState().capabilities[capabilityKey('claude', cwd)]
      const anchor = place.root?.querySelector('[data-picker="plus"]') ?? document.body
      openMenu(anchor, [{ heading: 'Output style' }, ...(caps?.outputStyles ?? []).map((name) => ({ label: name === 'default' ? 'Default' : name, checked: name === caps?.outputStyle, onPick: () => send(`/output-style ${name}`, []) }))], { side: 'top' })
    },
    stats: () => openDialog(chatId ? { kind: 'stats', id: chatId } : { kind: 'settings', page: 'usage' }),
    usage: () => openDialog({ kind: 'settings', page: 'usage' }),
    status: () => openDialog({ kind: 'status', ...(chatId ? { id: chatId } : {}) }),
    help: () => openDialog({ kind: 'shortcuts', tab: 'commands' }),
    shortcuts: () => openDialog({ kind: 'shortcuts' }),
    reload: async () => {
      loadCapabilities(place.provider, cwd, true)
      if (chatId) await attempt(call('sessions.restart', { id: chatId }))
      notify({ tone: 'success', text: 'Plugins and skills are loaded again' })
    },
    restart: () => withChat(async (id) => {
      if (await attempt(call('sessions.restart', { id }).then(() => true))) notify({ tone: 'success', text: 'Restarted', detail: 'The chat goes on with the next message.' })
    })
  }
  await actions[command.action]()
}

/** Opens the side chat of a chat, a new one when there is none yet. */
export async function openSide(chatId: string, fresh = false): Promise<string | undefined> {
  // The pane itself says why there is none.
  if (metaOf(chatId)?.provider === 'codex') return void showPane(chatId, 'side')
  const known = useSideChats.getState()[chatId]
  const id = !fresh && known ? known : (await attempt(call('sessions.side', { id: chatId })))?.id
  if (!id) return undefined
  useSideChats.setState({ [chatId]: id })
  showPane(chatId, 'side')
  return id
}

export const revealFolder = (cwd: string): void => void openIn(undefined, cwd, 'explorer')
export { saveSettings }

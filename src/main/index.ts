// Starts the app and connects its parts.
import { folderTrust } from './services/folder-trust.ts'
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { app, dialog, Menu, nativeTheme, powerMonitor, shell } from 'electron'
import type { Notice } from '../shared/types.ts'
import { CodexEngine } from './engine/codex.ts'
import { folderOf, handlers, type Services } from './handlers.ts'
import { Importer } from './importer/importer.ts'
import { OriginalIndex } from './importer/originals.ts'
import { claudeHome, testMode } from './paths.ts'
import { Accounts } from './services/accounts.ts'
import { CapabilityCache } from './services/capabilities.ts'
import { Codex } from './services/codex.ts'
import { Environments } from './services/environments.ts'
import { Files } from './services/files.ts'
import { DevServers } from './services/launch.ts'
import { MediaStore } from './services/media.ts'
import { Memory } from './services/memory.ts'
import { Plugins } from './services/plugins.ts'
import { PullRequests } from './services/pull-requests.ts'
import { Search } from './services/search.ts'
import { Stats } from './services/stats.ts'
import { Sites } from './services/sites.ts'
import { Terminals } from './services/terminals.ts'
import { Catalog } from './sessions/catalog.ts'
import { Locks } from './sessions/locks.ts'
import { Manager } from './sessions/manager.ts'
import { lastMessages, providerName } from './sessions/writing.ts'
import { SettingsStore } from './settings.ts'
import { BrowserPanes } from './shell/browser.ts'
import { listen } from './shell/ipc.ts'
import { Notifier } from './shell/notify.ts'
import { closeNetwork, registerSchemes, serve } from './shell/protocols.ts'
import { AppTray } from './shell/tray.ts'
import { Windows } from './shell/windows.ts'
import { appTools, type ToolHost } from './tools/app-tools.ts'
import { desktopRequest, desktopTools } from './tools/desktop-tools.ts'
import { browserTools } from './tools/browser-tools.ts'

app.setName('MultiCode')
app.setAppUserModelId('dev.jonas.switchboard')
// The app was called Switchboard at first. Its data stays where it is, and so do
// the names inside chats and settings, so everything from before keeps working.
app.setPath('userData', (testMode && process.env['SWITCHBOARD_DATA']) || join(app.getPath('appData'), process.argv.includes('--acp-preview') ? 'MultiCode-ACP-Preview' : 'Switchboard'))
// The SDK's own helpers have to look in the same place as everything else.
if (testMode && process.env['SWITCHBOARD_CLAUDE_HOME']) process.env['CLAUDE_CONFIG_DIR'] = claudeHome

registerSchemes()
Menu.setApplicationMenu(null)

if (!app.requestSingleInstanceLock()) app.quit()
else void app.whenReady().then(start)

const HOUR = 3_600_000

async function start(): Promise<void> {
  const dataFolder = app.getPath('userData')
  const settings = new SettingsStore(dataFolder)
  const get = (): ReturnType<SettingsStore['get']> => settings.get()
  nativeTheme.themeSource = get().theme

  const catalog = new Catalog(dataFolder)
  const locks = new Locks()
  const media = new MediaStore(dataFolder, (id) => catalog.findFile(id))
  const windows = new Windows(dataFolder, get)
  const environments = new Environments(dataFolder)
  const capabilities = new CapabilityCache(dataFolder, (cwd, home, caps) => windows.emit('capabilities', { cwd, home, caps }))
  // The live check runs next to my real chats and must not copy their text anywhere.
  const only = testMode ? process.env['SWITCHBOARD_INDEX_ONLY'] : undefined
  const search = new Search(dataFolder, join(import.meta.dirname, 'search-worker.js'), () => [
    ...catalog.transcripts().filter((t) => !only || t.path.includes(only)).map((t) => ({ ...t, kind: 'claude' as const })),
    // What was said with ChatGPT is only in the app's own files.
    ...catalog.entries().filter((e) => e.codexId).map((e) => ({ id: e.id, path: join(dataFolder, 'chats', `${e.id}.jsonl`), kind: 'own' as const, at: e.updatedAt ?? 0 }))
  ])
  const stats = new Stats(dataFolder, join(import.meta.dirname, 'stats-worker.js'))
  const originals = new OriginalIndex()
  const sites = new Sites(dataFolder)
  const emit: Windows['emit'] = (name, payload) => windows.emit(name, payload)
  const notice = (n: Omit<Notice, 'id'>): void => emit('notice', { ...n, id: randomUUID() })
  const show = (sessionId: string): void => {
    windows.showMain()
    windows.main?.webContents.send('event:show', { sessionId })
  }
  const notifier = new Notifier(get, show)
  const trash = (path: string): Promise<void> => shell.trashItem(path)
  const terminals = new Terminals(emit)
  let browser: BrowserPanes | undefined
  const servers = new DevServers({
    folder: (id) => {
      const meta = catalog.meta(id)
      return meta?.cwd ?? folderOf({ manager }, id)
    },
    variables: (id) => environments.values(catalog.meta(id)?.environment),
    changed: () => browser?.serversChanged()
  })

  const accounts = new Accounts({
    dataFolder, settings: get, notice,
    saveAuto: (autoSwitch) => void settings.set({ autoSwitch }),
    changed: (state) => {
      emit('accounts', state)
      tray?.update(state, waiting())
    },
    switched: (account) => {
      if (account) manager.accountChanged(account.label)
    }
  })
  const codex = new Codex((state) => emit('codex', state))

  // ---------------------------------------------------------------- tools for Claude

  const toolHost = (chatId: string): ToolHost => ({
    cwd: () => folderOf({ manager }, chatId),
    chats: {
      list: async ({ query, archived, limit }) => {
        const words = (query ?? '').toLowerCase().split(/\s+/).filter(Boolean)
        return manager.rows().rows
          .filter((r) => r.id !== chatId && (archived || !r.archived) && words.every((w) => `${r.title} ${r.cwd}`.toLowerCase().includes(w)))
          .slice(0, limit)
          .map((r) => ({ id: r.id, title: r.title, folder: r.cwd, status: r.status, updated: new Date(r.updatedAt).toISOString(), archived: r.archived === true }))
      },
      read: async (id, { limit }) => lastMessages(await manager.recent(id), limit),
      send: async (id, text) => {
        if (id === chatId) throw new Error('That is this chat.')
        if (!catalog.meta(id)) throw new Error('There is no chat with this ID.')
        await manager.send(id, text, [], { kind: 'session', name: catalog.meta(chatId)?.title ?? 'another chat', sessionId: chatId })
        return 'Sent. That chat works on it now; read it later with read_chat.'
      },
      rename: (id, title) => manager.rename(id, title),
      archive: async (id, archived) => {
        if (id === chatId) throw new Error('A chat cannot archive itself.')
        const { needsAnswer } = await manager.archive(id, archived)
        return needsAnswer ? `Not archived: its worktree has ${needsAnswer.changes.length} changed files and ${needsAnswer.commits} commits that are nowhere else. The user has to decide about them in the sidebar.` : archived ? 'Archived.' : 'Brought back.'
      },
      open: async (id, how) => {
        if (!catalog.meta(id)) throw new Error('There is no chat with this ID.')
        if (how === 'window') windows.openChat(id)
        else windows.emitTo('show', { sessionId: id, ...(how === 'split' ? { how } : {}) })
      }
    },
    terminal: {
      list: () => terminals.list(chatId).map((t) => ({ id: t.id, title: t.title, running: t.exited === undefined })),
      read: (id, lines) => terminals.text(chatId, id, lines)
    },
    showPane: (pane) => emit('pane', { sessionId: chatId, pane, open: true }),
    desktop: get().desktopTools ? desktopTools({
      enabled: () => get().desktopTools && !['plan', 'dontAsk'].includes(manager.mode(chatId)),
      approve: async (message, detail) => (await dialog.showMessageBox({
        type: 'question', title: 'Desktop access', message,
        detail: JSON.stringify(catalog.meta(chatId)?.title ?? 'Chat') + '\n' + detail,
        buttons: ['Cancel', 'Allow once'], defaultId: 0, cancelId: 0, noLink: true
      })).response === 1,
      execute: desktopRequest
    }) : [],
    browser: get().browserTools && browser
      ? browserTools({ sessionId: chatId, panes: browser, servers, sites, mode: () => manager.mode(chatId), ask: (request) => manager.askMe(chatId, request), show: () => emit('pane', { sessionId: chatId, pane: 'browser', open: true }) })
      : [],
    settled: () => Sites.free(browser?.tab(chatId)?.view.webContents.getURL() ?? '') || manager.mode(chatId) !== 'auto'
  })

  // ---------------------------------------------------------------- chats

  let usageAt = 0
  /** Ends what belongs to a chat I closed. */
  const closed = (chatId: string): void => {
    terminals.closeAll(chatId)
    browser?.close(chatId)
    sites.endSession(chatId)
    const folder = catalog.meta(chatId)?.cwd
    if (!folder || !catalog.list().some((m) => m.id !== chatId && !m.archived && m.cwd === folder && manager.live().includes(m.id))) void servers.stopAll(chatId).catch(() => {})
  }
  const manager = new Manager(
    {
      dataFolder, emit, trash, closed, settings: get,
      trust: folderTrust(async (paths) => {
        if (testMode && !app.isPackaged) return true
        const result = await dialog.showMessageBox({
          type: 'question', title: 'Folder trust', message: paths.length === 1 ? 'Do you trust this folder?' : 'Do you trust these folders?',
          detail: paths.join('\n') + '\n\nProject settings and hooks can run commands on your computer. Only continue if you trust the source. This choice lasts until you quit the app.',
          buttons: ['Cancel', 'Trust and continue'], defaultId: 0, cancelId: 0, noLink: true
        })
        return result.response === 1
      }),
      variables: (id) => environments.values(id),
      seen: (id) => windows.seen(id),
      notify: (message) => notifier.show(message),
      tools: (chatId) => (chatId.startsWith('side-') ? undefined : appTools(toolHost(chatId))),
      codex: (options, events) => new CodexEngine(options, events, { keepImage: (type, data) => media.keep(type, data), shareFile: (path) => ({ src: media.share(path), mediaType: 'image/png' }) }),
      cost: (claudeId, models) => stats.cost(claudeId, models),
      codexTokens: (chatId, model, total) => stats.codexTokens(chatId, model, total),
      limits: (provider, limits) => (provider === 'codex' ? codex.note(limits) : accounts.note(limits)),
      refused: (provider, reason) => {
        if (provider === 'codex') {
          void codex.read(true)
          if (reason === 'login') notice({ tone: 'warning', text: 'Codex is not signed in', detail: 'Run "codex login" in a terminal, then try again.', sticky: true })
          return
        }
        const active = accounts.active()
        if (reason === 'login') notice({ tone: 'warning', text: active ? `The login of ${active.label} has expired` : 'Claude Code is not signed in', detail: active ? `Run "cswap login ${active.number}" in a terminal, or switch to another account.` : 'Run "claude auth login" in a terminal.', sticky: true })
        void accounts.refresh().then((state) => {
          if (reason !== 'limit' || state.auto.running) return
          const free = state.accounts.find((a) => !a.active && !a.disabled && a.state !== 'expired' && a.limits.every((l) => l.pct < 100))
          notice(free ? { tone: 'warning', text: `${active?.label ?? 'This account'} is at its limit`, detail: `Switch to ${free.label} in the account menu, or turn on automatic switching.`, sticky: true } : { tone: 'warning', text: 'All Claude accounts are at their limit', detail: 'You can wait for the reset, or hand this chat to ChatGPT yourself.', sticky: true })
        })
      },
      capabilities: (cwd, caps) => capabilities.note(cwd, caps),
      turnEnded: (chatId) => {
        if (Date.now() - usageAt > 20_000) {
          usageAt = Date.now()
          if (manager.provider(chatId) === 'claude') void accounts.refresh()
          else void codex.read(true)
        }
        indexSoon()
        if (catalog.meta(chatId)?.prs?.length) void prs.read(chatId).catch(() => {})
      },
      belongsToOriginal: (id) => originals.has(id)
    },
    catalog, locks, media
  )

  const prs = new PullRequests(dataFolder, {
    meta: (id) => catalog.meta(id),
    watched: () => catalog.entries().filter((e) => !e.archived && !e.hidden && e.prs?.length && (e.autoFix?.length || windows.seen(e.id) || get().autoArchive)).map((e) => e.id),
    remember: (id, list) => manager.flag(id, (e) => (e.prs = list)),
    fixing: (id) => catalog.get(id)?.autoFix ?? [],
    changed: (sessionId, list) => emit('pr', { sessionId, list }),
    send: (id, text) => manager.send(id, text, [], { kind: 'task', name: 'Auto-fix' }),
    finished: (id) => {
      if (!get().autoArchive || catalog.meta(id)?.archived) return
      const title = catalog.meta(id)?.title ?? ''
      void manager.archive(id, true).then(({ needsAnswer }) => !needsAnswer && notice({ tone: 'info', text: `Archived “${title}”`, detail: 'Its pull request is merged or closed.' })).catch(() => {})
    }
  })

  browser = new BrowserPanes({
    settings: get, emit, servers,
    windowOf: (contents) => windows.windowOf(contents),
    mainWindow: () => windows.main,
    folders: () => [...new Set(catalog.list().flatMap((m) => [m.cwd, ...(m.extraDirs ?? [])]))],
    keepImage: (bytes, type, name) => {
      const path = media.save(bytes, type, name)
      return { path, src: media.share(path) }
    }
  })
  const files = new Files((id) => {
    const meta = catalog.meta(id)
    return meta ? [meta.cwd, ...(meta.extraDirs ?? [])] : []
  }, media)
  const memory = new Memory(trash, () => catalog.folders().map((f) => f.path))
  const importer = new Importer(catalog, locks, () => get().allowBypass)
  const plugins = new Plugins()

  // ---------------------------------------------------------------- list and search

  let indexing: NodeJS.Timeout | undefined
  const indexSoon = (): void => {
    indexing ??= setTimeout(() => {
      indexing = undefined
      search.index()
    }, 5_000)
  }
  let refreshed = 0
  const refresh = async (): Promise<void> => {
    refreshed = Date.now()
    await catalog.refresh()
    manager.changed()
    indexSoon()
  }
  // Chats made in a terminal meanwhile show up when I come back to the window.
  app.on('browser-window-focus', () => Date.now() - refreshed > 15_000 && void refresh())
  const slow = setInterval(() => void refresh(), HOUR / 6)

  // ---------------------------------------------------------------- windows

  const waiting = (): number => manager.rows().rows.filter((r) => r.status === 'waiting').length
  let tray: AppTray | undefined
  let quitting = false
  const quit = async (now = testMode): Promise<void> => {
    if (quitting) return
    const busy = manager.rows().rows.filter((r) => r.status === 'running' || r.status === 'waiting').length
    if (busy && !now) {
      const { response } = await dialog.showMessageBox({ type: 'question', title: 'MultiCode', message: busy === 1 ? 'One chat is still working.' : `${busy} chats are still working.`, detail: 'Quitting stops the current step. The chats stay saved and can go on later.', buttons: ['Quit', 'Keep running'], defaultId: 1, cancelId: 1, noLink: true })
      if (response === 1) return
    }
    quitting = true
    windows.quitting = true
    clearInterval(slow)
    accounts.close()
    notifier.close()
    prs.close()
    terminals.closeAll()
    tray?.close()
    const work = Promise.allSettled([manager.stopAll(), servers.stopAll(), browser?.end()])
    await Promise.race([work, new Promise((r) => setTimeout(r, 5_000))])
    search.close()
    stats.close()
    for (const store of [settings, catalog, environments, capabilities, sites, windows]) store.close()
    app.exit(0)
  }

  const services: Services = { dataFolder, settings, manager, windows, media, files, environments, capabilities, search, stats, terminals, servers, browser, sites, prs, accounts, codex, memory, importer, plugins, quit: () => void quit() }
  serve({ pages: join(import.meta.dirname, '../renderer'), media, item: (chatId, itemId) => manager.item(chatId, itemId) })
  closeNetwork()
  listen(handlers(services), (contents) => windows.isOurs(contents))

  windows.onSeen = (id) => {
    if (catalog.get(id)?.unread) manager.flag(id, (e) => delete e.unread)
  }
  settings.onChange((value, changed) => {
    emit('settings', value)
    if (changed.includes('theme')) nativeTheme.themeSource = value.theme
    if (changed.includes('zoom')) windows.applyZoom()
    if (changed.includes('startWithWindows') && app.isPackaged) app.setLoginItemSettings({ openAtLogin: value.startWithWindows, args: ['--hidden'] })
  })
  app.on('second-instance', () => windows.showMain())
  app.on('window-all-closed', () => {})
  app.on('before-quit', (event) => {
    if (quitting) return
    event.preventDefault()
    void quit()
  })
  powerMonitor.on('resume', () => void accounts.refresh())
  powerMonitor.on('shutdown', () => void quit(true))

  tray = new AppTray({
    show: () => windows.showMain(),
    newChat: () => {
      windows.showMain()
      windows.main?.webContents.send('event:menu', { command: 'new' })
    },
    switchAccount: (number) => void accounts.switch(number).then((r) => notice(r.ok ? { tone: 'success', text: `Switched to ${accounts.active()?.label ?? 'the account'}`, detail: 'Open chats go on.' } : { tone: 'error', text: 'The account was not switched', detail: r.message ?? '' })),
    quit: () => void quit()
  })
  if (!process.argv.includes('--hidden')) windows.showMain()
  const damaged = [settings.problem, catalog.problem, environments.problem].filter(Boolean)
  if (damaged.length) windows.main?.webContents.once('did-finish-load', () => setTimeout(() => notice({ tone: 'warning', text: 'A file of MultiCode could not be read', detail: `The last copy was used, or the start values when there was none. ${damaged.join(' ')}` }), 1500))
  if (testMode) Object.assign(globalThis, { switchboardTest: { notifier, manager, windows, accounts, servers, providerName } })

  void accounts.start()
  void refresh()
  void codex.read()
  setInterval(() => codex.get().status === 'ok' && void codex.read(true), HOUR / 2)
}

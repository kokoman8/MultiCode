// App windows: the main one and extra ones for single chats.
import { join } from 'node:path'
import { app, BrowserWindow, Menu, nativeTheme, screen, shell, type Rectangle } from 'electron'
import type { EventName, Events } from '../../shared/ipc.ts'
import type { Settings } from '../../shared/types.ts'
import { JsonStore } from '../store.ts'
import { testMode } from '../paths.ts'
import { APP_ORIGIN } from './protocols.ts'

interface Place {
  bounds?: Rectangle
  maximized?: boolean
}

export const BAR_HEIGHT = 44
const BAR = { light: { color: '#ffffff', symbolColor: '#4b4a46' }, dark: { color: '#191919', symbolColor: '#c9c9c9' } }

export class Windows {
  private readonly all = new Set<BrowserWindow>()
  private readonly places: JsonStore<Record<string, Place>>
  private readonly settings: () => Settings
  /** Chats each window shows, as the interface reports them. */
  private readonly viewing = new Map<number, Set<string>>()
  main: BrowserWindow | undefined
  quitting = false
  /** Tests: whether I am looking at the window. */
  watched = true
  onSeen: (id: string) => void = () => {}

  constructor(folder: string, settings: () => Settings) {
    this.places = new JsonStore<Record<string, Place>>(join(folder, 'windows.json'), {})
    this.settings = settings
    nativeTheme.on('updated', () => this.paintBars())
  }

  private dark(): boolean {
    return nativeTheme.shouldUseDarkColors
  }

  /** The strip with the window buttons grows with the text size. */
  private barHeight(): number {
    return Math.round(BAR_HEIGHT * this.settings().zoom) - 1
  }

  private paintBars(): void {
    const bar = this.dark() ? BAR.dark : BAR.light
    for (const window of this.all) if (!window.isDestroyed()) window.setTitleBarOverlay({ ...bar, height: this.barHeight() })
  }

  bar(contents: Electron.WebContents, color: string, symbolColor: string): void {
    const window = BrowserWindow.fromWebContents(contents)
    if (window) window.setTitleBarOverlay({ color, symbolColor, height: this.barHeight() })
  }

  applyZoom(): void {
    for (const window of this.all) {
      if (window.isDestroyed()) continue
      window.webContents.setZoomFactor(this.settings().zoom)
      window.setTitleBarOverlay({ height: this.barHeight() })
    }
  }

  open(key: string, hash = '', size = { width: 1440, height: 900 }): BrowserWindow {
    const place = this.places.value[key]
    const window = new BrowserWindow({
      ...size,
      ...(place?.bounds && onScreen(place.bounds) ? place.bounds : {}),
      // Hosted Windows runners may have a smaller desktop than the test viewport.
      enableLargerThanScreen: hidden,
      minWidth: 560,
      minHeight: 420,
      show: false,
      title: 'MultiCode',
      backgroundColor: this.dark() ? '#191919' : '#ffffff',
      titleBarStyle: 'hidden',
      titleBarOverlay: { ...(this.dark() ? BAR.dark : BAR.light), height: this.barHeight() },
      icon: join(app.getAppPath(), 'build', 'icon.ico'),
      webPreferences: { preload: join(import.meta.dirname, '../preload/index.cjs'), sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, spellcheck: true, backgroundThrottling: false }
    })
    // A second window of a kind lies a little lower, so both can be seen.
    const same = [...this.all].filter((w) => !w.isDestroyed() && w.getPosition().join() === window.getPosition().join()).length
    if (same && key !== 'main') window.setPosition(window.getPosition()[0]! + 32 * same, window.getPosition()[1]! + 32 * same)
    if (place?.maximized) window.maximize()
    this.all.add(window)
    window.webContents.on('did-finish-load', () => window.webContents.setZoomFactor(this.settings().zoom))
    window.once('ready-to-show', () => {
      this.reveal(window)
      if (hidden) {
        const { width, height } = place?.bounds ?? size
        window.setSize(width, height)
      }
    })
    const remember = (): void => {
      if (window.isDestroyed() || window.isMinimized()) return
      this.places.update((p) => (p[key] = { bounds: window.getNormalBounds(), maximized: window.isMaximized() }))
    }
    window.on('resize', remember)
    window.on('move', remember)
    window.on('focus', () => {
      for (const id of this.viewing.get(window.id) ?? []) this.onSeen(id)
    })
    window.on('close', (event) => {
      if (window === this.main && !this.quitting && this.settings().closeToTray) {
        event.preventDefault()
        window.hide()
      }
    })
    window.on('closed', () => {
      this.all.delete(window)
      this.viewing.delete(window.id)
      if (window === this.main) {
        this.main = undefined
        if (!this.settings().closeToTray) app.quit()
      }
    })
    // Links and stray navigation never replace the app itself.
    window.webContents.on('will-navigate', (event) => event.preventDefault())
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    // The interface draws its own menus; this one is for text only.
    window.webContents.on('context-menu', (_event, params) => {
      const { editFlags: can, isEditable, misspelledWord, dictionarySuggestions, selectionText } = params
      if (!isEditable && !selectionText.trim()) return
      const contents = window.webContents
      const items: Electron.MenuItemConstructorOptions[] = [
        ...(isEditable && misspelledWord
          ? [
              ...dictionarySuggestions.slice(0, 5).map((word) => ({ label: word, click: () => contents.replaceMisspelling(word) })),
              { label: 'Add to dictionary', click: () => void contents.session.addWordToSpellCheckerDictionary(misspelledWord) },
              { type: 'separator' as const }
            ]
          : []),
        ...(isEditable ? [{ role: 'undo' as const, enabled: can.canUndo }, { type: 'separator' as const }, { role: 'cut' as const, enabled: can.canCut }] : []),
        { role: 'copy', enabled: can.canCopy },
        ...(isEditable ? [{ role: 'paste' as const, enabled: can.canPaste }, { role: 'selectAll' as const }] : [])
      ]
      Menu.buildFromTemplate(items).popup({ window })
    })
    const dev = process.env['ELECTRON_RENDERER_URL']
    void window.loadURL(`${dev ?? `${APP_ORIGIN}/index.html`}${hash ? `#${hash}` : ''}`)
    return window
  }

  /** Tests keep their windows out of sight, so they never take the focus from my work. */
  private reveal(window: BrowserWindow): void {
    if (!hidden) return window.show()
    window.setPosition(-32_000, -32_000)
    window.showInactive()
  }

  showMain(): BrowserWindow {
    if (!this.main) this.main = this.open('main')
    else {
      if (hidden) return this.main
      if (this.main.isMinimized()) this.main.restore()
      this.main.show()
      this.main.focus()
    }
    return this.main
  }

  openChat(id: string, pane?: string): void {
    const existing = [...this.all].find((w) => w !== this.main && w.webContents.getURL().endsWith(`#/window/${id}/${pane ?? ''}`))
    if (existing) return existing.focus()
    this.open(pane ? 'pane' : 'chat', `/window/${id}/${pane ?? ''}`, pane ? { width: 900, height: 760 } : { width: 1000, height: 820 })
  }

  view(contents: Electron.WebContents, ids: string[]): void {
    const window = BrowserWindow.fromWebContents(contents)
    if (!window) return
    this.viewing.set(window.id, new Set(ids))
    if (hidden ? this.watched : window.isFocused()) for (const id of ids) this.onSeen(id)
  }

  addView(contents: Electron.WebContents, id: string): void {
    const window = BrowserWindow.fromWebContents(contents)
    if (!window) return
    const ids = this.viewing.get(window.id) ?? new Set<string>()
    ids.add(id)
    this.viewing.set(window.id, ids)
  }

  seen(id: string): boolean {
    return [...this.all].some((w) => !w.isDestroyed() && w.isVisible() && (hidden ? this.watched : w.isFocused()) && this.viewing.get(w.id)?.has(id))
  }

  isOurs(contents: Electron.WebContents): boolean {
    return [...this.all].some((w) => !w.isDestroyed() && w.webContents === contents)
  }

  windowOf(contents: Electron.WebContents): BrowserWindow | undefined {
    return BrowserWindow.fromWebContents(contents) ?? undefined
  }

  private send<K extends EventName>(window: BrowserWindow, name: K, payload: Events[K]): void {
    if (!window.isDestroyed()) window.webContents.send(`event:${name}`, payload)
  }

  emit<K extends EventName>(name: K, payload: Events[K]): void {
    const chat = name === 'session' ? (payload as Events['session']).id : undefined
    for (const window of this.all) if (!chat || this.viewing.get(window.id)?.has(chat)) this.send(window, name, payload)
  }

  /** Tells one window only, the one I used last. */
  emitTo<K extends EventName>(name: K, payload: Events[K]): void {
    const window = BrowserWindow.getFocusedWindow() ?? this.main
    if (window && this.all.has(window)) this.send(window, name, payload)
  }

  close(): void {
    this.places.close()
  }
}

const hidden = testMode && process.env['SWITCHBOARD_OFFSCREEN'] === '1'

const onScreen = (bounds: Rectangle): boolean =>
  screen.getAllDisplays().some(({ workArea: a }) => bounds.x < a.x + a.width - 80 && bounds.x + bounds.width > a.x + 80 && bounds.y >= a.y - 10 && bounds.y < a.y + a.height - 60)

export const openLink = async (url: string): Promise<void> => {
  const { protocol } = new URL(url)
  if (protocol !== 'https:' && protocol !== 'http:' && protocol !== 'mailto:') throw new Error('Only web and mail links can be opened.')
  await shell.openExternal(url)
}

// The Browser pane: real browser tabs in a profile of their own. Pages get no
// preload script and no way to reach the app.
import { randomUUID } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { BrowserWindow, session as sessions, WebContentsView, type Session, type WebContents } from 'electron'
import type { Attachment, BrowserState, BrowserTab, Settings } from '../../shared/types.ts'
import type { EventName, Events } from '../../shared/ipc.ts'
import { inside, isSecret } from '../services/files.ts'
import { isLocalHost, type DevServers } from '../services/launch.ts'
import { fileResponse } from '../services/media.ts'
import { keyEvents, type KeyPress } from '../tools/keys.ts'
import { PAGE_SCRIPT } from './page-script.ts'
import { openLink } from './windows.ts'

export interface ConsoleLine {
  at: number
  level: 'debug' | 'info' | 'warning' | 'error'
  text: string
  source?: string
}

export interface NetLine {
  id: string
  at: number
  method: string
  url: string
  type: string
  status?: number
  error?: string
}

interface Tab {
  id: string
  view: WebContentsView
  /** Grows with every page that loads, so an approval for one page ends with it. */
  page: number
  error?: string
  favicon?: string
  console: ConsoleLine[]
  net: NetLine[]
  /** Request numbers of the debugger, by address, to read a response later. */
  bodies: Map<string, string>
  size?: { width: number; height: number }
  colors?: 'light' | 'dark'
}

interface Pane {
  tabs: Tab[]
  active?: string
  rect?: Electron.Rectangle
  window?: BrowserWindow
  busy?: string
  picking: boolean
  emitting?: NodeJS.Timeout
}

export interface BrowserHost {
  settings(): Settings
  emit<K extends EventName>(name: K, payload: Events[K]): void
  windowOf(contents: WebContents): BrowserWindow | undefined
  mainWindow(): BrowserWindow | undefined
  servers: DevServers
  /** Folders of all chats, for previews of project files. */
  folders(sessionId?: string): string[]
  keepImage(bytes: Buffer, mediaType: string, name: string): { path: string; src: string }
}

const WORLD = 994
const HIDDEN = { width: 1280, height: 800 }
/** Shortcuts of the app that also have to work while a page has the keyboard. */
const APP_KEYS = /^(ctrl\+(shift\+)?([nwbdfmieosk;,/\\`[\]]|tab)|ctrl\+alt\+w)$/

export class BrowserPanes {
  private readonly host: BrowserHost
  private readonly panes = new Map<string, Pane>()
  readonly profile: Session

  constructor(host: BrowserHost) {
    this.host = host
    this.profile = sessions.fromPartition('persist:browser')
    this.profile.setUserAgent(this.profile.getUserAgent().replace(/\s(switchboard|multicode|Electron)\/\S+/gi, ''))
    const harmless = new Set(['fullscreen', 'clipboard-sanitized-write', 'pointerLock'])
    this.profile.setPermissionRequestHandler((_contents, permission, answer) => answer(harmless.has(permission)))
    this.profile.setPermissionCheckHandler((_contents, permission) => harmless.has(permission))
    // Local HTTPS servers sign their certificates themselves.
    this.profile.setCertificateVerifyProc((request, answer) => answer(isLocalHost(request.hostname) ? 0 : -3))
    this.profile.protocol.handle('file', async (request) => {
      const path = fileURLToPath(request.url.replace(/[?#].*$/, ''))
      if (isSecret(path) || !this.host.folders().some((f) => f && inside(path, f))) return new Response('This file is not part of an open chat.', { status: 403 })
      return fileResponse(path, request.headers.get('range'))
    })
    const note = (details: { webContentsId?: number; id: number; method: string; url: string; resourceType: string; statusCode?: number; error?: string }): void => {
      const tab = this.tabOf(details.webContentsId)
      if (!tab) return
      tab.net.push({ id: String(details.id), at: Date.now(), method: details.method, url: details.url, type: details.resourceType, ...(details.statusCode ? { status: details.statusCode } : {}), ...(details.error && details.error !== 'net::OK' ? { error: details.error } : {}) })
      if (tab.net.length > 500) tab.net.splice(0, 100)
    }
    this.profile.webRequest.onCompleted((d) => note(d as Parameters<typeof note>[0]))
    this.profile.webRequest.onErrorOccurred((d) => note(d as Parameters<typeof note>[0]))
  }

  private pane(sessionId: string): Pane {
    let pane = this.panes.get(sessionId)
    if (!pane) this.panes.set(sessionId, (pane = { tabs: [], picking: false }))
    return pane
  }

  private tabOf(contentsId: number | undefined): Tab | undefined {
    for (const pane of this.panes.values()) for (const tab of pane.tabs) if (!tab.view.webContents.isDestroyed() && tab.view.webContents.id === contentsId) return tab
    return undefined
  }

  // ---------------------------------------------------------------- state

  state(sessionId: string): BrowserState {
    const pane = this.pane(sessionId)
    const { servers, autoVerify, error } = this.host.servers.list(sessionId)
    return {
      tabs: pane.tabs.map((t): BrowserTab => {
        const contents = t.view.webContents
        return {
          id: t.id, title: contents.getTitle() || contents.getURL() || 'New tab', url: contents.getURL(), loading: contents.isLoadingMainFrame(),
          canGoBack: contents.navigationHistory.canGoBack(), canGoForward: contents.navigationHistory.canGoForward(), ...(t.favicon ? { favicon: t.favicon } : {}), ...(t.error ? { error: t.error } : {})
        }
      }),
      servers, autoVerify, picking: pane.picking,
      ...(pane.active ? { active: pane.active } : {}), ...(error ? { configError: error } : {}), ...(pane.busy ? { busy: pane.busy } : {})
    }
  }

  changed(sessionId: string): void {
    const pane = this.pane(sessionId)
    pane.emitting ??= setTimeout(() => {
      delete pane.emitting
      if (this.panes.get(sessionId) === pane) this.host.emit('browser', { sessionId, state: this.state(sessionId) })
    }, 40)
  }

  /** Servers are shared by chats, so all panes hear about them. */
  serversChanged(): void {
    for (const id of this.panes.keys()) this.changed(id)
  }

  // ---------------------------------------------------------------- tabs

  private make(sessionId: string): Tab {
    const pane = this.pane(sessionId)
    const view = new WebContentsView({ webPreferences: { partition: 'persist:browser', sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, focusOnNavigation: false, backgroundThrottling: false, plugins: true } })
    const tab: Tab = { id: randomUUID().slice(0, 8), view, page: 0, console: [], net: [], bodies: new Map() }
    const contents = view.webContents
    const changed = (): void => this.changed(sessionId)
    view.setBackgroundColor('#ffffff')
    contents.on('did-start-navigation', (details) => {
      if (!details.isMainFrame || details.isSameDocument) return
      tab.page++
      delete tab.error
      delete tab.favicon
      tab.console = []
      tab.net = []
      tab.bodies.clear()
      changed()
    })
    for (const event of ['did-start-loading', 'did-stop-loading', 'did-navigate', 'did-navigate-in-page', 'page-title-updated'] as const) contents.on(event as 'did-stop-loading', changed)
    contents.on('page-favicon-updated', (_event, icons) => {
      const icon = icons.find((i) => i.startsWith('data:')) ?? icons[0]
      if (icon) void this.icon(tab, icon).then(changed)
    })
    contents.on('did-fail-load', (_event, code, why, url, main) => {
      if (!main || code === -3) return
      tab.error = `${url} did not open: ${why || code}`
      changed()
    })
    contents.on('render-process-gone', (_event, details) => {
      tab.error = `The page crashed (${details.reason}). Reload it to go on.`
      changed()
    })
    contents.on('console-message', (event) => {
      const level = event.level === 'warning' || event.level === 'error' || event.level === 'debug' ? event.level : 'info'
      tab.console.push({ at: Date.now(), level, text: event.message.slice(0, 5000), ...(event.sourceId ? { source: `${event.sourceId}:${event.lineNumber}` } : {}) })
      if (tab.console.length > 500) tab.console.splice(0, 100)
    })
    contents.on('will-navigate', (event) => {
      if (!/^(https?|file|about|data|blob):/i.test(event.url)) event.preventDefault()
    })
    contents.setWindowOpenHandler(({ url, disposition }) => {
      if (disposition === 'new-window') {
        // Sign-in windows need to talk to the page that opened them.
        return { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { partition: 'persist:browser', sandbox: true, contextIsolation: true, nodeIntegration: false } } }
      }
      if (/^https?:/i.test(url)) void this.open(sessionId, url, true)
      return { action: 'deny' }
    })
    contents.on('before-input-event', (event, input) => {
      if (input.type !== 'keyDown') return
      const combo = [input.control && 'ctrl', input.shift && 'shift', input.alt && 'alt', input.key.toLowerCase()].filter(Boolean).join('+')
      if (!APP_KEYS.test(combo)) return
      event.preventDefault()
      const window = pane.window ?? this.host.mainWindow()
      window?.webContents.focus()
      this.host.emit('menu', { command: `key:${combo}` })
    })
    pane.tabs.push(tab)
    return tab
  }

  private async icon(tab: Tab, address: string): Promise<void> {
    if (address.startsWith('data:')) return void (tab.favicon = address.length < 100_000 ? address : undefined)
    const reply = await this.profile.fetch(address).catch(() => undefined)
    const type = reply?.headers.get('content-type') ?? ''
    const bytes = reply?.ok && type.startsWith('image/') ? Buffer.from(await reply.arrayBuffer()) : undefined
    if (bytes && bytes.length < 200_000) tab.favicon = `data:${type.split(';')[0]};base64,${bytes.toString('base64')}`
  }

  /** Accepts "localhost:3000", "example.com/x" and paths of project files. */
  address(text: string): string {
    const typed = text.trim()
    if (/^[a-z]:[\\/]/i.test(typed)) return pathToFileURL(typed).href
    if (/^(https?|file|about|data):/i.test(typed)) return new URL(typed).href
    if (/^[a-z][a-z0-9+.-]*:(?!\d)/i.test(typed)) throw new Error('Only web pages and project files can be opened here.')
    const host = typed.split(/[/:?#]/)[0]!
    if (isLocalHost(host)) return new URL(`http://${typed}`).href
    if (/^[^\s]+\.[a-z]{2,}([/:?#]|$)/i.test(typed) || /^\d+\.\d+\.\d+\.\d+/.test(typed)) return new URL(`https://${typed}`).href
    return `https://duckduckgo.com/?q=${encodeURIComponent(typed)}`
  }

  async open(sessionId: string, url: string | undefined, newTab = false): Promise<Tab> {
    const pane = this.pane(sessionId)
    const address = url ? this.address(url) : 'about:blank'
    if (address.startsWith('file:')) {
      const path = fileURLToPath(address.replace(/[?#].*$/, ''))
      if (!this.host.folders().some((f) => f && inside(path, f))) throw new Error('Only files in the folders of a chat can be previewed.')
    }
    let tab = newTab ? undefined : pane.tabs.find((t) => t.id === pane.active)
    tab ??= this.make(sessionId)
    pane.active = tab.id
    this.layout(sessionId)
    this.changed(sessionId)
    // A page that never finishes loading may not block the caller for long.
    if (url || newTab) await Promise.race([tab.view.webContents.loadURL(address).catch(() => {}), new Promise((r) => setTimeout(r, 20_000))])
    return tab
  }

  act(sessionId: string, tabId: string, action: 'select' | 'close' | 'back' | 'forward' | 'reload' | 'stop'): void {
    const pane = this.pane(sessionId)
    const tab = pane.tabs.find((t) => t.id === tabId)
    if (!tab) return
    const contents = tab.view.webContents
    if (action === 'select') pane.active = tabId
    else if (action === 'back') contents.navigationHistory.goBack()
    else if (action === 'forward') contents.navigationHistory.goForward()
    else if (action === 'reload') contents.reload()
    else if (action === 'stop') contents.stop()
    else {
      const at = pane.tabs.indexOf(tab)
      pane.tabs.splice(at, 1)
      this.remove(tab)
      if (pane.active === tabId) {
        const next = pane.tabs[at] ?? pane.tabs[at - 1]
        if (next) pane.active = next.id
        else delete pane.active
      }
    }
    this.layout(sessionId)
    this.changed(sessionId)
  }

  private remove(tab: Tab): void {
    for (const window of BrowserWindow.getAllWindows()) if (window.contentView.children.includes(tab.view)) window.contentView.removeChildView(tab.view)
    if (!tab.view.webContents.isDestroyed()) tab.view.webContents.close()
  }

  tab(sessionId: string, tabId?: string): Tab | undefined {
    const pane = this.pane(sessionId)
    return pane.tabs.find((t) => t.id === (tabId ?? pane.active))
  }

  list(sessionId: string): { id: string; title: string; url: string; active: boolean }[] {
    const pane = this.pane(sessionId)
    return pane.tabs.map((t) => ({ id: t.id, title: t.view.webContents.getTitle(), url: t.view.webContents.getURL(), active: t.id === pane.active }))
  }

  // ---------------------------------------------------------------- place on the screen

  bounds(sessionId: string, rect: Electron.Rectangle | null, scale: number, from: WebContents): void {
    const pane = this.pane(sessionId)
    const window = this.host.windowOf(from)
    if (rect && window) {
      pane.window = window
      pane.rect = { x: Math.round(rect.x * scale), y: Math.round(rect.y * scale), width: Math.max(1, Math.round(rect.width * scale)), height: Math.max(1, Math.round(rect.height * scale)) }
    } else if (!window || pane.window === window) delete pane.rect
    this.layout(sessionId)
  }

  /** Shows the active tab in the pane and puts the others out of sight. */
  private layout(sessionId: string): void {
    const pane = this.pane(sessionId)
    for (const tab of pane.tabs) {
      if (tab.view.webContents.isDestroyed()) continue
      const shown = tab.id === pane.active && pane.rect && pane.window && !pane.window.isDestroyed()
      if (shown) {
        if (!pane.window!.contentView.children.includes(tab.view)) pane.window!.contentView.addChildView(tab.view)
        tab.view.setBounds(pane.rect!)
        tab.view.setVisible(true)
        if (tab.size) void this.resize(tab, pane.rect!)
      } else if (tab.view.getVisible() && tab.id !== pane.active) tab.view.setVisible(false)
      else if (!shown) this.park(pane, tab)
    }
  }

  /** Claude can work with a page nobody looks at: it stays drawn, but outside the window. */
  private park(pane: Pane, tab: Tab): void {
    const window = pane.window && !pane.window.isDestroyed() ? pane.window : this.host.mainWindow()
    if (!window) return
    if (!window.contentView.children.includes(tab.view)) window.contentView.addChildView(tab.view)
    const size = tab.size ?? HIDDEN
    tab.view.setBounds({ x: -size.width - 200, y: 0, ...size })
    tab.view.setVisible(true)
    if (tab.size) void this.resize(tab, size)
  }

  /** Lays the page out in its own size and shrinks the picture until it fits. */
  private async resize(tab: Tab, room: { width: number; height: number }): Promise<void> {
    const { size } = tab
    if (!size) return
    const scale = Math.min(1, room.width / size.width, room.height / size.height)
    await this.cdp(tab, 'Emulation.setDeviceMetricsOverride', { ...size, deviceScaleFactor: 0, mobile: size.width < 768, scale }).catch(() => {})
  }

  async emulate(sessionId: string, tab: Tab, change: { size?: { width: number; height: number } | null; colors?: 'light' | 'dark' | 'system' }): Promise<void> {
    if (change.size === null) {
      delete tab.size
      await this.cdp(tab, 'Emulation.clearDeviceMetricsOverride')
    } else if (change.size) tab.size = change.size
    if (change.colors) {
      if (change.colors === 'system') delete tab.colors
      else tab.colors = change.colors
      await this.cdp(tab, 'Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: tab.colors ?? '' }] })
    }
    if (tab.size) await this.resize(tab, tab.view.getBounds())
    this.layout(sessionId)
    this.changed(sessionId)
  }

  /** A still picture to show in place of the page while a menu lies over it. */
  async still(sessionId: string): Promise<string | null> {
    const tab = this.tab(sessionId)
    if (!tab || tab.view.webContents.isDestroyed()) return null
    const image = await tab.view.webContents.capturePage().catch(() => undefined)
    return image && !image.isEmpty() ? `data:image/jpeg;base64,${image.toJPEG(80).toString('base64')}` : null
  }

  // ---------------------------------------------------------------- acting in a page

  busy(sessionId: string, what: string | undefined): void {
    const pane = this.pane(sessionId)
    if (what) pane.busy = what
    else delete pane.busy
    this.changed(sessionId)
  }

  async cdp<T = Record<string, any>>(tab: Tab, method: string, params: object = {}): Promise<T> {
    const contents = tab.view.webContents
    if (!contents.debugger.isAttached()) {
      contents.debugger.attach('1.3')
      contents.debugger.on('message', (_event, name: string, data: Record<string, any>) => {
        if (name === 'Network.responseReceived') tab.bodies.set(String(data['response']?.['url']), String(data['requestId']))
      })
      await contents.debugger.sendCommand('Network.enable', { maxTotalBufferSize: 30_000_000 })
    }
    return (await contents.debugger.sendCommand(method, params)) as T
  }

  /** Runs a function of the page helper. */
  async page<T>(tab: Tab, name: string, ...args: unknown[]): Promise<T> {
    const contents = tab.view.webContents
    const code = `(() => { try { return Promise.resolve(globalThis.__switchboard.${name}(...${JSON.stringify(args)})).then((value) => ({ value }), (error) => ({ error: error.message })) } catch (error) { return { error: error.message } } })()`
    // One script, because Electron answers with the result of the first one.
    const load = async (): Promise<{ value?: T; error?: string }> => (await contents.executeJavaScriptInIsolatedWorld(WORLD, [{ code: `${PAGE_SCRIPT};\n${code}` }])) as { value?: T; error?: string }
    const answer = await Promise.race([load(), new Promise<never>((_, reject) => name !== 'pick' && setTimeout(() => reject(new Error('The page did not answer. It may be busy or show a dialog.')), 15_000))])
    if (answer.error) throw new Error(answer.error)
    return answer.value as T
  }

  async mouse(tab: Tab, at: { x: number; y: number }, kind: 'click' | 'double' | 'right' | 'hover', modifiers: number): Promise<void> {
    const send = (type: string, more: object = {}): Promise<unknown> => this.cdp(tab, 'Input.dispatchMouseEvent', { type, x: at.x, y: at.y, modifiers, ...more })
    await this.cdp(tab, 'Emulation.setFocusEmulationEnabled', { enabled: true })
    await send('mouseMoved')
    if (kind === 'hover') return
    const button = kind === 'right' ? 'right' : 'left'
    const buttons = kind === 'right' ? 2 : 1
    for (let clickCount = 1; clickCount <= (kind === 'double' ? 2 : 1); clickCount++) {
      await send('mousePressed', { button, buttons, clickCount })
      await send('mouseReleased', { button, buttons: 0, clickCount })
    }
  }

  private async press(tab: Tab, key: KeyPress): Promise<void> {
    const event = { key: key.key, code: key.code, windowsVirtualKeyCode: key.keyCode, nativeVirtualKeyCode: key.keyCode, modifiers: key.modifiers }
    await this.cdp(tab, 'Input.dispatchKeyEvent', { type: key.text ? 'keyDown' : 'rawKeyDown', ...event, ...(key.text ? { text: key.text, unmodifiedText: key.text } : {}) })
    await this.cdp(tab, 'Input.dispatchKeyEvent', { type: 'keyUp', ...event })
  }

  async key(tab: Tab, combo: string): Promise<void> {
    await this.cdp(tab, 'Emulation.setFocusEmulationEnabled', { enabled: true })
    await this.press(tab, keyEvents(combo))
  }

  /** Short texts are typed key by key, because some pages listen for that. */
  async type(tab: Tab, text: string): Promise<void> {
    await this.cdp(tab, 'Emulation.setFocusEmulationEnabled', { enabled: true })
    if (text.length > 300) return void (await this.cdp(tab, 'Input.insertText', { text }))
    for (const char of text.replace(/\r\n/g, '\n')) {
      if (char === '\n') await this.press(tab, keyEvents('Enter'))
      else if (char === '\t') await this.press(tab, keyEvents('Tab'))
      else if (char.length === 1 && char !== '+' && char.charCodeAt(0) < 127) await this.press(tab, { ...keyEvents(char), key: char, text: char })
      else await this.cdp(tab, 'Input.insertText', { text: char })
    }
  }

  async scroll(tab: Tab, direction: 'up' | 'down' | 'left' | 'right', pixels: number, at?: { x: number; y: number }): Promise<void> {
    const view = await this.page<{ width: number; height: number }>(tab, 'view')
    const by = direction === 'up' || direction === 'left' ? -pixels : pixels
    const across = direction === 'left' || direction === 'right'
    await this.cdp(tab, 'Input.dispatchMouseEvent', { type: 'mouseWheel', x: at?.x ?? view.width / 2, y: at?.y ?? view.height / 2, deltaX: across ? by : 0, deltaY: across ? 0 : by })
  }

  /** A picture in the page's own pixels, so its coordinates can be clicked. */
  async shot(tab: Tab, what: { ref?: string; full?: boolean } = {}): Promise<{ data: string; width: number; height: number }> {
    const metrics = await this.cdp(tab, 'Page.getLayoutMetrics')
    const view = metrics['cssLayoutViewport'] as { pageX: number; pageY: number; clientWidth: number; clientHeight: number }
    const whole = metrics['cssContentSize'] as { width: number; height: number }
    let clip = { x: view.pageX, y: view.pageY, width: view.clientWidth, height: view.clientHeight }
    if (what.full) clip = { x: 0, y: 0, width: whole.width, height: Math.min(whole.height, 12_000) }
    else if (what.ref) {
      const box = await this.page<{ x: number; y: number; width: number; height: number }>(tab, 'box', what.ref)
      const now = (await this.cdp(tab, 'Page.getLayoutMetrics'))['cssLayoutViewport'] as typeof view
      clip = { x: Math.max(0, box.x + now.pageX - 8), y: Math.max(0, box.y + now.pageY - 8), width: box.width + 16, height: box.height + 16 }
    }
    const ratio = await this.cdp(tab, 'Runtime.evaluate', { expression: 'devicePixelRatio', returnByValue: true })
    // Very wide or long pictures are made smaller; more detail would not reach the model anyway.
    const shrink = Math.min(1, 1568 / clip.width, what.full ? 6000 / clip.height : 1)
    const scale = shrink / (Number(ratio['result']?.value) || 1)
    const taken = this.cdp(tab, 'Page.captureScreenshot', { format: 'jpeg', quality: 85, clip: { ...clip, scale }, captureBeyondViewport: what.full === true })
    const { data } = await Promise.race([taken, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('The page could not be drawn. Open the MultiCode window and try again.')), 12_000))])
    return { data: String(data), width: Math.round(clip.width * shrink), height: Math.round(clip.height * shrink) }
  }

  async pick(sessionId: string, on: boolean): Promise<void> {
    const pane = this.pane(sessionId)
    const tab = this.tab(sessionId)
    if (!tab) return
    if (!on) return void this.page(tab, 'cancel').catch(() => {})
    pane.picking = true
    this.changed(sessionId)
    try {
      tab.view.webContents.focus()
      const picked = await this.page<{ name: string; label: string; selector: string; html: string; url: string; styles: Record<string, string>; box: Electron.Rectangle } | null>(tab, 'pick')
      if (!picked) return
      await new Promise((r) => setTimeout(r, 80))
      const { box } = picked
      const pad = 8
      const shot = await tab.view.webContents.capturePage({ x: Math.max(0, Math.round(box.x - pad)), y: Math.max(0, Math.round(box.y - pad)), width: Math.max(8, Math.round(box.width + 2 * pad)), height: Math.max(8, Math.round(box.height + 2 * pad)) }).catch(() => undefined)
      const kept = shot && !shot.isEmpty() ? this.host.keepImage(shot.toPNG(), 'image/png', 'element.png') : undefined
      const attachment: Attachment = {
        kind: 'element', name: picked.label ? `${picked.name} “${picked.label}”` : picked.name, ...(kept ? { path: kept.path, src: kept.src, mediaType: 'image/png' } : {}),
        note: [`I picked this element in the Browser pane (${picked.url}):`, `Selector: ${picked.selector}`, `HTML: ${picked.html}`, `Styles: ${Object.entries(picked.styles).map(([k, v]) => `${k}: ${v}`).join('; ')}`].join('\n')
      }
      this.host.emit('picked', { sessionId, attachment })
    } catch {
      // The page went away while I was choosing.
    } finally {
      pane.picking = false
      this.changed(sessionId)
    }
  }

  // ---------------------------------------------------------------- end

  close(sessionId: string): void {
    const pane = this.panes.get(sessionId)
    if (!pane) return
    this.panes.delete(sessionId)
    for (const tab of pane.tabs) this.remove(tab)
  }

  async clear(): Promise<void> {
    await this.profile.clearStorageData()
    await this.profile.clearCache()
    await this.profile.clearAuthCache()
  }

  /** Called when the app quits. */
  async end(): Promise<void> {
    for (const id of [...this.panes.keys()]) this.close(id)
    if (!this.host.settings().keepCookies) await this.clear()
    else this.profile.flushStorageData()
  }

  external(url: string): Promise<void> {
    return openLink(url)
  }

  readImage(path: string): Promise<Buffer> {
    return readFile(path)
  }
}

export type BrowserTabHandle = Tab

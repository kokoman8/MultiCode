// Everything a test of the running app needs: an own home folder with made-up
// projects and chats, stand-ins for the CLIs, and the app itself, off screen.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { _electron as electron, type ElectronApplication, type Locator, type Page } from 'playwright-core'
import { expect } from 'vitest'

const root = resolve(import.meta.dirname, '../..')
const fakes = join(root, 'tests', 'fakes')
export const shots = process.env['SHOTS'] ? resolve(process.env['SHOTS']) : join(root, 'test-output', 'shots')

export interface Line {
  role: 'user' | 'assistant'
  text?: string
  /** A finished tool call. */
  tool?: { name: string; input: Record<string, unknown>; result: unknown; structured?: unknown; error?: boolean }
}

const FAKE_CLIPBOARD = `(() => {
  let kept = ''
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (text) => void (kept = text), readText: async () => kept } })
})()`

export class World {
  readonly dir = mkdtempSync(join(tmpdir(), 'switchboard-e2e-'))
  readonly home = join(this.dir, 'home')
  readonly claude = join(this.home, '.claude')
  readonly data = join(this.dir, 'data')
  readonly local = join(this.dir, 'local')
  readonly projects = join(this.dir, 'projects')
  app!: ElectronApplication
  page!: Page
  readonly problems: string[] = []

  constructor() {
    for (const dir of [this.claude, this.data, this.local, this.projects]) mkdirSync(dir, { recursive: true })
    // Notices of a first start would cover other things.
    this.settings({ closeToTray: false })
  }

  settings(change: Record<string, unknown>): void {
    const file = join(this.data, 'settings.json')
    const now = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>) : {}
    writeFileSync(file, JSON.stringify({ ...now, ...change }))
  }

  /** Makes a project folder; with `git` it gets a first commit. */
  project(name: string, files: Record<string, string> = { 'README.md': `# ${name}\n\nA made-up project.\n` }, git = false): string {
    const dir = join(this.projects, name)
    for (const [path, text] of Object.entries(files)) this.write(join(dir, path), text)
    if (git) {
      const run = (...args: string[]): void => void execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...args], { cwd: dir, windowsHide: true, stdio: 'pipe' })
      run('init', '-q', '-b', 'main')
      run('add', '-A')
      run('commit', '-q', '-m', 'First version')
    }
    return dir
  }

  write(path: string, text: string): void {
    mkdirSync(dirname(path), { recursive: true })
    writeFileSync(path, text)
  }

  transcript(cwd: string, id: string): string {
    return join(this.claude, 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'), `${id}.jsonl`)
  }

  /** Writes a chat the way the CLI stores it. */
  chat(cwd: string, title: string, lines: Line[], options: { id?: string; at?: number } = {}): string {
    const id = options.id ?? randomUUID()
    let at = options.at ?? Date.now() - 3_600_000
    let parent: string | null = null
    const out: unknown[] = []
    const add = (type: 'user' | 'assistant', message: unknown, extra: object = {}): void => {
      const uuid = randomUUID()
      out.push({ parentUuid: parent, isSidechain: false, userType: 'external', cwd, sessionId: id, version: '9.9.9', gitBranch: 'main', type, message, uuid, timestamp: new Date((at += 4000)).toISOString(), ...extra })
      parent = uuid
    }
    for (const line of lines) {
      if (line.tool) {
        const tool = `toolu_${randomUUID().replaceAll('-', '').slice(0, 20)}`
        add('assistant', { id: `msg_${randomUUID().slice(0, 12)}`, type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [{ type: 'tool_use', id: tool, name: line.tool.name, input: line.tool.input }] })
        add('user', { role: 'user', content: [{ type: 'tool_result', tool_use_id: tool, content: line.tool.result, ...(line.tool.error ? { is_error: true } : {}) }] }, line.tool.structured === undefined ? {} : { toolUseResult: line.tool.structured })
      } else if (line.role === 'user') add('user', { role: 'user', content: line.text })
      else add('assistant', { id: `msg_${randomUUID().slice(0, 12)}`, type: 'message', role: 'assistant', model: 'claude-sonnet-5-6', content: [{ type: 'text', text: line.text }], usage: { input_tokens: 900, output_tokens: 60, cache_read_input_tokens: 15_000, cache_creation_input_tokens: 0 } })
    }
    out.push({ type: 'custom-title', customTitle: title, sessionId: id })
    const file = this.transcript(cwd, id)
    this.write(file, `${out.map((l) => JSON.stringify(l)).join('\n')}\n`)
    utimesSync(file, at / 1000, at / 1000)
    return id
  }

  /** What the app itself remembers about chats: groups, pins and so on. */
  notes(values: { groups?: { id: string; name: string; collapsed?: boolean }[]; entries?: Record<string, Record<string, unknown>> }): void {
    const entries = Object.fromEntries(Object.entries(values.entries ?? {}).map(([id, entry]) => [id, { id, provider: 'claude', claudeId: id, ...entry }]))
    this.write(join(this.data, 'chats.json'), JSON.stringify({ version: 1, entries, groups: values.groups ?? [], folderModes: {}, folders: [] }))
  }

  async start(options: { size?: { width: number; height: number }; env?: Record<string, string>; args?: string[] } = {}): Promise<Page> {
    const { width, height } = options.size ?? { width: 1440, height: 900 }
    this.write(join(this.data, 'windows.json'), JSON.stringify({ main: { bounds: { x: 0, y: 0, width, height } } }))
    const env = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && !/^(CLAUDE|ANTHROPIC|ELECTRON_RUN|SWITCHBOARD_|VITEST|NODE_OPTIONS)/i.test(k))) as Record<string, string>
    this.app = await electron.launch({
      // PACKED names the finished program, to test what the installer puts on the PC.
      executablePath: process.env['PACKED'] ?? (createRequire(import.meta.url)('electron') as unknown as string),
      args: [...(process.env['PACKED'] ? [] : [process.env['APP'] ?? root]), '--test-mode', '--disable-features=CalculateNativeWinOcclusion', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--force-device-scale-factor=1', ...(options.args ?? [])],
      cwd: this.dir,
      env: {
        ...env,
        SWITCHBOARD_HOME: this.home, SWITCHBOARD_CLAUDE_HOME: this.claude, SWITCHBOARD_DATA: this.data, SWITCHBOARD_LOCALAPPDATA: this.local, SWITCHBOARD_OFFSCREEN: '1',
        SWITCHBOARD_CLAUDE: join(fakes, 'fake-claude.mjs'), SWITCHBOARD_CSWAP: join(fakes, 'fake-cswap.mjs'), SWITCHBOARD_CODEX: join(fakes, 'fake-codex.mjs'), SWITCHBOARD_GH: join(fakes, 'fake-gh.mjs'),
        FAKE_DELAY: '1', FAKE_STEP: '40', GIT_CONFIG_COUNT: '2', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'Test', GIT_CONFIG_KEY_1: 'user.email', GIT_CONFIG_VALUE_1: 'test@example.com',
        ...options.env
      }
    })
    this.app.process().stderr?.on('data', (d: Buffer) => {
      const text = String(d)
      if (/Uncaught|UnhandledPromise|TypeError|ReferenceError/.test(text)) this.problems.push(text.trim())
    })
    // Nothing a test does may reach the real desktop: no notifications, Recycle Bin, browser or Explorer.
    await this.app.evaluate(({ dialog, shell, Notification }, own) => {
      const asked: { what: string; target: string }[] = []
      Object.assign(globalThis, { desktop: asked })
      const note = (what: string) => async (target: string) => void asked.push({ what, target })
      shell.trashItem = async (path) => {
        asked.push({ what: 'trash', target: path })
        const { rm, realpath } = process.getBuiltinModule('node:fs/promises')
        const { isAbsolute, relative } = process.getBuiltinModule('node:path')
        // This deletes for good, so it only ever touches the folder made for this test.
        const way = relative(await realpath(own), await realpath(path))
        if (!way || way.startsWith('..') || isAbsolute(way)) throw new Error(`A test tried to delete ${path}, which is not its own.`)
        await rm(path, { recursive: true, force: true })
      }
      shell.openExternal = note('web')
      shell.openPath = async (path) => (asked.push({ what: 'open', target: path }), '')
      shell.showItemInFolder = (path) => void asked.push({ what: 'folder', target: path })
      Notification.prototype.show = () => {}
      // The finished program asks whether a folder is trusted. The folders here are made up, so yes.
      dialog.showMessageBox = (async (options: { title?: string; detail?: string }) => {
        asked.push({ what: options.title ?? 'question', target: options.detail ?? '' })
        return { response: options.title === 'Folder trust' ? 1 : 0, checkboxChecked: false }
      }) as never
    }, this.dir)
    // Copying in a test must not replace what I have in my clipboard. The next line waits for the first page.
    await this.app.context().addInitScript(FAKE_CLIPBOARD)
    this.page = await this.app.firstWindow()
    await this.page.evaluate(FAKE_CLIPBOARD)
    this.watch(this.page)
    await this.page.waitForSelector('.app', { timeout: 20_000 })
    return this.page
  }

  watch(page: Page): void {
    page.setDefaultTimeout(4000)
    page.on('pageerror', (e) => this.problems.push(`page: ${e.stack ?? e.message}`))
    page.on('console', (m) => m.type() === 'error' && this.problems.push(`console: ${m.text()}`))
  }

  /** Closes the app and checks that nothing went wrong unseen. */
  async stop(options: { keep?: boolean } = {}): Promise<void> {
    await this.app?.close().catch(() => {})
    if (!options.keep) this.remove()
    expect(this.problems.join('\n')).toBe('')
  }

  remove(): void {
    try {
      rmSync(this.dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 })
    } catch {
      // Windows still holds a file; the temp folder is cleaned up some day.
    }
  }

  /** Keeps a picture of the window when a test fails. */
  async failed(context: { task: { name: string; result?: { state?: string } | undefined } }): Promise<void> {
    if (context.task.result?.state !== 'fail') return
    await this.shot(`failed-${context.task.name.slice(0, 48).replace(/\W+/g, '-')}`).catch(() => {})
    // Leaves nothing open that would block the next test.
    for (let n = 0; n < 4 && (await this.page.locator('.menu, .popover, .dialog-layer').count().catch(() => 0)); n++) await this.page.keyboard.press('Escape').catch(() => {})
  }

  async shot(name: string, target: Page | Locator = this.page): Promise<string> {
    mkdirSync(shots, { recursive: true })
    const path = join(shots, `${name}.png`)
    await target.screenshot({ path, animations: 'disabled' })
    return path
  }

  // ---------------------------------------------------------------- things I do in the app

  chatView(id?: string): Locator {
    return this.page.locator(id ? `[data-chat="${id}"]` : '.chat').first()
  }

  /** Picks an entry of the menu that is open; the newest panel comes first. */
  async pick(label: string, nth = -1): Promise<void> {
    const items = this.page.locator('.menu .menu-item').filter({ has: this.page.locator('.menu-label', { hasText: new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`) }) })
    await (nth < 0 ? items.last() : items.nth(nth)).click()
  }

  row(title: string | RegExp): Locator {
    return this.page.locator('.session').filter({ hasText: title }).first()
  }

  async open(title: string | RegExp): Promise<void> {
    await this.row(title).click()
    await this.page.waitForSelector('.chat .composer')
  }

  /** Starts a chat in a folder from the new-session screen. */
  async newChat(folder: string, text: string): Promise<void> {
    await this.page.keyboard.press('Control+n')
    await this.page.waitForSelector('.greeting')
    await this.app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as never
    }, folder)
    const picker = this.page.locator('[data-picker="folder"]').first()
    if (!(await picker.innerText()).includes(folder.split(/[\\/]/).at(-1)!)) {
      await picker.click()
      await this.page.locator('.menu').getByText('Choose folder').click()
      await this.page.locator('[data-picker="folder"]', { hasText: folder.split(/[\\/]/).at(-1)! }).waitFor()
    }
    await this.send(text)
    await this.page.waitForSelector('.chat .answer')
    await this.idle()
  }

  box(page: Page = this.page): Locator {
    return page.locator('.composer textarea').first()
  }

  async send(text: string, page: Page = this.page): Promise<void> {
    await this.box(page).fill(text)
    await this.box(page).press('Enter')
  }

  /** Waits until the open chat has nothing to do. */
  async idle(page: Page = this.page): Promise<void> {
    await page.waitForSelector('.chat .working', { state: 'detached' })
    await page.waitForFunction(() => !document.querySelector('.chat .icon-button.stop'))
  }

  /** Sends and waits for the end of the answer. */
  async ask(text: string): Promise<void> {
    const before = await this.page.locator('.chat .user').count()
    await this.send(text)
    await this.page.waitForFunction((n) => document.querySelectorAll('.chat .user').length > n, before)
    // A short turn can be over before it is seen working, and may end in a card instead of text.
    await this.page.waitForFunction(() => {
      const last = [...document.querySelectorAll('.chat .block')].at(-1)
      return document.querySelector('.chat .working') || (last && !last.querySelector('.user'))
    })
    await this.idle()
  }

  /** Runs in the main process with the parts the app offers to tests. */
  main<T, A>(run: (test: any, arg: A) => T | Promise<T>, arg?: A): Promise<T> {
    return this.app.evaluate(({}, [code, value]) => {
      const test = (globalThis as any).switchboardTest
      return (0, eval)(`(${code})`)(test, value)
    }, [run.toString(), arg] as const) as Promise<T>
  }

  json<T = any>(path: string): T {
    return JSON.parse(readFileSync(path, 'utf8')) as T
  }
}

export { root }

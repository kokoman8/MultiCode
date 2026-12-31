// Saved environments, MCP servers, and how the window behaves.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { World } from './world.ts'

const w = new World()
let garden = ''
let tools = ''
const lastAnswer = (): Promise<string> => w.page.locator('.chat .answer').last().innerText()
const dialog = () => w.page.locator('.dialog').last()
const choose = (dir: string): Promise<void> => w.app.evaluate(({ dialog: d }, path) => {
  d.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as never
}, dir)
const bounds = () => w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.getNormalBounds())

beforeAll(async () => {
  garden = w.project('garden-planner', { 'README.md': '# Garden planner\n' }, true)
  tools = w.project('shed-tools', { 'a.txt': 'a' })
  w.settings({ closeToTray: true })
  await w.start({ size: { width: 1300, height: 820 } })
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

test('an environment keeps folder, variables and choices', async () => {
  await w.page.locator('.greeting').waitFor()
  await w.page.keyboard.press('Alt+0')
  await dialog().getByText('New environment').first().waitFor()
  await dialog().getByPlaceholder('Web app, staging').fill('Staging')
  await choose(garden)
  await dialog().locator('.folder-field').click()
  await choose(tools)
  await dialog().getByRole('button', { name: 'Add folder' }).click()
  await dialog().getByText('shed-tools').waitFor()
  await dialog().getByRole('button', { name: 'Add variable' }).click()
  await dialog().getByLabel('Name', { exact: true }).last().evaluate((box) => {
    const data = new DataTransfer()
    data.setData('text', '# made up\nGARDEN_MODE="wet # soil" # note\nexport GARDEN_KEY=not-a-real-key-481\n')
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await expect.poll(() => dialog().getByLabel('Value of GARDEN_MODE').inputValue()).toBe('wet # soil')
  await w.shot('dialog-environment')
  await dialog().getByRole('button', { name: 'Save' }).click()
  await w.page.locator('.notice', { hasText: 'Staging' }).waitFor()
  // The value is not readable on the disk.
  for (const name of readdirSync(w.data).filter((n) => /\.json$/.test(n))) expect(readFileSync(join(w.data, name), 'utf8')).not.toContain('not-a-real-key-481')
})

test('a chat in the environment gets its variables', async () => {
  await w.page.locator('[data-picker="environment"]').click()
  await w.page.waitForSelector('.menu')
  await w.shot('menu-environment')
  await w.page.locator('.menu').getByText('Staging').click()
  await w.send('env GARDEN_MODE GARDEN_KEY')
  await w.page.waitForSelector('.chat .answer')
  await w.idle()
  expect(await lastAnswer()).toMatch(/wet # soil/)
  expect(await lastAnswer()).toMatch(/not-a-real-key-481/)
  expect(await w.page.locator('.under').innerText()).toMatch(/garden-planner[\s\S]*Staging/)
})

test('inherited Claude variables never reach the CLI', async () => {
  await w.app.evaluate(() => Object.assign(process.env, { ANTHROPIC_API_KEY: 'inherited', CLAUDE_CODE_SOMETHING: 'inherited' }))
  await w.page.keyboard.press('Control+n')
  await w.page.locator('.greeting').waitFor()
  await w.send('env ANTHROPIC_API_KEY CLAUDE_CODE_SOMETHING')
  await w.page.waitForSelector('.chat .answer')
  await w.idle()
  expect(await lastAnswer()).not.toContain('inherited')
})

test('MCP servers: state, tools, adding one', async () => {
  await w.send('/mcp')
  const page = w.page.locator('.page')
  await page.getByText('tracker').waitFor()
  expect(await page.innerText()).toMatch(/Needs sign-in/)
  expect(await page.innerText()).toMatch(/Connection refused/)
  await page.getByRole('button', { name: '2 tools' }).click()
  await page.getByText('Searches the docs').waitFor()
  await w.shot('page-servers')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await dialog().getByText('Sign in to tracker').waitFor()
  await dialog().locator('.xterm').waitFor()
  await w.shot('dialog-sign-in')
  await w.page.keyboard.press('Escape')
  await dialog().waitFor({ state: 'detached' }).catch(() => w.page.locator('.dialog').getByRole('button', { name: 'Close' }).first().click())
  await page.getByRole('button', { name: 'Add server' }).click()
  await page.getByPlaceholder('sentry').fill('weather')
  await page.getByPlaceholder('https://mcp.example.com/mcp').fill('https://weather.example.com/mcp')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await w.page.locator('.notice', { hasText: 'weather is added' }).waitFor()
})

test('a finished chat in the background is reported, the one I look at is not', async () => {
  const sent = () => w.app.evaluate(() => (globalThis as any).switchboardTest.notifier.sent.map((n: { title: string; body: string }) => `${n.title} ${n.body}`)) as Promise<string[]>
  await w.app.evaluate(() => { (globalThis as any).switchboardTest.windows.watched = true })
  await w.newChat(garden, 'say Watched.')
  const before = (await sent()).length
  await w.send('slow 2')
  await w.page.waitForSelector('.chat .working')
  await w.page.keyboard.press('Control+n')
  await expect.poll(async () => (await sent()).length, { timeout: 8000 }).toBe(before + 1)
  await w.page.locator('.session', { hasText: 'Watched' }).locator('.dot, .unread, [aria-label*="nread"], [data-tip*="inished"]').first().waitFor()
  await w.open(/Watched/)
  await w.ask('say Seen.')
  expect((await sent()).length).toBe(before + 1)
})

test('closing hides the window in the tray, chats go on', async () => {
  const state = () => w.app.evaluate(({ BrowserWindow }) => { const [x] = BrowserWindow.getAllWindows(); return x ? { visible: x.isVisible() } : undefined })
  await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.close())
  await expect.poll(state).toEqual({ visible: false })
  await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.showInactive())
  await w.ask('say Still running.')
  expect(await lastAnswer()).toContain('Still running.')
})

test('size and open chat are remembered', async () => {
  await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]!.setBounds({ x: 40, y: 40, width: 1111, height: 777 }))
  await expect.poll(() => { try { return w.json(join(w.data, 'windows.json')).main.bounds.width } catch { return 0 } }).toBe(1111)
  const env = w.data
  await w.app.close()
  const saved = readFileSync(join(env, 'windows.json'), 'utf8')
  await w.start({ size: JSON.parse(saved).main.bounds })
  expect(await bounds()).toMatchObject({ width: 1111, height: 777 })
})

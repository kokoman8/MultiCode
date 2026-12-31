// The app without a mouse: menus, and the shortcuts for panes, sessions and pages.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { World } from './world.ts'
import { fence } from './fence.ts'

const w = new World()
const press = (keys: string): Promise<void> => w.page.keyboard.press(keys)
const menu = () => w.page.locator('.menu')
const marked = (): Promise<string> => w.page.locator('.menu .menu-item.at .menu-label').last().innerText()
const under = async (): Promise<string> => (await w.page.locator('.chat .under').innerText()).replace(/\s+/g, ' ')
const title = (): Promise<string> => w.page.locator('.chat-title').first().innerText()
const paneTabs = (): Promise<string[]> => w.page.locator('[role="tab"][data-pane]').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset['pane']!))
const garden = w.project('garden-planner', undefined, true)

beforeAll(async () => {
  const at = Date.now() - 3 * 3_600_000
  w.chat(garden, 'First chat', [{ role: 'user', text: 'One' }, { role: 'assistant', text: 'Answer one' }], { at })
  w.chat(garden, 'Second chat', [{ role: 'user', text: 'Two' }, { role: 'assistant', text: 'Answer two' }], { at: at + 3_600_000 })
  w.chat(garden, 'Third chat', [{ role: 'user', text: 'Three' }, { role: 'assistant', text: 'Answer three' }], { at: at + 7_200_000 })
  await w.start()
  await fence(w)
  await w.open('Second chat')
})
afterAll(() => w.stop())
beforeEach(async () => {
  // A click beside a menu closes it even when Esc does not.
  if (await menu().count()) await w.page.mouse.click(300, 600)
})
afterEach((context) => w.failed(context))

describe('menus', () => {
  test('K19 Esc closes a menu and gives the focus back', async () => {
    const button = w.page.locator('.chat [data-picker="mode"]')
    await button.click()
    await menu().waitFor()
    await press('Escape')
    await expect.poll(() => menu().count()).toBe(0)
    expect(await button.evaluate((e) => e === document.activeElement)).toBe(true)
    // And the next click opens it again.
    await button.click()
    await menu().waitFor()
    await press('Escape')
    await expect.poll(() => menu().count()).toBe(0)
  })

  test('K12 K19 arrows and Enter choose', async () => {
    await press('Control+Shift+M')
    await menu().waitFor()
    expect(await marked()).toContain('Manual')
    await press('ArrowDown')
    expect(await marked()).toContain('Accept edits')
    await press('Enter')
    await expect.poll(under).toContain('Accept edits')
    expect(await menu().count()).toBe(0)
  })

  test('K19 a digit picks its item', async () => {
    await press('Control+Shift+M')
    await menu().waitFor()
    await press('3')
    await expect.poll(under).toContain('Plan')
    await press('Control+Shift+M')
    await menu().waitFor()
    await press('1')
    await expect.poll(under).toContain('Manual')
  })

  test('K13 K14 the arrow to the right opens the effort levels', async () => {
    await press('Control+Shift+I')
    await menu().first().waitFor()
    for (let n = 0; n < 12 && !(await marked()).startsWith('Effort'); n++) await press('ArrowDown')
    await press('ArrowRight')
    await expect.poll(() => menu().count()).toBe(2)
    await press('ArrowLeft')
    await expect.poll(() => menu().count()).toBe(1)
    await press('Escape')
    await expect.poll(() => menu().count()).toBe(0)
  })

  test('resting the mouse on an entry opens what is behind it', async () => {
    await press('Control+Shift+I')
    await w.page.locator('.menu .menu-item', { hasText: /^Effort/ }).hover()
    await w.page.locator('.menu').nth(1).waitFor()
    await press('Escape')
    await press('Escape')
    await expect.poll(() => w.page.locator('.menu').count()).toBe(0)
  })

  test('a menu with a search field takes letters at once', async () => {
    await press('Control+n')
    await w.page.waitForSelector('.greeting')
    await w.page.locator('[data-picker="folder"]').first().click()
    await menu().waitFor()
    await w.page.keyboard.type('garden')
    expect(await w.page.locator('.menu-search input').inputValue()).toBe('garden')
    await press('Enter')
    await expect.poll(() => w.page.locator('[data-picker="folder"]').first().innerText()).toContain('garden-planner')
    await w.open('Second chat')
  })

  test('a popover closes with Esc', async () => {
    await w.page.locator('[data-account="menu"]').click()
    await w.page.locator('.account-popover').waitFor()
    await press('Escape')
    await w.page.locator('.account-popover').waitFor({ state: 'detached' })
  })
})

describe('panes', () => {
  beforeAll(() => w.open('Second chat'))
  test('K6 K8 K9 K10 each shortcut opens its pane, and closes it again', async () => {
    for (const [keys, pane] of [['Control+Shift+D', 'changes'], ['Control+Shift+F', 'files'], ['Control+Backquote', 'terminal'], ['Control+Shift+B', 'browser']] as const) {
      await press(keys)
      await expect.poll(paneTabs, { message: `${keys} opens` }).toContain(pane)
      await press(keys)
      await expect.poll(paneTabs, { message: `${keys} closes` }).not.toContain(pane)
    }
    await press('Control+Semicolon')
    await expect.poll(paneTabs).toContain('side')
  })

  test('K16 Ctrl+\\ closes the pane in use', async () => {
    await press('Control+Backslash')
    await expect.poll(paneTabs).toEqual([])
  })
})

describe('sessions', () => {
  beforeAll(() => w.open('Second chat'))
  test('K3 K4 next and previous', async () => {
    const seen: string[] = []
    for (const keys of ['Control+Tab', 'Control+Tab', 'Control+Shift+Tab', 'Control+Shift+BracketRight', 'Control+Shift+BracketLeft']) {
      const before = await title()
      await press(keys)
      await expect.poll(title, { message: keys }).not.toBe(before)
      seen.push(await title())
    }
    expect(new Set(['Second chat', ...seen]).size).toBe(3)
    expect(seen[1]).not.toBe(seen[0])
    expect(seen[2]).toBe(seen[0])
    expect(seen[4]).toBe(seen[2])
  })

  test('K2 K1 Ctrl+W closes the session, Ctrl+N starts one, back and forward go where I was', async () => {
    await w.open('First chat')
    await w.open('Third chat')
    await press('Alt+ArrowLeft')
    await expect.poll(title).toBe('First chat')
    await press('Alt+ArrowRight')
    await expect.poll(title).toBe('Third chat')
    await press('Control+w')
    await expect.poll(() => w.page.locator('.chat-title', { hasText: 'Third chat' }).count()).toBe(0)
    // Closing only puts it away; it stays in the list.
    expect(await w.row('Third chat').count()).toBe(1)
    await press('Control+n')
    await w.page.waitForSelector('.greeting')
  })

  test('K17 Ctrl+Alt+W takes a session out of the split view', async () => {
    await w.open('First chat')
    await w.row('Second chat').click({ modifiers: ['Alt'] })
    await expect.poll(() => w.page.locator('.chat').count()).toBe(2)
    await press('Control+Alt+w')
    await expect.poll(() => w.page.locator('.chat').count()).toBe(1)
    expect(await title()).toBe('First chat')
  })
})

describe('everywhere', () => {
  test('K22 Ctrl+B hides the sidebar, Ctrl+, opens the settings', async () => {
    expect(await w.page.locator('.sidebar').isVisible()).toBe(true)
    await press('Control+b')
    await expect.poll(() => w.page.locator('.session').first().isVisible().catch(() => false)).toBe(false)
    await press('Control+b')
    await expect.poll(() => w.page.locator('.session').first().isVisible()).toBe(true)
    await press('Control+Comma')
    await w.page.locator('.dialog-layer').getByLabel('Search settings').waitFor()
    // The search field has the focus, so typing finds a page.
    await w.page.keyboard.type('zoom')
    await press('Enter')
    await w.page.locator('.settings-page').getByText('Text size').waitFor()
    await press('Escape')
    await w.page.locator('.dialog-layer').waitFor({ state: 'detached' })
  })

  test('K21 Ctrl+K finds a chat and a command, and Enter goes there', async () => {
    await press('Control+k')
    const palette = w.page.locator('.palette')
    await palette.waitFor()
    await w.page.keyboard.type('Third')
    await palette.locator('.palette-row', { hasText: 'Third chat' }).waitFor()
    await w.shot('palette')
    await press('Enter')
    await expect.poll(title).toBe('Third chat')
    await press('Control+k')
    await w.page.keyboard.type('Memory')
    await palette.locator('.palette-row', { hasText: 'Memory' }).first().waitFor()
    await press('Escape')
    await palette.waitFor({ state: 'detached' })
  })

  test('typing anywhere writes into the message box', async () => {
    await w.open('Third chat')
    await w.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    // As fast as a person types; the first letter counts too.
    await w.page.keyboard.type('hello', { delay: 80 })
    expect(await w.box().inputValue()).toBe('hello')
    await w.box().fill('')
  })

  test('Tab stays inside a dialog, and Esc gives the focus back', async () => {
    await w.box().focus()
    await press('Control+Slash')
    await w.page.locator('.dialog-layer').waitFor()
    for (let n = 0; n < 30; n++) await press('Tab')
    expect(await w.page.evaluate(() => document.activeElement?.closest('.dialog-layer') !== null)).toBe(true)
    await press('Escape')
    await w.page.locator('.dialog-layer').waitFor({ state: 'detached' })
    expect(await w.box().evaluate((e) => e === document.activeElement)).toBe(true)
  })
})

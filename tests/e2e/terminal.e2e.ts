// A real shell in the folder of the chat. Its home is the test's folder, so my own history stays clean.
import type { Locator } from 'playwright-core'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { World } from './world.ts'
import { fence } from './fence.ts'

const w = new World()
const garden = w.project('garden-planner')
const pane = (): Locator => w.page.locator('[data-pane-body="terminal"]')
const screen = (): Promise<string> => pane().locator('[data-terminal]:not([hidden]) .xterm-rows').innerText()
/** A long folder name runs over several lines. */
const flat = async (): Promise<string> => (await screen()).replace(/\s/g, '')
const tabs = (): Locator => pane().locator('.term-tabs [role="tab"]')
const run = async (command: string): Promise<void> => {
  await w.page.keyboard.type(command)
  await w.page.keyboard.press('Enter')
}
const wait = { timeout: 20_000 }

beforeAll(async () => {
  await w.start({ env: { USERPROFILE: w.home } })
  await fence(w)
  await w.newChat(garden, 'say Ready.')
  await w.page.keyboard.press('Control+Backquote')
  await pane().waitFor()
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

test('P5 it starts in the folder of the chat and runs what I type', async () => {
  await expect.poll(flat, wait).toMatch(/garden-planner>$/)
  await run('echo ("wa" + "ter")')
  await expect.poll(screen, wait).toMatch(/^water/m)
  await w.shot('pane-terminal')
})

test('P5 several terminals as tabs, each keeps its text', async () => {
  await pane().getByRole('button', { name: 'New terminal' }).click()
  await expect.poll(() => tabs().count()).toBe(2)
  await expect.poll(flat, wait).toMatch(/garden-planner>$/)
  await run('echo ("bas" + "il")')
  await expect.poll(screen, wait).toMatch(/^basil/m)
  await tabs().first().click()
  await expect.poll(screen).toContain('water')
  expect(await screen()).not.toContain('basil')
})

test('P5 the text is still there after closing and opening the pane', async () => {
  await w.page.keyboard.press('Control+Backquote')
  await expect.poll(() => pane().count()).toBe(0)
  await w.page.keyboard.press('Control+Backquote')
  await expect.poll(() => tabs().count()).toBe(2)
  await tabs().first().click()
  await expect.poll(screen).toContain('water')
})

test('P5 E9 Claude can read it', async () => {
  await w.send('tool read_terminal {}')
  const card = w.page.locator('.request')
  await card.or(w.page.locator('.answer', { hasText: 'It answered' })).first().waitFor()
  if (await card.count()) await card.getByRole('button', { name: 'Allow once' }).click()
  await w.page.locator('.answer', { hasText: 'It answered' }).waitFor()
  await w.idle()
  expect(await w.page.locator('.answer').last().innerText()).toMatch(/water|basil/)
})

test('P5 Paste in the right-click menu', async () => {
  await w.page.evaluate(() => navigator.clipboard.writeText('echo ("pas" + "ted")'))
  await pane().locator('[data-terminal]:not([hidden])').click({ button: 'right' })
  await w.pick('Paste')
  await w.page.keyboard.press('Enter')
  await expect.poll(screen, wait).toMatch(/^pasted/m)
  // The real clipboard may be read by the app's own page only.
  expect(await w.page.evaluate(() => navigator.permissions.query({ name: 'clipboard-read' as PermissionName }).then((p) => p.state))).toBe('granted')
})

test('P5 closing a tab ends its shell; after exit it says so', async () => {
  await tabs().last().getByRole('button').click()
  await expect.poll(() => tabs().count()).toBe(1)
  await pane().locator('.xterm').first().click()
  await run('exit 3')
  await expect.poll(screen, wait).toContain('Ended with code 3')
})

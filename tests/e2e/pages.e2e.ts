// The pages beside the sidebar and the settings window.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { World } from './world.ts'
import { desktop, fence } from './fence.ts'

const w = new World()
const garden = w.project('garden-planner', { 'README.md': '# Garden planner\n', 'CLAUDE.md': '# Beds\n', '.claude/skills/pruning/SKILL.md': '---\nname: pruning\ndescription: How to cut roses\n---\nCut above a bud.\n' }, true)
const bakery = w.project('bakery-site')
const page = (): Locator => w.page.locator('.page')
const dialog = (): Locator => w.page.locator('.dialog-layer')
const settings = (): any => w.json(join(w.data, 'settings.json'))
const cli = (): any => w.json(join(w.claude, 'settings.json'))
const item = (text: string): Locator => page().locator('.item', { hasText: text })
async function goTo(name: string): Promise<void> {
  const side = w.page.getByRole('complementary', { name: 'Sidebar' })
  const link = side.getByRole('button', { name, exact: true })
  if (await link.count()) return link.first().click()
  await side.getByRole('button', { name: 'More', exact: true }).click()
  await w.pick(name)
}
async function choose(folder: string): Promise<void> {
  await page().locator('.page-head .select').first().click()
  await w.pick(folder)
}
const yes = (name: string): Promise<void> => dialog().getByRole('button', { name, exact: true }).click()

beforeAll(async () => {
  for (const [folder, title] of [[garden, 'Plan the beds'], [garden, 'Water'], [bakery, 'Opening hours'], [bakery, 'Prices'], [bakery, 'Menu card']] as const) w.chat(folder, title, [{ role: 'user', text: 'Hi' }, { role: 'assistant', text: 'Hello' }])
  await w.start()
  await fence(w)
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

test('Projects lists the folders and leads to their chats', async () => {
  await goTo('Projects')
  await expect.poll(() => page().locator('.project-card').count()).toBe(2)
  await page().getByLabel('Find a project').fill('bakery')
  await expect.poll(() => page().locator('.project-card').count()).toBe(1)
  expect(await page().locator('.project-card').innerText()).toContain('3 chats')
  await page().getByLabel('Find a project').fill('')
  await page().locator('.project-card', { hasText: 'garden-planner' }).click()
  await page().getByText('Git repository on main').waitFor()
  await w.shot('page-project')
  expect(await page().locator('.chat-line').count()).toBe(2)
  await page().locator('.chat-line', { hasText: 'Water' }).click()
  await w.page.locator('.chat .composer').waitFor()
})

describe('H5 plugins', () => {
  beforeAll(async () => {
    await goTo('Plugins')
    await item('charts').waitFor()
  })

  test('H5 install after a question, switch off, remove', async () => {
    const mine = (): any[] => (existsSync(join(w.claude, 'fake-plugins.json')) ? w.json(join(w.claude, 'fake-plugins.json')).installed : [])
    await w.shot('page-plugins')
    await item('charts').getByRole('button', { name: 'Install' }).click()
    await dialog().getByText('A plugin can run commands on this computer').waitFor()
    await yes('Install')
    await expect.poll(() => mine().some((p) => p.id === 'charts@example-market')).toBe(true)
    await item('charts').getByRole('switch').click()
    await expect.poll(() => mine().find((p) => p.id === 'charts@example-market')?.enabled).toBe(false)
    await item('charts').getByRole('button', { name: 'Remove' }).click()
    await yes('Remove')
    await expect.poll(() => mine().some((p) => p.id === 'charts@example-market')).toBe(false)
  })

  test('H5 skills of a project, subagents, marketplaces', async () => {
    await choose('garden-planner')
    await page().getByRole('radio', { name: 'Skills' }).or(page().getByRole('button', { name: 'Skills' })).first().click()
    await item('pruning').waitFor()
    expect(await item('pruning').innerText()).toContain('How to cut roses')
    await page().getByRole('radio', { name: 'Marketplaces' }).or(page().getByRole('button', { name: 'Marketplaces' })).first().click()
    await item('example-market').waitFor()
    await page().getByLabel('Source of the marketplace').fill('example/more')
    await w.page.keyboard.press('Enter')
    await item('example/more').waitFor()
  })
})

test('H6 an MCP server is added and removed', async () => {
  await goTo('MCP servers')
  await page().locator('.server').first().waitFor()
  await w.shot('page-mcp')
  await page().getByRole('button', { name: /^Add/ }).first().click()
  const form = page().locator('form.panel')
  await form.getByPlaceholder('sentry').fill('notes')
  await form.getByLabel('Address', { exact: true }).fill('https://mcp.example.com/mcp')
  await form.getByRole('button', { name: 'Add', exact: true }).click()
  await expect.poll(() => w.json(join(w.home, '.claude.json')).mcpServers?.notes?.url).toBe('https://mcp.example.com/mcp')
})

test('L4 permission rules are added to the settings of Claude Code and removed', async () => {
  await goTo('Permission rules')
  await page().getByLabel('Rule', { exact: true }).fill('Bash(npm test:*)')
  await w.page.keyboard.press('Enter')
  await page().locator('.rule', { hasText: 'npm test' }).waitFor()
  expect(cli().permissions.allow).toContain('Bash(npm test:*)')
  await w.shot('page-rules')
  await page().locator('.rule', { hasText: 'npm test' }).getByRole('button').last().click()
  await expect.poll(() => page().locator('.rule').count()).toBe(0)
  expect(cli().permissions?.allow ?? []).not.toContain('Bash(npm test:*)')
})

test('All chats: several are archived, restored and deleted at once', async () => {
  await goTo('All chats')
  await expect.poll(() => page().locator('[role="row"]').count()).toBe(5)
  const boxes = page().locator('.chat-line[role="row"] [role="checkbox"]')
  await boxes.first().click()
  await boxes.last().click({ modifiers: ['Shift'] })
  await page().getByText('5 chats selected').waitFor()
  await page().locator('.bulk').getByText('Clear').click()
  await boxes.first().click({ modifiers: ['Shift'] })
  await page().getByText('1 chat selected').waitFor()
  await page().locator('.bulk').getByText('Clear').click()
  await page().getByLabel('Find a chat').fill('zzzzzzzzzzzz')
  await page().getByText('Nothing found', { exact: true }).waitFor()
  await page().getByLabel('Find a chat').fill('bakery')
  await expect.poll(() => page().locator('[role="row"]').count()).toBe(3)
  await page().getByLabel('Select all').click()
  await page().getByText('3 chats selected').waitFor()
  await w.shot('page-chats')
  await page().locator('.bulk').getByRole('button', { name: 'Archive' }).click()
  await expect.poll(() => page().locator('[role="row"]').count()).toBe(0)
  await page().getByRole('radio', { name: 'Archived' }).or(page().getByRole('button', { name: 'Archived' })).first().click()
  await page().getByLabel('Find a chat').fill('')
  await expect.poll(() => page().locator('[role="row"]').count()).toBe(3)
  await page().getByLabel('Select Prices').click()
  await page().locator('.bulk').getByRole('button', { name: 'Delete' }).click()
  await yes('Delete')
  await expect.poll(async () => (await desktop(w)).filter((d) => d.what === 'trash').length).toBe(1)
  await expect.poll(() => page().locator('[role="row"]').count()).toBe(2)
  await page().getByLabel('Select all').click()
  await page().locator('.bulk').getByRole('button', { name: 'Unarchive' }).click()
  await expect.poll(() => page().locator('[role="row"]').count()).toBe(0)
  await page().getByLabel('Find a chat').fill('   ')
  await page().getByText('Nothing is archived').waitFor()
})

describe('settings', () => {
  const open = async (name: string): Promise<void> => {
    if (!(await dialog().count())) await w.page.keyboard.press('Control+Comma')
    await dialog().getByRole('button', { name, exact: true }).click()
  }
  const pick = async (label: string, value: string): Promise<void> => {
    await dialog().locator('.row', { hasText: label }).locator('.select').first().click()
    await w.pick(value)
  }
  const flip = (label: string): Promise<void> => dialog().getByRole('switch', { name: label, exact: true }).click()
  const root = (name: string): Promise<string | null> => w.page.evaluate((n) => document.documentElement.getAttribute(n) ?? getComputedStyle(document.documentElement).getPropertyValue(n), name)

  test('G2 theme, fonts and size change at once', async () => {
    await open('Appearance')
    const colour = (): Promise<string> => w.page.evaluate(() => getComputedStyle(document.body).backgroundColor)
    const segment = (name: string): Promise<void> => dialog().getByRole('radio', { name }).or(dialog().getByRole('button', { name, exact: true })).first().click()
    await segment('Light')
    const light = await colour()
    await segment('Dark')
    await expect.poll(colour).not.toBe(light)
    await segment('Light')
    await expect.poll(colour).toBe(light)
    await pick('Text size', '125%')
    await expect.poll(() => settings().zoom).toBe(1.25)
    await expect.poll(() => w.main((t) => t.windows.main.webContents.getZoomFactor(), 0)).toBeCloseTo(1.25)
    await pick('Text size', '100%')
    await expect.poll(() => w.main((t) => t.windows.main.webContents.getZoomFactor(), 0)).toBeCloseTo(1)
    await pick('Animations', 'Off')
    await expect.poll(() => settings().motion).toBe('off')
    expect(await root('data-theme')).toBe('light')
  })

  test('G3 G11 notifications, quiet hours and breaks', async () => {
    await open('Notifications')
    await flip('A chat has finished')
    await expect.poll(() => settings().notifications.finished).toBe(false)
    await flip('Quiet hours')
    await dialog().getByLabel('From', { exact: true }).fill('21:30')
    await expect.poll(() => settings().quietHours).toMatchObject({ on: true, from: '21:30' })
    await open('Wellbeing')
    await flip('Remind me to take a break')
    await pick('After', '45 minutes')
    await expect.poll(() => settings().breakReminder).toEqual({ on: true, minutes: 45 })
  })

  test('G4 my instructions are the CLAUDE.md of Claude Code', async () => {
    await open('Instructions')
    await dialog().getByLabel('Your instructions').fill('Answer briefly.')
    await dialog().getByRole('button', { name: 'Save', exact: true }).click()
    await expect.poll(() => existsSync(join(w.claude, 'CLAUDE.md')) && readFileSync(join(w.claude, 'CLAUDE.md'), 'utf8')).toBe('Answer briefly.')
    await flip('Let Claude remember things between chats')
    await expect.poll(() => cli().autoMemoryEnabled).toBe(false)
    await flip('Let Claude remember things between chats')
  })

  test('G5 Bypass is only offered after a warning', async () => {
    await open('Code')
    await flip('Allow Bypass permissions mode')
    await dialog().last().getByRole('button', { name: 'Cancel' }).click()
    expect(settings().allowBypass ?? false).toBe(false)
    await flip('Allow Bypass permissions mode')
    await dialog().last().getByRole('button', { name: 'Allow it' }).click()
    await expect.poll(() => settings().allowBypass).toBe(true)
    await dialog().getByLabel('Branch prefix').fill('me/')
    await w.page.keyboard.press('Enter')
    await expect.poll(() => settings().branchPrefix).toBe('me/')
  })

  test('G6 G8 G10 G12 the other pages open, and search finds them', async () => {
    for (const [name, text] of [['Accounts', 'first@example.com'], ['Usage', 'Your usage'], ['Environments', 'None yet'], ['Browser', 'Approved sites'], ['ChatGPT', 'Codex'], ['App', 'Data folder']] as const) {
      await open(name)
      await dialog().locator('.settings-page').getByText(text).first().waitFor()
    }
    await flip('Start with Windows')
    await expect.poll(() => settings().startWithWindows).toBe(true)
    await dialog().getByRole('button', { name: 'Show', exact: true }).click()
    await w.page.getByText('Claude Code').last().waitFor()
    await w.page.keyboard.press('Escape')
    await dialog().getByLabel('Search settings').fill('cookies')
    await expect.poll(() => dialog().locator('.settings-link').first().innerText()).toBe('Browser')
    await w.page.keyboard.press('Escape')
  })
})

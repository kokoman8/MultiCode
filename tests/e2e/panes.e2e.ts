// Panes beside a chat: opening and closing, tabs, places and sizes, small copies, windows of their own.
import type { Locator, Page } from 'playwright-core'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { World } from './world.ts'
import { fence } from './fence.ts'

const w = new World()
const garden = w.project('garden-planner', { 'README.md': '# Garden planner\n', 'src/beds.ts': 'export const beds = 3\n' }, true)

/** Columns from left to right; each is a list of stacks from top to bottom, each stack a list of tabs. */
const shape = (): Promise<('chat' | string[][])[]> =>
  w.page.locator('.area').first().evaluate((area) =>
    [...area.querySelectorAll<HTMLElement>(':scope > .column')].map((c) =>
      c.dataset['column'] === 'chat' ? ('chat' as const) : [...c.querySelectorAll('[data-stack]')].map((s) => [...s.querySelectorAll<HTMLElement>('[data-pane]')].map((p) => p.dataset['pane']!))))
const front = (): Promise<string[]> => w.page.locator('[data-pane-body]:not([hidden])').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset['paneBody']!))
const tab = (pane: string): Locator => w.page.locator(`[role="tab"][data-pane="${pane}"]`)
const body = (pane: string): Locator => w.page.locator(`[data-pane-body="${pane}"]`)
const mini = (pane: string): Locator => w.page.locator(`[data-mini="${pane}"]`)
const button = (name: string, page: Page = w.page): Locator => page.getByRole('button', { name, exact: true })
const boxOf = async (target: Locator): Promise<{ x: number; y: number; width: number; height: number }> => (await target.boundingBox())!

/** Moves the mouse with the button held; `share` is the place inside the target, from 0 to 1. */
async function pull(from: Locator, to: Locator, share: { x: number; y: number }, grab = { x: 0.3, y: 0.5 }): Promise<void> {
  const a = await boxOf(from)
  const start = { x: a.x + a.width * grab.x, y: a.y + a.height * grab.y }
  await w.page.mouse.move(start.x, start.y)
  await w.page.mouse.down()
  await w.page.mouse.move(start.x + 10, start.y + 10, { steps: 3 })
  await w.page.waitForFunction(() => document.body.matches('.moving-pane, .dragging'))
  const b = await boxOf(to)
  await w.page.mouse.move(b.x + b.width * share.x, b.y + b.height * share.y, { steps: 8 })
  await w.page.mouse.up()
}
const resize = (width: number): Promise<void> => w.main((t, to) => void t.windows.main.setContentSize(to, 900), width)
/** Opens a second window and gives its page. */
async function another(action: () => Promise<unknown>): Promise<Page> {
  const [page] = await Promise.all([w.app.waitForEvent('window'), action()])
  w.watch(page)
  return page
}

beforeAll(async () => {
  const at = Date.now() - 5 * 3_600_000
  w.chat(garden, 'Quiet chat', [{ role: 'user', text: 'Hi' }, { role: 'assistant', text: 'Hello' }], { at })
  w.chat(garden, 'Busy chat', [{ role: 'user', text: 'Hi' }, { role: 'assistant', text: 'Hello' }], { at: at + 3_600_000 })
  await w.start({ env: { USERPROFILE: w.home } })
  await fence(w)
  await w.open('Busy chat')
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

describe('opening and closing', () => {
  test('P2 the panel button first asks what to show', async () => {
    await button('Side panel').click()
    const list = w.page.locator('.pane-list button')
    expect((await list.allInnerTexts()).map((t) => t.replace(/\s+/g, ' ').trim())).toEqual([
      'Changes Ctrl+Shift+D', 'Browser Ctrl+Shift+B', 'Files Ctrl+Shift+F', 'Terminal Ctrl+`', 'Side chat Ctrl+;', 'Background tasks'
    ].map((t) => expect.stringMatching(new RegExp(`^${t.replace(/[+`;]/g, '.?.?').replaceAll(' ', '\\s*')}$`)) as unknown as string))
    await w.shot('panes-empty')
    await list.filter({ hasText: 'Files' }).click()
    await expect.poll(shape).toEqual(['chat', [['files']]])
    // With a pane beside the chat the details go away.
    expect(await w.page.locator('.rail').count()).toBe(0)
  })

  test('P2 the plus in the tab bar opens another one as a tab', async () => {
    await button('Open a pane').click()
    await w.page.locator('.menu .menu-item', { hasText: 'Changes' }).getByText('Ctrl').first().waitFor()
    await w.pick('Changes')
    await expect.poll(shape).toEqual(['chat', [['files', 'changes']]])
    expect(await front()).toEqual(['changes'])
    await tab('files').click()
    await expect.poll(front).toEqual(['files'])
  })

  test('P2 the panel button hides all panes and brings them back', async () => {
    await button('Side panel').click()
    await expect.poll(shape).toEqual(['chat'])
    await w.page.locator('.rail').waitFor()
    await button('Side panel').click()
    await expect.poll(shape).toEqual(['chat', [['files', 'changes']]])
    expect(await front()).toEqual(['files'])
  })

  test('P1 a tab closes with its cross, the middle button and Ctrl+\\', async () => {
    await button('Close Files').click()
    await expect.poll(shape).toEqual(['chat', [['changes']]])
    await tab('changes').click({ button: 'middle' })
    await expect.poll(shape).toEqual(['chat'])
    await w.page.keyboard.press('Control+Shift+F')
    await expect.poll(shape).toEqual(['chat', [['files']]])
    await w.page.keyboard.press('Control+Backslash')
    await expect.poll(shape).toEqual(['chat'])
  })
})

describe('places and sizes', () => {
  beforeAll(async () => {
    await w.page.keyboard.press('Control+Shift+F')
    await tab('files').waitFor()
    await w.page.keyboard.press('Control+Shift+D')
    await tab('changes').waitFor()
  })

  test('P1 a dragged tab goes below another pane, beside it, and to the other side of the chat', async () => {
    expect(await shape()).toEqual(['chat', [['files', 'changes']]])
    await pull(tab('changes'), body('changes'), { x: 0.5, y: 0.9 })
    await expect.poll(shape).toEqual(['chat', [['files'], ['changes']]])
    await pull(tab('changes'), body('files'), { x: 0.05, y: 0.5 })
    await expect.poll(shape).toEqual(['chat', [['changes']], [['files']]])
    await pull(tab('changes'), w.page.locator('.chat'), { x: 0.1, y: 0.5 })
    await expect.poll(shape).toEqual([[['changes']], 'chat', [['files']]])
    await w.shot('panes-both-sides')
    expect(await w.page.locator('body').getAttribute('class') ?? '').not.toContain('moving-pane')
  })

  test('P1 dropped in the middle it becomes a tab, dropped on a tab it goes before it', async () => {
    await pull(tab('changes'), body('files'), { x: 0.5, y: 0.5 })
    await expect.poll(shape).toEqual(['chat', [['files', 'changes']]])
    expect(await front()).toEqual(['changes'])
    await pull(tab('changes'), tab('files'), { x: 0.3, y: 0.5 })
    await expect.poll(shape).toEqual(['chat', [['changes', 'files']]])
  })

  test('P1 the menu of a tab moves it too', async () => {
    await tab('files').click({ button: 'right' })
    await w.pick('Move to the left of the chat')
    await expect.poll(shape).toEqual([[['files']], 'chat', [['changes']]])
    await tab('files').click({ button: 'right' })
    await w.pick('Move to the right of the chat')
    await expect.poll(shape).toEqual(['chat', [['files']], [['changes']]])
  })

  test('P1 the borders between columns and between stacks can be moved', async () => {
    const width = async (): Promise<number> => (await boxOf(w.page.locator('.column.chat-holder'))).width
    const before = await width()
    const edge = w.page.locator('.area > .edge').first()
    const at = await boxOf(edge)
    await w.page.mouse.move(at.x + at.width / 2, 400)
    await w.page.mouse.down()
    await w.page.mouse.move(at.x - 120, 400, { steps: 6 })
    await w.page.mouse.up()
    expect(Math.round(before - (await width()))).toBeGreaterThan(90)
    expect(Math.round(before - (await width()))).toBeLessThan(150)

    await pull(tab('changes'), body('files'), { x: 0.5, y: 0.9 })
    await expect.poll(shape).toEqual(['chat', [['files'], ['changes']]])
    const top = async (): Promise<number> => (await boxOf(body('files'))).height
    const high = await top()
    const flat = await boxOf(w.page.locator('.stacks > .edge.flat'))
    await w.page.mouse.move(flat.x + 40, flat.y + flat.height / 2)
    await w.page.mouse.down()
    await w.page.mouse.move(flat.x + 40, flat.y + 150, { steps: 6 })
    await w.page.mouse.up()
    expect((await top()) - high).toBeGreaterThan(100)
  })

  test('P1 every chat has its own places, also after a restart', async () => {
    const size = async (): Promise<number[]> => Promise.all([w.page.locator('.column.chat-holder'), body('files')].map(async (l) => Math.round((await boxOf(l)).height + (await boxOf(l)).width)))
    const before = await size()
    await w.open('Quiet chat')
    await expect.poll(shape).toEqual(['chat'])
    await w.open('Busy chat')
    await expect.poll(shape).toEqual(['chat', [['files'], ['changes']]])
    // Layouts are written a moment after the last change.
    await w.page.waitForTimeout(500)
    await w.stop({ keep: true })
    await w.start({ env: { USERPROFILE: w.home } })
    await fence(w)
    await w.open('Quiet chat')
    await expect.poll(shape).toEqual(['chat'])
    await w.open('Busy chat')
    await expect.poll(shape).toEqual(['chat', [['files'], ['changes']]])
    const after = await size()
    after.forEach((value, n) => expect(Math.abs(value - before[n]!)).toBeLessThan(6))
  })
})

test('P1 what is left takes all the room when a pane closes', async () => {
  // The sizes were changed above.
  await w.open('Busy chat')
  await button('Close Changes').click()
  await expect.poll(shape).toEqual(['chat', [['files']]])
  const column = w.page.locator('.area > .column').last()
  expect.soft(Math.round((await boxOf(column.locator('.stack'))).height), 'the last pane of a column').toBe(Math.round((await boxOf(column)).height))
  await button('Close Files').click()
  await expect.poll(shape).toEqual(['chat'])
  expect(Math.round((await boxOf(w.page.locator('.chat'))).width), 'the chat alone').toBe(Math.round((await boxOf(w.page.locator('.area'))).width))
})

describe('small copies and windows', () => {
  beforeAll(async () => {
    await w.open('Quiet chat')
    await w.page.keyboard.press('Control+Shift+F')
    await tab('files').waitFor()
    await w.page.keyboard.press('Control+Shift+D')
    await tab('changes').waitFor()
  })

  test('P18 a minimised pane floats in a corner, moves, grows and expands again', async () => {
    await tab('changes').click({ button: 'right' })
    await w.pick('Minimise')
    await mini('changes').waitFor()
    expect(await shape()).toEqual(['chat', [['files']]])
    const area = await boxOf(w.page.locator('.area'))
    const middle = async (): Promise<{ x: number; y: number }> => {
      const b = await boxOf(mini('changes'))
      return { x: (b.x + b.width / 2 - area.x) / area.width, y: (b.y + b.height / 2 - area.y) / area.height }
    }
    expect(await middle()).toEqual({ x: expect.closeTo(0.85, 0), y: expect.closeTo(0.75, 0) })
    expect((await middle()).x).toBeGreaterThan(0.5)
    expect((await middle()).y).toBeGreaterThan(0.5)
    // To the other corner.
    const head = await boxOf(mini('changes').locator('.mini-head'))
    await w.page.mouse.move(head.x + 90, head.y + 12)
    await w.page.mouse.down()
    await w.page.mouse.move(area.x + 200, area.y + 120, { steps: 8 })
    await w.page.mouse.up()
    await expect.poll(async () => (await middle()).x).toBeLessThan(0.5)
    expect((await middle()).y).toBeLessThan(0.5)
    await w.shot('panes-mini')
    // The corner of the card makes it larger.
    const old = await boxOf(mini('changes'))
    const grip = await boxOf(mini('changes').locator('.mini-grip'))
    await w.page.mouse.move(grip.x + 7, grip.y + 7)
    await w.page.mouse.down()
    await w.page.mouse.move(grip.x + 107, grip.y + 67, { steps: 6 })
    await w.page.mouse.up()
    const now = await boxOf(mini('changes'))
    expect(now.width - old.width).toBeGreaterThan(80)
    expect(now.height - old.height).toBeGreaterThan(40)
    await mini('changes').getByRole('button', { name: 'Expand' }).click()
    await expect.poll(shape).toEqual(['chat', [['files', 'changes']]])
    expect(await mini('changes').count()).toBe(0)
  })

  test('P18 beside the details, small panes sit below them', async () => {
    for (const pane of ['files', 'changes']) {
      await tab(pane).click({ button: 'right' })
      await w.pick('Minimise')
      await mini(pane).first().waitFor()
    }
    await expect.poll(shape).toEqual(['chat'])
    await expect.poll(() => w.page.locator('.rail [data-mini]').count()).toBe(2)
    // And nowhere else.
    await expect.poll(() => w.page.locator('[data-mini]').count()).toBe(2)
    await mini('files').getByRole('button', { name: 'Close' }).click()
    await expect.poll(() => w.page.locator('[data-mini]').count()).toBe(1)
    await mini('changes').getByRole('button', { name: 'Expand' }).click()
    await expect.poll(shape).toEqual(['chat', [['changes']]])
  })

  test('P18 two small panes do not lie on each other', async () => {
    // Without the details beside the chat they float.
    await button('Side panel').click()
    await button('Side panel').click()
    await w.page.keyboard.press('Control+Shift+F')
    await tab('files').waitFor()
    await button('Open a pane').click()
    await w.pick('Background tasks')
    for (const pane of ['files', 'tasks']) {
      await tab(pane).click({ button: 'right' })
      await w.pick('Minimise')
      await mini(pane).first().waitFor()
    }
    await expect.poll(shape).toEqual(['chat', [['changes']]])
    const [a, b] = [await boxOf(mini('files').first()), await boxOf(mini('tasks').first())]
    expect({ x: a.x, y: a.y }).not.toEqual({ x: b.x, y: b.y })
    for (const pane of ['files', 'tasks']) await mini(pane).getByRole('button', { name: 'Close' }).first().click({ force: true })
  })

})

describe('windows of their own', () => {
  beforeAll(async () => {
    await w.open('Busy chat')
    for (const [keys, pane] of [['Control+Shift+D', 'changes'], ['Control+Shift+F', 'files']] as const) {
      if (!(await tab(pane).count())) await w.page.keyboard.press(keys)
      await tab(pane).waitFor()
    }
  })

  test('P19 a pane in a window of its own, and back', async () => {
    await tab('files').click({ button: 'right' })
    const own = await another(() => w.pick('Open in its own window'))
    await own.locator('.pane-window').waitFor()
    await own.getByRole('treeitem', { name: 'README.md' }).waitFor()
    await expect.poll(() => own.title()).toBe('Files · Busy chat')
    expect(await shape()).toEqual(['chat', [['changes']]])
    // It is the same chat: a file I open there is the one the chat shows.
    await own.getByRole('treeitem', { name: 'README.md' }).click()
    await own.getByText('Garden planner').first().waitFor()
    await Promise.all([own.waitForEvent('close'), button('Back to the chat', own).click()])
    await expect.poll(shape).toEqual(['chat', [['changes', 'files']]])
    expect(await front()).toEqual(['files'])
  })

  test('P19 S18 the chat opens in a window of its own while one of its panes has one', async () => {
    await tab('files').click({ button: 'right' })
    const files = await another(() => w.pick('Open in its own window'))
    await files.locator('.pane-window').waitFor()
    await button('Chat menu').first().click()
    const chat = await another(() => w.pick('Open in new window'))
    await chat.locator('.chat .composer').waitFor()
    await chat.close()
    await files.close()
  })
})

describe('what panes show', () => {
  beforeAll(async () => {
    await w.newChat(garden, 'say Ready.')
  })

  test('P13 the plan stays readable, and a comment on a passage goes back with it', async () => {
    await w.send('plan Keep it short.')
    await w.page.locator('.request').waitFor()
    await w.page.locator('.request').getByRole('button', { name: 'Open in pane' }).click()
    await body('plan').getByText('Waiting for you').waitFor()
    const item = body('plan').getByText('Mention it in the README')
    await item.click({ clickCount: 3 })
    await body('plan').getByRole('button', { name: 'Comment' }).click()
    await body('plan').locator('textarea').fill('In German as well')
    await w.page.keyboard.press('Enter')
    await body('plan').getByRole('button', { name: 'Send 1 comment' }).click()
    await w.idle()
    await w.page.locator('.answer', { hasText: 'I will change the plan.' }).waitFor()
    const answer = await w.page.locator('.answer', { hasText: 'I will change the plan.' }).innerText()
    expect(answer).toContain('Mention it in the README')
    expect(answer).toContain('In German as well')
    await body('plan').getByText('Being revised').waitFor()
    await w.shot('pane-plan')
  })

  test('P14 background work is listed, opens and stops', async () => {
    await w.send('background')
    await w.page.getByText('Working in the background').waitFor()
    await button('Open a pane').click()
    await w.pick('Background tasks')
    const task = body('tasks').locator('.agent-card', { hasText: 'Watch the build' })
    await task.waitFor()
    await body('tasks').getByText('Running').waitFor()
    await task.getByRole('button', { name: 'Stop' }).click()
    await body('tasks').getByText('Finished').waitFor()
    await expect.poll(() => task.innerText()).toContain('Stopped')
    expect(await body('tasks').getByText('Running').count()).toBe(0)
  })

  test('P14 P15 a subagent in the list opens its steps', async () => {
    await w.ask('agent')
    const row = body('tasks').locator('.agent-card', { hasText: 'Find the config files' })
    await row.locator('.agent-line').click()
    const pane = w.page.locator('[data-pane-body^="subagent:"]')
    await pane.getByText('I search for config files.').waitFor()
    await pane.getByText('There is one config file').waitFor()
    expect(await w.page.locator('[data-pane^="subagent:"]').innerText()).toContain('Find the config files')
  })

  test('P16 the details: folders, changes, servers and results', async () => {
    await button('Side panel').click()
    const rail = w.page.locator('.rail')
    await rail.waitFor()
    const text = async (): Promise<string> => (await rail.innerText()).replace(/\s+/g, ' ')
    expect(await text()).toContain('garden-planner')
    expect(await text()).toMatch(/MCP servers/)
    await w.send('edit notes.md A line.')
    await w.page.locator('.request').getByRole('button', { name: 'Allow once' }).click()
    await w.page.locator('.answer', { hasText: 'I changed notes.md' }).waitFor()
    await expect.poll(text).toMatch(/Changes ?\+\d/)
    // Results are the files Claude hands over, not every file it touches.
    expect(await text()).not.toContain('Outputs')
    await w.ask('tool send_file {"files":["notes.md"]}')
    await expect.poll(text).toMatch(/Outputs.*notes\.md/)
    // Another folder, and away with it.
    const shop = w.project('shop')
    await w.app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as never
    }, shop)
    await rail.locator('.rail-row', { hasText: 'garden-planner' }).click({ button: 'right' })
    await w.pick('Add a folder')
    await rail.locator('.rail-row', { hasText: 'shop' }).waitFor()
    await w.shot('rail')
    await rail.locator('.rail-row', { hasText: 'shop' }).getByRole('button', { name: 'Remove this folder' }).click()
    await expect.poll(() => rail.locator('.rail-row', { hasText: 'shop' }).count()).toBe(0)
  })

  test('P16 the details go away when the window is narrow, and with their button', async () => {
    await resize(1100)
    await expect.poll(() => w.page.locator('.rail').count()).toBe(0)
    await resize(1440)
    await w.page.locator('.rail').waitFor()
    await button('Session details').click()
    await expect.poll(() => w.page.locator('.rail').count()).toBe(0)
    await button('Session details').click()
    await w.page.locator('.rail').waitFor()
  })

  test('P1 on a narrow window a pane lies over the chat', async () => {
    await resize(820)
    await w.page.keyboard.press('Control+Shift+D')
    await body('changes').waitFor()
    const [area, pane] = [await boxOf(w.page.locator('.area')), await boxOf(w.page.locator('.area > .column:not(.chat-holder)'))]
    expect(Math.round(pane.width)).toBe(Math.round(area.width))
    await w.shot('panes-narrow')
    // There must be a way back to the chat, and to the pane again.
    await w.page.getByRole('button', { name: 'Back to the chat' }).click()
    await expect.poll(() => body('changes').count()).toBe(0)
    await w.page.locator('.composer').first().click()
    await w.page.keyboard.press('Control+Shift+D')
    await body('changes').waitFor()
    await w.page.keyboard.press('Control+Shift+D')
    await expect.poll(() => body('changes').count()).toBe(0)
    await resize(1440)
  })
})

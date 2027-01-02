// The message box: commands, mentions, attachments, pickers, context.
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { World } from './world.ts'

const w = new World()
let garden = ''
const lastAnswer = (): Promise<string> => w.page.locator('.chat .answer').last().innerText()
const choices = () => w.page.locator('.choices')

beforeAll(async () => {
  garden = w.project('garden-planner', { 'README.md': '# Garden planner\n', 'src/beds.ts': 'export const depth = 30\n', 'src/water.ts': 'export const litres = 4\n', 'docs/a plan.md': '# Plan\n' }, true)
  w.settings({ theme: 'dark' })
  await w.start()
  await w.newChat(garden, 'say Ready.')
})
afterAll(() => w.stop())
afterEach(async (context) => {
  await w.failed(context)
  await w.box().fill('').catch(() => {})
})

test('the / list shows commands of the app, the CLI, skills and plugins', async () => {
  await w.box().pressSequentially('/')
  await choices().getByText('/resume').waitFor()
  const names = await choices().locator('.choice-label').allInnerTexts()
  for (const name of ['/compact', '/code-review', '/release-notes', '/tidy:format']) expect(names.filter((n) => n.split(' ')[0] === name)).toHaveLength(1)
  await w.shot('list-commands')
  await w.box().pressSequentially('mem')
  await expect.poll(() => choices().locator('[aria-selected="true"]').innerText()).toContain('/memory')
  await w.page.keyboard.press('Enter')
  await w.page.locator('.page').getByText('Memory').first().waitFor()
  await w.page.keyboard.press('Alt+ArrowLeft')
  await w.page.waitForSelector('.chat .composer')
})

test('/compact goes to the CLI and leaves a divider', async () => {
  await w.send('/compact')
  await w.page.locator('.chat .divider, .chat .is-divider').first().waitFor()
  await w.idle()
  await w.shot('chat-compact')
})

test('commands that only work elsewhere get an answer', async () => {
  await w.send('/login')
  await w.page.locator('.notice', { hasText: '/login' }).waitFor()
  expect(await w.page.locator('.notice', { hasText: '/login' }).innerText()).toContain('cswap login')
  await w.page.locator('.notice').getByRole('button', { name: 'Close' }).click()
  await w.send('/nonsense')
  await w.page.locator('.dialog', { hasText: 'There is no command /nonsense' }).waitFor()
  await w.page.locator('.dialog').getByRole('button', { name: 'Cancel' }).click()
})

test('@ finds files and subagents', async () => {
  await w.box().pressSequentially('say look at @wat')
  await choices().getByText('water.ts').waitFor()
  await w.shot('list-files')
  await w.page.keyboard.press('Tab')
  expect(await w.box().inputValue()).toMatch(/say look at @src[\\/]water\.ts $/)
  await w.box().pressSequentially('and @a plan')
  await w.box().fill('say ask @revi')
  await choices().getByText('reviewer').first().waitFor()
  await w.page.keyboard.press('Escape')
  expect(await choices().count()).toBe(0)
})

test('attach a file with the + menu, and a pasted picture', async () => {
  await w.app.evaluate(({ dialog }, path) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [path] })) as never
  }, join(garden, 'src', 'beds.ts'))
  await w.page.locator('.chat [data-picker="plus"]').click()
  await w.shot('menu-plus')
  await w.pick('Add photos and files')
  await w.page.locator('.composer .attachment', { hasText: 'beds.ts' }).waitFor()
  await w.box().evaluate(async (box) => {
    const canvas = Object.assign(document.createElement('canvas'), { width: 80, height: 50 })
    const pen = canvas.getContext('2d')!
    pen.fillStyle = '#3a7'
    pen.fillRect(0, 0, 80, 50)
    const blob = await new Promise<Blob>((r) => canvas.toBlob((b) => r(b!)))
    const data = new DataTransfer()
    data.items.add(new File([blob], 'image.png', { type: 'image/png' }))
    box.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }))
  })
  await w.page.locator('.composer .attachment.picture img').waitFor()
  await w.shot('box-attachments')
  await w.send('say got them')
  const sent = w.page.locator('.user').last()
  await sent.locator('.attachment', { hasText: 'beds.ts' }).waitFor()
  await sent.locator('.attachment.picture img').click()
  await w.page.locator('.image-dialog img').waitFor()
  await w.shot('dialog-image')
  const photo = w.page.locator('.image-dialog img')
  const size = () => photo.evaluate(img => [img.clientWidth, img.clientHeight])
  const checkZoom = async () => {
    const fit = await size()
    await photo.click()
    await expect.poll(size).toEqual(fit.map(n => n * 2))
    await photo.click()
    await expect.poll(size).toEqual(fit)
  }
  await checkZoom()
  // Also exercise a photo scaled down to the viewport.
  await photo.evaluate(async el => {
    const img = el as HTMLImageElement
    img.src = Object.assign(document.createElement('canvas'), { width: 2400, height: 1600 }).toDataURL()
    await img.decode()
  })
  await checkZoom()
  await photo.click({ position: { x: 100, y: 100 } })
  expect(await photo.evaluate(img => img.parentElement!.scrollLeft)).toBe(0)
  await photo.click({ position: { x: 100, y: 100 } })
  await w.page.keyboard.press('Escape')
  await w.idle()
})

test('choose model, effort and permission mode', async () => {
  await w.page.keyboard.press('Control+Shift+I')
  await w.page.waitForSelector('.menu')
  await w.shot('menu-model')
  await w.pick('Opus 5.6')
  await w.page.keyboard.press('Control+Shift+E')
  await w.page.waitForSelector('.menu')
  await w.shot('menu-effort')
  await w.pick('High')
  await w.page.keyboard.press('Control+Shift+M')
  await w.page.waitForSelector('.menu')
  await w.shot('menu-mode')
  expect(await w.page.locator('.menu').innerText()).toContain('Bypass permissions is off')
  await w.pick('Accept edits')
  await w.ask('settings')
  expect(await lastAnswer()).toContain('model=opus effort=high mode=acceptEdits')
  expect(await w.page.locator('.under').innerText()).toMatch(/Accept edits[\s\S]*Opus 5\.6[\s\S]*High/)
})

test('/model and /effort with a word, /plan with a task', async () => {
  await w.send('/model haiku')
  await expect.poll(() => w.page.locator('.under').innerText()).toContain('Haiku 5.5')
  await w.send('/model sonnet')
  await expect.poll(() => w.page.locator('.under').innerText()).toContain('Sonnet 5.6')
  await w.send('/effort low')
  await expect.poll(() => w.page.locator('.under').innerText()).toContain('Low')
  await w.send('/plan settings')
  await w.page.locator('.answer', { hasText: 'mode=plan' }).waitFor()
  await w.idle()
})

test('context: how full it is and what fills it', async () => {
  await w.page.locator('.chat [data-picker="context"]').click()
  await w.page.locator('.popover').locator('.context-name', { hasText: 'Messages' }).waitFor()
  await w.shot('popover-context')
  expect(await w.page.locator('.popover').innerText()).toMatch(/200K/)
  await w.page.keyboard.press('Escape')
})

test('earlier messages with the up arrow, and a draft that stays', async () => {
  await w.box().press('ArrowUp')
  expect(await w.box().inputValue()).toBe('settings')
  await w.box().press('ArrowDown')
  expect(await w.box().inputValue()).toBe('')
  await w.box().fill('half a thought')
  await w.page.keyboard.press('Control+n')
  await w.page.waitForSelector('.greeting')
  await w.open(/Ready/)
  expect(await w.box().inputValue()).toBe('half a thought')
})

test('view modes with Ctrl+O', async () => {
  await w.ask('think about tea')
  expect(await w.page.locator('.thinking-text').count()).toBe(0)
  await w.ask('work')
  const steps = w.page.locator('.chat .is-tools')
  await expect.poll(() => steps.count()).toBeGreaterThan(0)
  await w.page.keyboard.press('Control+o')
  await expect.poll(() => steps.count()).toBe(0)
  // One answer for each message at most.
  expect(await w.page.locator('.chat .answer').count()).toBeLessThanOrEqual(await w.page.locator('.chat .user').count())
  await w.shot('chat-focus')
  await w.page.keyboard.press('Control+o')
  await w.page.locator('.thinking').last().waitFor()
  await w.page.keyboard.press('Control+o')
  await w.page.locator('.thinking-text').last().waitFor()
  await w.shot('chat-verbose')
  await w.page.keyboard.press('Control+o')
  await expect.poll(() => w.page.locator('.thinking').count()).toBe(0)
})

test('shortcut list', async () => {
  await w.page.keyboard.press('Control+/')
  await w.page.locator('.dialog').getByText('Ctrl').first().waitFor()
  await w.shot('dialog-shortcuts')
  await w.page.keyboard.press('Escape')
})

// Sending at once, the marks for what a chat does, tokens and costs, and all accounts as one.
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { fence } from './fence.ts'
import { World } from './world.ts'

const w = new World()
let garden: string
beforeAll(async () => {
  garden = w.project('garden')
  w.chat(garden, 'Old seeds', [{ role: 'user', text: 'Which seeds?' }, { role: 'assistant', text: 'Beans.' }])
  await w.start()
  await fence(w)
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

const queued = () => w.page.locator('.user.queued')
/** Starts a chat and leaves it at work. */
const begin = async (text: string) => {
  await w.page.keyboard.press('Control+n')
  await w.page.waitForSelector('.greeting')
  await w.send(text)
  await w.page.locator('.chat .user', { hasText: text }).waitFor()
}
const dialog = (name: string) => w.page.getByRole('dialog', { name })

test('a message sent while Claude works is queued, and Send now interrupts', async () => {
  await w.newChat(garden, 'say Ready.')
  await w.page.locator('.working-line.ended', { hasText: 'Finished' }).waitFor()
  await w.send('steady 30')
  await w.page.locator('.working-line .status-icon.is-working').waitFor()
  await w.send('say Read at last.')
  await queued().waitFor()
  expect((await queued().locator('.message-tools > span').allInnerTexts())[0]).toBe('Queued')
  await w.shot('queued')
  await queued().getByRole('button', { name: 'Send now' }).click()
  await w.page.locator('.answer', { hasText: 'Read at last.' }).waitFor({ timeout: 6000 })
  await w.idle()
  expect(await queued().count()).toBe(0)
  expect(await w.page.locator('.answer', { hasText: 'The long step is done.' }).count()).toBe(0)
})

test('without Send now the step goes on and the message follows', async () => {
  await w.send('steady 2')
  await w.page.locator('.working-line .status-icon.is-working').waitFor()
  await w.send('say Patient.')
  await w.page.locator('.answer', { hasText: 'Patient.' }).waitFor()
  await w.idle()
  expect(await w.page.locator('.answer', { hasText: 'The long step is done.' }).count()).toBe(1)
})

test('Ctrl+Enter sends now, with text or for a waiting message; Alt+Enter adds a line', async () => {
  await w.send('steady 30')
  await w.page.locator('.working-line .status-icon.is-working').waitFor()
  await w.box().fill('say With keys.')
  await w.box().press('Control+Enter')
  await w.page.locator('.answer', { hasText: 'With keys.' }).waitFor({ timeout: 6000 })
  await w.idle()
  await w.send('steady 30')
  await w.page.locator('.working-line .status-icon.is-working').waitFor()
  await w.send('say Second thought.')
  await queued().waitFor()
  await w.box().press('Control+Enter')
  await w.page.locator('.answer', { hasText: 'Second thought.' }).waitFor({ timeout: 6000 })
  await w.idle()
  const before = await w.page.locator('.user').count()
  await w.box().fill('one two')
  await w.box().evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(3, 4))
  await w.box().press('Alt+Enter')
  await expect.poll(() => w.box().inputValue()).toBe('one\ntwo')
  await w.page.waitForTimeout(100)
  await w.page.keyboard.type('x')
  expect(await w.box().inputValue()).toBe('one\nxtwo')
  expect(await w.page.locator('.user').count()).toBe(before)
  await w.box().fill('')
})

test('Esc works from the first moment, before the CLI is ready', async () => {
  await begin('steady 30')
  await w.page.keyboard.press('Escape')
  await w.idle()
  await w.ask('say Awake.')
  expect(await w.page.locator('.answer', { hasText: 'The long step is done.' }).count()).toBe(0)
})

test('the buttons under an answer have their own line', async () => {
  await w.newChat(garden, 'say First answer.')
  await w.ask('say Second answer.')
  const answer = w.page.locator('.answer').first()
  await answer.hover()
  await w.shot('answer-buttons')
  const at = async (l: ReturnType<typeof w.page.locator>) => (await l.boundingBox())!
  const [text, tools, next] = [await at(answer.locator('.markdown')), await at(answer.locator('.message-tools')), await at(w.page.locator('.block').nth(2))]
  expect(tools.y - (text.y + text.height)).toBeGreaterThanOrEqual(4)
  expect(next.y - (tools.y + tools.height)).toBeGreaterThanOrEqual(8)
  // Not under a remark in the middle of the work.
  await w.send('steady 2')
  await w.page.locator('.answer', { hasText: 'One long step.' }).hover()
  expect(await w.page.locator('.answer', { hasText: 'One long step.' }).locator('.message-tools').count()).toBe(0)
  await w.idle()
})

test('a picture dragged from the chat into the box is attached as a picture', async () => {
  await w.newChat(garden, 'say Pictures.')
  await w.ask('image')
  const picture = w.page.locator('.chat img').first()
  if (!(await picture.count())) await w.page.locator('.chat .tool-summary').first().click()
  await picture.waitFor()
  await picture.dragTo(w.box())
  const chip = w.page.locator('.composer img')
  await chip.waitFor()
  expect(await w.box().inputValue()).toBe('')
  await w.shot('dragged-picture')
  await w.send('say Got the picture.')
  await w.page.locator('.chat .user').last().locator('img').waitFor()
  await w.idle()
})

test('Ctrl+Enter takes the first suggestion, also when nothing has the focus', async () => {
  await w.ask('next')
  await w.page.evaluate(() => (document.activeElement as HTMLElement).blur())
  await w.page.keyboard.press('Control+Enter')
  await w.page.locator('.answer', { hasText: 'committed' }).waitFor()
  await w.idle()
})

test.each(['dark', 'light'])('each state has its own mark, %s', async (theme) => {
  await w.page.evaluate((t) => (document.documentElement.dataset['theme'] = t), theme)
  await w.newChat(garden, `say Done ${theme}.`)
  await w.send('steady 1')
  await begin('edit notes.txt')
  await w.page.locator('.working-line.waits').waitFor()
  await begin('steady 60')
  for (const mark of ['working', 'waiting', 'done']) await w.page.locator(`.session .status-icon.is-${mark}`).first().waitFor()
  await w.page.locator('.answer', { hasText: 'One long step.' }).waitFor()
  await w.shot(`marks-${theme}`)
  await w.page.keyboard.press('Escape')
  await w.idle()
})

test('tokens and cost of one chat, per model', async () => {
  await w.newChat(garden, 'say Count me.')
  await w.ask('say Count me again.')
  await w.page.locator('.rail-row', { hasText: 'Tokens' }).filter({ hasText: '201K · $0.50' }).waitFor()
  await w.send('/cost')
  const d = dialog('Tokens and cost')
  // Two turns, as the CLI reports them: 100k in, 500 out and 25 cents each.
  await expect.poll(() => d.locator('tbody tr').allInnerTexts()).toEqual([expect.stringMatching(/^(Opus|Sonnet) \S+\s+200k\s+1k\s+201k\s+\$0\.50$/i)])
  await w.shot('tokens-chat')
  await d.getByRole('button', { name: 'Close' }).last().click()
  await d.waitFor({ state: 'hidden' })
  await w.row('Old seeds').click({ button: 'right' })
  await w.pick('Tokens and cost')
  await d.waitFor()
  await w.page.keyboard.press('Escape')
})

test('marked text goes into the message box as a quote, by button or right click', async () => {
  await w.newChat(garden, 'say Water the beans in the evening.')
  await w.idle()
  const answer = w.page.locator('.answer', { hasText: 'Water the beans' }).last().locator('p').last()
  const bar = w.page.locator('.quote-bar')
  await w.box().fill('First this')
  await answer.click({ clickCount: 3 })
  await bar.waitFor()
  await w.shot('quote')
  await bar.getByRole('button', { name: 'Quote' }).click()
  await expect.poll(() => w.box().inputValue()).toBe('First this\n\n> Water the beans in the evening.\n\n')
  await bar.waitFor({ state: 'detached' })
  // The caret stands below the quote.
  await w.page.keyboard.type('why?')
  expect(await w.box().inputValue()).toBe('First this\n\n> Water the beans in the evening.\n\nwhy?')
  await w.box().fill('')
  await answer.dblclick({ position: { x: 12, y: 10 } })
  await bar.waitFor()
  await answer.click({ button: 'right', position: { x: 12, y: 10 } })
  await w.shot('quote-menu')
  await w.pick('Quote')
  await expect.poll(() => w.box().inputValue()).toBe('> Water\n\n')
  await w.box().fill('')
  // A click elsewhere takes the button away.
  await answer.dblclick({ position: { x: 12, y: 10 } })
  await bar.waitFor()
  await w.box().click()
  await bar.waitFor({ state: 'detached' })
})

test('all accounts together, with an estimate for the month, and tokens of all chats', async () => {
  await w.send('/usage')
  await w.page.getByRole('radio', { name: 'All together' }).click()
  const page = w.page.locator('.settings-page')
  const week = page.locator('[data-limit="This week, all models"]')
  await week.waitFor()
  // Pro 71 % and Max 5x 22 %, the bigger plan counts five times.
  expect(await week.locator('.limit-percent').innerText()).toBe('30%')
  expect(await week.locator('.limit-each > span').count()).toBe(2)
  await page.locator('[data-limit$=", estimated"]').waitFor()
  await page.locator('.all-tokens tfoot').waitFor()
  await w.shot('usage-together')
  await page.locator('.all-tokens').scrollIntoViewIfNeeded()
  await w.shot('usage-tokens')
})

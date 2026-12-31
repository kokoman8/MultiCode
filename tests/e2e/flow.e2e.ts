// Correcting, stopping, errors and going on after a restart.
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { World } from './world.ts'

const w = new World()
let garden = ''
const lastAnswer = (): Promise<string> => w.page.locator('.chat .answer').last().innerText()

beforeAll(async () => {
  garden = w.project('garden-planner', { 'README.md': '# Garden planner\n\nPlans beds.\n', 'src/beds.ts': 'export const depth = 30\n' }, true)
  await w.start()
  await w.newChat(garden, 'say Ready.')
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

test('a message sent while Claude works is read in the same turn', async () => {
  await w.send('slow 8')
  await w.page.waitForSelector('.chat .working')
  await w.send('say what about this')
  await w.page.getByText('I read your new message: say what about this').waitFor()
  await w.idle()
})

test('Esc stops the turn', async () => {
  await w.send('slow 20')
  await w.page.waitForSelector('.chat .working')
  await w.page.waitForTimeout(400)
  await w.shot('chat-working')
  await w.page.keyboard.press('Escape')
  await w.idle()
  await w.ask('say still here')
  expect(await lastAnswer()).toContain('still here')
})

test('a crashed CLI shows an error and the chat goes on', async () => {
  await w.send('crash')
  await w.page.waitForSelector('.notice-row.error')
  await w.shot('chat-crash')
  await w.ask('say back again')
  expect(await lastAnswer()).toContain('back again')
})

test('the limit shows a message, the chat stays usable', async () => {
  await w.send('limit')
  await w.page.getByText(/hit your limit|limit is reached|usage limit/i).first().waitFor()
  await w.idle()
  await w.shot('chat-limit')
})

test('after a restart the chat is there and goes on', async () => {
  const page = w.page
  await w.app.close()
  await w.start()
  expect(page.isClosed()).toBe(true)
  await w.open('say Ready.')
  await w.page.getByText('I read your new message').first().waitFor()
  await w.ask('recall')
  expect(await lastAnswer()).toContain('say Ready.')
})

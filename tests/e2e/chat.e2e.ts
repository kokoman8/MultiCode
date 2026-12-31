// Starting a chat, streaming, and approvals of edits and commands.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { World } from './world.ts'

const w = new World()
let garden = ''
const lastAnswer = (): Promise<string> => w.page.locator('.chat .answer').last().innerText()
const request = () => w.page.locator('.chat .request')

beforeAll(async () => {
  garden = w.project('garden-planner', { 'README.md': '# Garden planner\n\nPlans beds.\n', 'src/beds.ts': 'export const depth = 30\n' }, true)
  await w.start()
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

test('a new chat starts in the folder I pick and streams an answer', async () => {
  await w.app.evaluate(({ dialog }, dir) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as never
  }, garden)
  await w.page.getByRole('button', { name: /Start from scratch/ }).click()
  await w.shot('new-folder-menu')
  await w.page.locator('.menu').getByText('Choose folder').click()
  await w.page.getByRole('button', { name: /garden-planner/ }).first().waitFor()
  await w.send('say Hello from **the stand-in**.')
  await w.page.waitForSelector('.chat .answer strong')
  await w.idle()
  expect(await lastAnswer()).toContain('Hello from the stand-in.')
  await w.page.waitForSelector('.session.selected')
  expect(await w.page.locator('.under').innerText()).toContain('garden-planner')
})

test('approve an edit, see the change', async () => {
  await w.send('edit README.md A new line')
  await request().waitFor()
  await w.shot('card-permission')
  expect(await request().innerText()).toMatch(/README\.md/)
  await request().getByRole('button', { name: /Allow once/ }).click()
  await w.idle()
  expect(readFileSync(join(garden, 'README.md'), 'utf8')).toContain('# Garden planner (changed)\nA new line')
  expect(await lastAnswer()).toContain('I changed README.md')
  await w.page.locator('.tool-line, .tool-summary').last().click()
  await w.page.waitForSelector('.tool-body .diff')
  await w.shot('chat-diff')
})

test('deny and say what to do instead', async () => {
  await w.send('edit README.md Another line')
  await request().getByRole('button', { name: 'Deny' }).click()
  await request().getByRole('textbox').fill('Put it in a new file')
  await w.shot('card-deny')
  await request().getByRole('textbox').press('Enter')
  await w.idle()
  expect(await lastAnswer()).toContain('Put it in a new file')
  expect(readFileSync(join(garden, 'README.md'), 'utf8')).not.toContain('Another line')
})

test('always allow is remembered in this chat', async () => {
  await w.send('run echo first')
  await request().waitFor()
  await w.shot('card-command')
  await request().getByRole('button', { name: /Always allow/ }).click()
  await w.shot('card-always')
  await w.page.locator('.menu').getByText('Always allow in this chat').click()
  await w.idle()
  await w.ask('run echo second')
  expect(await lastAnswer()).toContain('second')
})

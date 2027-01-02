// Everything that is more than text in an answer.
import { existsSync } from 'node:fs'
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
  await w.newChat(garden, 'say Ready.')
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

test('a question with two parts', async () => {
  await w.send('question')
  await request().waitFor()
  await w.shot('card-question')
  await w.box().press('2')
  await request().getByText('Which pages need it?').waitFor()
  await request().getByRole('button', { name: /Home/ }).click()
  await request().getByPlaceholder('Something else').fill('Help page')
  await request().getByRole('button', { name: /Submit/ }).click()
  await w.idle()
  expect(await lastAnswer()).toContain('You chose: Green and Home, Help page.')
})

test('a plan: ask for a change, then approve it', async () => {
  await w.send('plan')
  await request().waitFor()
  await w.shot('card-plan')
  await request().getByRole('textbox').fill('Skip the README')
  await request().getByRole('button', { name: 'Revise' }).click()
  await w.idle()
  expect(await lastAnswer()).toContain('Skip the README')
  await w.send('plan')
  await request().getByRole('button', { name: /Approve and accept edits/ }).click()
  await w.idle()
  expect(await lastAnswer()).toContain('mode is acceptEdits')
  expect(existsSync(join(garden, 'greeting.txt'))).toBe(true)
  expect(await w.page.locator('.under').innerText()).toContain('Accept edits')
})

test('task list, thinking and folded tool calls', async () => {
  await w.send('todo')
  await w.page.waitForSelector('.todo-live')
  await w.shot('chat-todo')
  await w.idle()
  await w.ask('work')
  expect(await lastAnswer()).toContain('one open TODO')
  await w.shot('chat-tools')
})

test('markdown with code, tables, formulas and a diagram', async () => {
  await w.ask('markdown')
  await w.page.waitForSelector('.chat .diagram svg')
  await w.shot('chat-markdown')
})

test('a subagent opens in its own pane', async () => {
  await w.ask('agent')
  await w.page.locator('.chat .card').filter({ hasText: 'Find the config files' }).first().click()
  await w.page.waitForSelector('.pane')
  await w.page.locator('.agent-card').getByText(/Haiku 4.5/).first().waitFor()
  await w.page.locator('.pane-tools').getByText(/Haiku 4.5/).first().waitFor()
  await w.shot('pane-subagent')
  expect(await w.page.locator('.pane').last().innerText()).toContain('There is one config file')
  await w.page.keyboard.press('Control+\\')
  await w.page.waitForSelector('.pane', { state: 'detached' })
})

test('suggested next steps and the grey suggestion', async () => {
  await w.ask('next')
  const card = w.page.locator('.next-card').last()
  await card.getByRole('button', { name: /Commit it/ }).waitFor()
  await w.shot('card-next')
  await card.getByRole('button', { name: /Show the diff/ }).click()
  await w.page.locator('.answer', { hasText: 'diff' }).last().waitFor()
  await w.idle()
  await w.ask('suggest')
  await w.page.waitForFunction(() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.placeholder === 'say thank you')
  await w.box().press('Enter')
  expect(await w.box().inputValue()).toBe('')
  await w.box().press('Tab')
  expect(await w.box().inputValue()).toBe('say thank you')
  await w.box().fill('')
})

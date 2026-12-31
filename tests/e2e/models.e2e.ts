// The CLI sometimes answers with a bare list of models; the menu still has to be complete.
import { rmSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { fence } from './fence.ts'
import { World } from './world.ts'

const w = new World()
beforeAll(async () => {
  const garden = w.project('garden')
  w.chat(garden, 'Old seeds', [{ role: 'user', text: 'Which seeds?' }, { role: 'assistant', text: 'Beans.' }])
  w.chat(w.project('orchard'), 'Old trees', [{ role: 'user', text: 'Which trees?' }, { role: 'assistant', text: 'Plums.' }])
  w.write(join(w.claude, 'bare-models'), '')
  // What an earlier version of the app kept for this folder.
  const bare = { provider: 'claude', at: Date.now(), version: '9.9.9', commands: [], agents: [], outputStyles: [], models: [['opus', 'Opus', 'claude-opus-5-6'], ['haiku', 'Haiku', 'claude-haiku-5-5']].map(([id, name, resolved]) => ({ id, name, resolved, description: '', efforts: [] })) }
  w.write(join(w.data, 'capabilities.json'), JSON.stringify({ byFolder: { [garden.toLowerCase()]: bare } }))
  await w.start()
  await fence(w)
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

const names = async () => {
  await w.page.locator('.chat [data-picker="model"]').click()
  await w.page.waitForSelector('.menu')
  const text = await w.page.locator('.menu').innerText()
  await w.page.keyboard.press('Escape')
  return text
}

test('an old chat shows versions at once, and earlier models as soon as the CLI has them', async () => {
  await w.row('Old seeds').click()
  await w.page.locator('.answer', { hasText: 'Beans.' }).waitFor()
  const first = await names()
  expect(first).toContain('Opus 5.6')
  expect(first).toContain('Haiku 5.5')
  expect(first).not.toContain('More models')
  rmSync(join(w.claude, 'bare-models'))
  // The window stays open: the app asks again by itself.
  await expect.poll(names, { timeout: 15_000, interval: 500 }).toContain('More models')
  await w.page.locator('.chat [data-picker="model"]').click()
  await w.pick('More models')
  await w.page.locator('.menu-item', { hasText: 'Opus 5.5' }).waitFor()
  await w.shot('models-old-chat')
})

test('a menu opened before the list is there fills itself in', async () => {
  await w.page.keyboard.press('Escape')
  await w.page.keyboard.press('Escape')
  w.write(join(w.claude, 'slow-list'), '')
  await w.row('Old trees').click()
  await w.page.locator('.answer', { hasText: 'Plums.' }).waitFor()
  await w.page.locator('.chat [data-picker="model"]').click()
  await w.page.locator('.menu', { hasText: 'The list of models is not here yet' }).waitFor()
  await w.page.locator('.menu-item', { hasText: 'Opus 5.6' }).waitFor()
  // The keys work on it as well, starting at the model in use.
  await w.page.locator('.menu-item.at', { hasText: 'Sonnet 5.6' }).waitFor()
  rmSync(join(w.claude, 'slow-list'))
  await w.page.keyboard.press('Escape')
})

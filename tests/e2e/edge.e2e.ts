// What goes wrong or is rare: crashes beside other chats, idle processes, no CLI, retries, links, odd window places.
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { World } from './world.ts'
import { desktop, fence } from './fence.ts'

const w = new World()
const garden = w.project('garden-planner', undefined, true)
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
const answer = (): Locator => w.page.locator('.chat .answer').last()
const engines = (): Promise<string[]> => w.main((t) => [...t.manager.chats.values()].filter((c: any) => c.engine).map((c: any) => c.id as string))

beforeAll(async () => {
  const other = w.chat(garden, 'Told by another', [
    { role: 'user', text: 'Look at this' },
    { role: 'assistant', tool: { name: 'mcp__Claude_Browser__computer', input: { action: 'screenshot' }, result: [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: PNG } }] } },
    { role: 'user', text: '<cross-session-message from="Seed list">The seeds are in.</cross-session-message>' },
    { role: 'assistant', text: 'See [the seeds](https://example.com/seeds).' }
  ])
  expect(other).toBeTruthy()
  await w.start()
  await fence(w)
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

describe('processes', () => {
  test('E5 S14 a crash in one chat leaves the one beside it working', async () => {
    await w.newChat(garden, 'say First')
    await w.newChat(garden, 'say Second')
    await w.send('slow 4')
    await w.page.locator('.chat .working').waitFor()
    await w.open('say First')
    await w.send('crash')
    await w.page.locator('.chat .notice-line, .chat [class*="error"]').first().waitFor()
    await w.open('say Second')
    await w.page.locator('.answer', { hasText: 'The slow work is done.' }).waitFor({ timeout: 10_000 })
  })

  test('E7 an idle process ends, and the next message goes on where it was', async () => {
    await w.open('Told by another')
    const before = await engines()
    expect(before.length).toBeGreaterThan(0)
    await w.main((t) => {
      for (const chat of t.manager.chats.values()) chat.active = 0
      t.manager.tidy()
    })
    await expect.poll(engines).toEqual([])
    await w.open('say Second')
    await w.ask('recall')
    expect(await answer().innerText()).toContain('say Second')
  })

  test('E10 C19 a retry says what is wrong and when it tries again', async () => {
    await w.send('retry')
    await w.page.locator('.chat .working', { hasText: 'Claude is overloaded, trying again in 3 s (2 of 10)' }).waitFor()
    await w.page.locator('.answer', { hasText: 'It worked in the end.' }).waitFor()
  })
})

describe('older messages', () => {
  test('V1 V18 V19 pictures of the browser and messages of other chats', async () => {
    await w.open('Told by another')
    await w.page.locator('.chat .user', { hasText: 'The seeds are in.' }).waitFor()
    await w.shot('chat-peer')
    await w.page.locator('.chat button', { hasText: /screenshot|browser/i }).first().click()
    await w.page.locator('.chat img').first().waitFor()
  })

  test('C13 a link asks once where to open, Ctrl+click goes outside', async () => {
    const link = answer().getByRole('link', { name: 'the seeds' })
    await link.click({ modifiers: ['Control'] })
    await expect.poll(() => desktop(w)).toContainEqual({ what: 'web', target: 'https://example.com/seeds' })
    await link.click()
    await w.page.locator('.dialog-layer').getByRole('button', { name: 'Default browser' }).click()
    await expect.poll(async () => (await desktop(w)).filter((d) => d.what === 'web').length).toBe(2)
    await link.click()
    await expect.poll(async () => (await desktop(w)).filter((d) => d.what === 'web').length).toBe(3)
    expect(await w.page.locator('.dialog-layer').count()).toBe(0)
  })
})

test('H9 Create pull request asks Claude for it', async () => {
  await w.page.keyboard.press('Control+Shift+D')
  await w.page.getByRole('button', { name: 'Create a pull request' }).click()
  await w.shot('pane-changes-pr')
  await w.pick('Create as draft')
  await expect.poll(() => answer().innerText()).toContain('draft pull request')
})

test('K18 N10 K23 Alt+digit picks an environment, Alt+0 makes one', async () => {
  await w.page.keyboard.press('Control+n')
  await w.page.locator('.greeting').waitFor()
  await w.page.keyboard.press('Alt+0')
  await w.page.locator('.dialog-layer').waitFor()
  await w.page.keyboard.press('Escape')
  await expect.poll(() => w.page.locator('.dialog-layer').count()).toBe(0)
  await w.newChat(garden, 'say Go')
  await w.ask('next')
  await w.page.locator('.next-card').last().waitFor()
  await w.page.keyboard.press('Control+Enter')
  await w.page.locator('.answer', { hasText: 'committed' }).waitFor()
})

test('W4 a window saved outside of every screen comes back into view', async () => {
  await w.app.close()
  await w.start()
  const bounds = await w.main((t) => {
    t.windows.places.update((p: any) => (p['other'] = { bounds: { x: 90_000, y: 90_000, width: 800, height: 600 } }))
    const window = t.windows.open('other')
    const at = window.getBounds()
    window.destroy()
    return at as { x: number; y: number }
  })
  expect(bounds.x).toBeLessThan(80_000)
})

test('E10 without the CLI the app says what is missing', async () => {
  const bare = new World()
  bare.chat(bare.project('garden-planner'), 'Plan the beds', [{ role: 'user', text: 'Plan it' }, { role: 'assistant', text: 'Done.' }])
  try {
    await bare.start({ env: { SWITCHBOARD_CLAUDE: join(bare.dir, 'nothing', 'claude.exe') } })
    await fence(bare)
    await bare.open('Plan the beds')
    await bare.send('say Hi')
    await bare.page.getByText(/^Claude Code was not found at .*Install it/).first().waitFor({ timeout: 10_000 })
    await bare.shot('chat-no-cli')
  } finally {
    await bare.app.close()
  }
})

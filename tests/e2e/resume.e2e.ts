import { test, expect } from 'vitest'
import { World } from './world.ts'

test('sending after idle eviction refreshes the open chat without resending or switching', async () => {
  const w = new World()
  try {
    const page = await w.start()
    await w.newChat(w.project('resume'), 'say Initial response')
    await w.main(async ({ manager, windows }) => {
      windows.watched = false
      const chat = [...manager.chats.values()][0]
      await manager.release(chat)
      manager.flush(chat)
      chat.active = 0
      manager.tidy()
      if (manager.chats.has(chat.id)) throw new Error('Test chat was not evicted')
    })
    await w.send('steady 2')
    const sent = page.locator('.chat .user', { hasText: 'steady 2' })
    await sent.waitFor({ timeout: 3500 })
    await page.locator('.chat .working').waitFor()
    await page.locator('.chat .answer', { hasText: 'One long step.' }).waitFor({ timeout: 12000 })
    await w.idle()
    expect(await sent.count()).toBe(1)
    await w.ask('say Still connected')
    expect(await page.locator('.chat .answer').last().innerText()).toContain('Still connected')
  } finally { await w.stop() }
})

import { expect, test } from 'vitest'
import { World } from './world.ts'

test('a saved Codex rewind before the first Claude handoff starts a fresh Claude session', async () => {
  const w = new World()
  try {
    const folder = w.project('handoff')
    const id = w.chat(folder, 'Mixed history', [{ role: 'user', text: 'Previous handoff' }, { role: 'assistant', text: 'Old reply' }])
    await w.start()
    w.page.setDefaultTimeout(15000)
    await w.page.locator('.session', { hasText: 'Mixed history' }).waitFor()
    await w.main(async ({ manager }, key) => {
      const entry = manager.catalog.entry(key)
      entry.rewoundTo = 'msg_codex'
      entry.createdAt = Date.now() - 8000000
      await manager.log.append(key, [{ type: 'text', id: 'msg_codex', uuid: 'msg_codex', provider: 'codex', at: entry.createdAt, text: 'Earlier Codex response' }])
    }, id)
    await w.open('Mixed history')
    await w.ask('say Recovered')
    await w.page.locator('.answer', { hasText: 'Recovered' }).waitFor()
    const saved = await w.main(({ manager }, key) => manager.catalog.get(key), id)
    expect(saved.claudeId).not.toBe(id)
    expect(saved.rewoundTo).toBeUndefined()
  } finally { await w.stop() }
})

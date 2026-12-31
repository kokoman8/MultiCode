import { expect, test } from 'vitest'
import { World } from './world.ts'

test('background work keeps the chat active through completion and automatic follow-up', async () => {
  const w = new World()
  try {
    const page = await w.start({ env: { FAKE_BACKGROUND: '2500' } })
    await w.newChat(w.project('build-status'), 'say Ready.')
    const finished = page.locator('.chat .working-line.ended')
    for (const command of ['background', 'background resume']) {
      await w.send(command)
      await page.getByText('Working in the background', { exact: true }).waitFor()
      expect(await finished.count()).toBe(0)
      await page.locator('.session .row-status[data-tip="Running"]').first().waitFor()
      await page.waitForTimeout(500)
      expect(await finished.count()).toBe(0)
      if (command.endsWith('resume')) {
        await page.locator('.chat .answer', { hasText: 'Checked the final output.' }).waitFor({ timeout: 10000 })
      }
      await finished.waitFor({ timeout: 10000 })
      expect(await finished.innerText()).toMatch(/Finished in/)
    }
  } finally {
    await w.stop()
  }
})

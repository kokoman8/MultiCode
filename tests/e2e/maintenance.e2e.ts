import { test, expect } from 'vitest'
import { unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { World } from './world.ts'

test('setup shows missing tools and portable settings can be backed up and restored', async () => {
  const w = new World()
  try {
    const file = join(w.dir, 'prefs.json')
    unlinkSync(join(w.data, 'settings.json'))
    const p = await w.start({ env: { SWITCHBOARD_CLAUDE: join(w.dir, 'missing.exe') } })
    await w.app.evaluate(({ dialog }, file) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: file })) as never
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [file] })) as never
      dialog.showMessageBox = (async () => ({ response: 0 })) as never
    }, file)
    await p.locator('.greeting').waitFor()
    await p.getByText('Welcome to MultiCode').waitFor({ timeout: 15000 })
    const button = (name: string) => p.getByRole('button', { name, exact: true })
    await button('Done').click()
    await p.keyboard.press('Control+,')
    await button('Setup').click()
    await button('Install guide').first().waitFor()
    await p.getByText('Signed in', { exact: true }).waitFor()
    await button('App').click()
    await button('Back up').click()
    await p.getByText('Preferences saved').waitFor()
    expect(w.json(file)).toMatchObject({ format: 'MultiCode/preferences/1' })
    w.write(file, JSON.stringify({ format: 'MultiCode/preferences/1', settings: { theme: 'light' } }))
    await button('Restore').click()
    await p.getByText('Preferences restored').waitFor()
    await expect.poll(() => w.json(join(w.data, 'settings.json'))).toMatchObject({ theme: 'light' })
  } finally { await w.stop() }
})

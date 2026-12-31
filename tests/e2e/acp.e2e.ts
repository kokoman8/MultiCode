import { resolve } from 'node:path'
import { test } from 'vitest'
import { World } from './world.ts'

test('ACP preview starts all three commands and handles approval, denial, follow-up and exit', async () => {
  const w = new World()
  try {
    const p = await w.start({ env: { SWITCHBOARD_ACP: resolve('tests/fakes/fake-acp.mjs') } })
    await w.app.evaluate(({ dialog }, dir) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as never
    }, w.project('demo'))
    await p.getByText('ACP preview', { exact: true }).click()
    const d = p.getByRole('dialog', { name: 'ACP preview' })
    const click = (name: string) => d.getByRole('button', { name, exact: true }).click()
    const send = async (text: string) => {
      await d.getByLabel('Agent message').fill(text)
      await click('Send')
    }
    for (const name of ['Antigravity', 'OpenCode', 'Grok']) {
      await d.getByRole('button', { name: new RegExp(name) }).click()
      await click('Connect')
      await d.getByText('ready', { exact: true }).waitFor()
      await send('inspect')
      await click('Deny')
      await d.getByText(/Decision cancelled/).waitFor()
      await send('retry')
      await click('Allow once')
      await d.getByText(/Decision selected/).waitFor()
      if (name === 'Grok') {
        await send('fail')
        await d.getByText(/Agent exited/).waitFor()
      } else await click('Stop session')
    }
  } catch (e) {
    await w.shot('acp-error')
    throw e
  } finally { await w.stop() }
})

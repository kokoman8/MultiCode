// Exercise the connection and speech dialogs without opening a network connection or microphone.
import { execFileSync, spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { DesktopSession, desktopRequest } from '../../src/main/tools/desktop-tools.ts'
import { World } from './world.ts'
import { fence } from './fence.ts'

const w = new World()
beforeAll(async () => {
  const folder = w.project('voice-demo')
  w.chat(folder, 'Slow session', [{ role: 'user', text: 'Slow example' }, { role: 'assistant', text: 'Loaded answer' }])
  w.chat(folder, 'Review draft', [{ role: 'user', text: 'Question' }, { role: 'assistant', text: 'A short reply.' }])
  await w.start()
  await fence(w)
  await w.open('Review draft')
})
afterAll(() => w.stop())
afterEach(context => w.failed(context))

test('voice mode is opt-in and dictation adds an editable draft', async () => {
  await w.page.locator('.chat [data-picker="plus"]').click()
  await w.pick('Start voice mode')
  await w.page.getByRole('button', { name: 'End voice mode' }).waitFor()
  await w.shot('voice-conversation')
  await w.page.getByRole('button', { name: 'End voice mode' }).click()
  await w.send('/voice')
  const dialog = w.page.getByRole('dialog', { name: 'Dictate a message' })
  await dialog.getByLabel('Dictated text').fill('Review before sending')
  await w.shot('voice-review')
  await dialog.getByRole('button', { name: 'Add to draft' }).click()
  await expect.poll(() => w.box().inputValue()).toBe('Review before sending')
  await w.box().fill('')
})

test.each([['/ssh', 'SSH session'], ['/wsl', 'WSL session'], ['/rc', 'Claude Remote Control']])('opens %s and leaves the CLI stopped until confirmed', async (command, title) => {
  await w.send(command)
  const dialog = w.page.getByRole('dialog', { name: title })
  await dialog.waitFor()
  if (command === '/ssh') {
    await dialog.getByLabel('SSH host or alias').fill('-invalid')
    await dialog.getByRole('button', { name: 'Connect' }).click()
    await dialog.getByRole('alert').waitFor()
  }
  expect(await dialog.locator('.xterm').count()).toBe(0)
  await w.shot('session-' + command.slice(1))
  await w.page.keyboard.press('Escape')
  await dialog.waitFor({ state: 'hidden' })
})

test('shows a loading indication while the conversation is pending, then the reply', async () => {
  await w.app.evaluate(() => {
    const test = (globalThis as any).switchboardTest
    const manager = test.manager
    const open = manager.open.bind(manager)
    manager.open = async (id: string) => {
      manager.open = open
      await new Promise(resolve => { test.releaseOpen = resolve })
      return open(id)
    }
  })
  try {
    await w.row('Slow session').click()
    await w.page.getByText('Opening the chat').waitFor()
    await w.shot('session-opening')
  } finally {
    await w.app.evaluate(() => (globalThis as any).switchboardTest.releaseOpen?.())
  }
  await w.page.getByText('Loaded answer', { exact: true }).waitFor()
  expect(await w.page.getByText('Opening the chat').count()).toBe(0)
})

test('an SSH host that does not answer says so, and can be tried again', async () => {
  await w.send('/ssh')
  const dialog = w.page.getByRole('dialog', { name: 'SSH session' })
  await dialog.getByLabel('SSH host or alias').fill('switchboard-test.invalid')
  await dialog.getByRole('button', { name: 'Connect' }).click()
  await dialog.getByText('Session ended with code').waitFor({ timeout: 15_000 })
  await dialog.getByRole('button', { name: 'Reconnect' }).waitFor()
  await w.shot('ssh-failed')
  await w.page.keyboard.press('Escape')
  await dialog.getByRole('button', { name: 'Close' }).last().click({ timeout: 1000 }).catch(() => {})
  await dialog.waitFor({ state: 'hidden' })
})

// Without support for classic controls, Windows calls every control a pane and
// gives the text of a password field as its name.
test('a classic Windows program can be read and used, and its password stays hidden', async () => {
  const program = join(w.dir, 'SeedForm.exe')
  const saved = join(w.dir, 'saved.txt')
  execFileSync(join(process.env['SystemRoot']!, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe'), ['/nologo', '/target:winexe', `/out:${program}`, join(import.meta.dirname, '../fakes/seed-form.cs')], { windowsHide: true })
  const child = spawn(program, [saved])
  try {
    const session = new DesktopSession({ enabled: () => true, approve: async () => true, execute: desktopRequest })
    const read = () => session.read('SeedForm')
    await expect.poll(async () => (await read().catch(() => [])).length, { timeout: 15_000, interval: 300 }).toBeGreaterThan(3)
    const controls = await read()
    expect(JSON.stringify(controls)).not.toMatch(/hunter|Secret/)
    expect(controls.find((c) => c.name === 'Plant name')).toMatchObject({ role: 'ControlType.Edit', edit: true })
    await session.act(controls.find((c) => c.name === 'Plant name')!.ref, 'Rose')
    await session.act((await read()).find((c) => c.name === 'Save plant')!.ref)
    await expect.poll(() => existsSync(saved) && readFileSync(saved, 'utf8')).toBe('Rose')
    // This one stays busy, like a button that opens a question.
    await session.act((await read()).find((c) => c.name === 'Ask first')!.ref)
  } finally {
    child.kill()
  }
}, 60_000)

// Slash commands, long chats, going back, exports, missing folders and the second start.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, renameSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { World } from './world.ts'
import { fence } from './fence.ts'

const w = new World()
const garden = w.project('garden-planner', { 'README.md': '# Garden planner\n', 'a.txt': 'one\n' }, true)
const bakery = w.project('bakery-site')
const lost = w.project('lost-folder')
const dialog = (): Locator => w.page.locator('.dialog-layer')
const heading = (): Promise<string> => w.page.locator('.page-title').first().innerText()
const clipboard = (): Promise<string> => w.page.evaluate(() => navigator.clipboard.readText())
const esc = async (): Promise<void> => {
  await w.page.keyboard.press('Escape')
  await expect.poll(() => dialog().count()).toBe(0)
}

beforeAll(async () => {
  w.chat(garden, 'Plan the beds', [{ role: 'user', text: 'Plan it' }, { role: 'assistant', text: 'Two **beds** in the south.' }])
  w.chat(garden, 'Long story', Array.from({ length: 700 }, (_, n) => ({ role: n % 2 ? 'assistant' as const : 'user' as const, text: `Line ${n} of the story` })))
  w.chat(bakery, 'Old kinds', [
    { role: 'user', text: 'Show all kinds' },
    { role: 'assistant', tool: { name: 'mcp__ccd_session__mark_chapter', input: { title: 'Second part' }, result: 'ok' } },
    { role: 'assistant', tool: { name: 'Artifact', input: { title: 'Price list' }, result: 'Published', structured: { url: 'https://example.com/a/1', title: 'Price list' } } },
    { role: 'assistant', tool: { name: 'WebSearch', input: { query: 'rye bread' }, result: 'Links', structured: { query: 'rye bread', results: [{ content: [{ title: 'Rye', url: 'https://example.com/rye' }] }], durationSeconds: 1 } } },
    { role: 'assistant', tool: { name: 'Bash', input: { command: 'npm test', description: 'Run the tests' }, result: Array.from({ length: 900 }, (_, n) => `out ${n}`).join('\n'), structured: { stdout: Array.from({ length: 900 }, (_, n) => `out ${n}`).join('\n'), stderr: '', interrupted: false } } },
    { role: 'assistant', text: 'All there.\n\n| A | B |\n|---|---|\n| 1 | 2 |' }
  ])
  w.chat(lost, 'Lost chat', [{ role: 'user', text: 'Hi' }, { role: 'assistant', text: 'Hello' }])
  // A long message that waited in the queue stands before the first line that names the folder.
  const late = w.transcript(garden, w.chat(garden, 'Late folder', [{ role: 'user', text: 'Seeds?' }, { role: 'assistant', text: 'Later.' }]))
  w.write(late, `${JSON.stringify({ type: 'queue-operation', operation: 'enqueue', timestamp: new Date().toISOString(), content: 'long '.repeat(60_000) })}\n${readFileSync(late, 'utf8')}`)
  renameSync(lost, `${lost}-moved`)
  await w.start()
  await fence(w)
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

describe('slash commands', () => {
  beforeAll(() => w.open('Plan the beds'))
  const type = async (text: string): Promise<void> => {
    if (!(await w.page.locator('.chat .composer').count())) await w.open('Plan the beds')
    await w.send(text)
  }

  test('L4 L6 L7 L8 screens', async () => {
    for (const [command, title] of [['/permissions', 'Permission rules'], ['/memory', 'Memory'], ['/mcp', 'MCP servers'], ['/plugin', 'Plugins'], ['/skills', 'Plugins'], ['/agents', 'Plugins']] as const) {
      await type(command)
      await expect.poll(heading, { message: command }).toBe(title)
    }
  })

  test('L1 L3 L5 L15 L16 windows', async () => {
    for (const [command, text] of [['/config', 'Settings'], ['/theme', 'Theme'], ['/hooks', 'Hooks'], ['/usage', 'Your usage'], ['/status', 'Claude Code'], ['/help', '/compact'], ['/shortcuts', 'New session']] as const) {
      await type(command)
      await dialog().getByText(text).first().waitFor()
      await esc()
    }
    await type('/resume')
    await dialog().locator('input').fill('Long')
    await w.page.keyboard.press('Enter')
    await expect.poll(() => w.page.locator('.chat').innerText()).toContain('of the story')
    await w.open('Plan the beds')
  })

  test('L9 L10 panes', async () => {
    for (const [command, pane] of [['/diff', 'changes'], ['/tasks', 'tasks'], ['/btw', 'side']] as const) {
      await type(command)
      await w.page.locator(`[data-pane-body="${pane}"]`).waitFor()
    }
    await w.page.locator('.composer textarea').first().click()
    for (let n = 0; n < 3; n++) await w.page.locator('.area .pane-tab button').first().click()
  })

  test('L13 rename, copy and export', async () => {
    await type('/rename South beds')
    await w.row('South beds').waitFor()
    await type('/copy')
    await w.page.getByText('Answer copied').waitFor()
    expect(await clipboard()).toBe('Two **beds** in the south.')
    const file = join(w.dir, 'export.md')
    await w.app.evaluate(({ dialog: d }, to) => void (d.showSaveDialog = (async () => ({ canceled: false, filePath: to })) as never), file)
    await type('/export')
    await expect.poll(() => existsSync(file) && readFileSync(file, 'utf8')).toMatch(/South beds[\s\S]*Plan it[\s\S]*Two \*\*beds\*\*/)
    await type('/rename Plan the beds')
    await w.row('Plan the beds').waitFor()
  })

  test('L12 N4 another folder, during the chat and with /cd', async () => {
    await type(`/add-dir ${bakery}`)
    await w.page.locator('.rail').getByText('bakery-site').waitFor()
    await w.page.locator('.rail').getByRole('button', { name: 'Remove this folder' }).click()
    await expect.poll(() => w.page.locator('.rail').getByText('bakery-site').count()).toBe(0)
    await type(`/cd ${bakery}`)
    await w.page.locator('.chat [title]', { hasText: 'bakery-site' }).first().waitFor()
    await type('/rename In the bakery')
    await w.row('In the bakery').waitFor()
    await w.ask('recall')
    expect(await w.page.locator('.chat .answer').last().innerText()).toContain('Plan it')
  })

  test('L2 L17 L18 a new chat, and what belongs to the terminal', async () => {
    await w.open('Plan the beds')
    await type('/login')
    await w.page.locator('.notice', { hasText: '/login' }).waitFor()
    await type('/vim')
    await w.page.locator('.notice', { hasText: '/vim' }).waitFor()
    for (const close of await w.page.locator('.notice').getByRole('button', { name: /Close|Dismiss/ }).all()) await close.click().catch(() => {})
    await type('/clear')
    await w.page.locator('.greeting').waitFor()
    expect(await w.page.locator('[data-picker="folder"]').innerText()).toContain('garden-planner')
  })
})

describe('chats', () => {
  test('C22 a long chat opens at its end, loads what is earlier, and jumps back', async () => {
    await w.open('Long story')
    await w.page.getByText('Line 699 of the story').waitFor()
    expect(await w.page.getByText('Line 0 of the story', { exact: true }).count()).toBe(0)
    const scroll = (): Promise<void> => w.page.evaluate(() => {
      const box = [...document.querySelectorAll<HTMLElement>('.chat *')].filter((e) => e.scrollHeight > e.clientHeight + 200 && /auto|scroll/.test(getComputedStyle(e).overflowY)).sort((a, b) => b.scrollHeight - a.scrollHeight)[0]
      box?.scrollTo(0, 0)
    })
    await expect.poll(async () => (await scroll(), w.page.getByText('Line 0 of the story', { exact: true }).count()), { timeout: 20_000, interval: 200 }).toBe(1)
    await w.page.getByRole('button', { name: /newest|bottom|latest|end/i }).first().click()
    const gap = () => w.page.locator('.transcript').evaluate(box => box.scrollHeight - box.clientHeight - box.scrollTop)
    await expect.poll(gap).toBeLessThan(2)
    await w.open('Plan the beds')
    await w.open('Long story')
    await w.page.getByText('Line 699 of the story').waitFor()
    await expect.poll(gap).toBeLessThan(2)
    await w.page.locator('.transcript').evaluate(box => {
      box.querySelector<HTMLElement>('.transcript-inner')!.style.paddingTop = '900px'
      box.dispatchEvent(new Event('scroll'))
    })
    await expect.poll(gap).toBeLessThan(2)
  })

  test('V9 V11 V14 V15 V17 older kinds of messages', async () => {
    await w.open('Old kinds')
    const chat = w.page.locator('.chat')
    await chat.locator('.chapter', { hasText: 'Second part' }).waitFor()
    await chat.getByText('Price list').first().waitFor()
    await chat.locator('table').waitFor()
    const folded = chat.locator('button', { hasText: /ran|searched/i }).first()
    await folded.click()
    await w.shot('chat-kinds')
    expect(await chat.innerText()).toMatch(/npm test|Run the tests/)
  })

  test('C21 L11 rewind brings back the files and the message', async () => {
    await w.newChat(garden, 'say Ready.')
    await w.send('edit a.txt two')
    await w.page.locator('.request').getByRole('button', { name: 'Allow once' }).click()
    await w.page.locator('.answer', { hasText: 'I changed' }).waitFor()
    await w.idle()
    expect(readFileSync(join(garden, 'a.txt'), 'utf8')).not.toBe('one\n')
    await w.send('/rewind')
    await dialog().locator('[role="option"]', { hasText: 'edit a.txt' }).click()
    await dialog().locator('.rewind-what').waitFor()
    await w.shot('dialog-rewind')
    await dialog().locator('.button.primary').click()
    await expect.poll(() => dialog().count()).toBe(0)
    await expect.poll(() => w.box().inputValue()).toBe('edit a.txt two')
    await expect.poll(() => w.page.locator('.chat .user').count()).toBe(1)
    await w.box().fill('')
  })

  test('S11 S13 the menu of a row', async () => {
    const menu = async (entry: string): Promise<void> => {
      await w.row('Plan the beds').click({ button: 'right' })
      await w.pick(entry)
    }
    await menu('Mark as unread')
    await w.row('Plan the beds').locator('.status-icon.is-done, .unread, [aria-label*="nread"], [title*="nread"]').first().waitFor({ state: 'attached' })
    await w.row('Plan the beds').click({ button: 'right' })
    await w.page.locator('.menu .menu-item', { hasText: 'Copy' }).first().hover()
    await w.pick('Session ID')
    await expect.poll(clipboard).toMatch(/^[0-9a-f-]{36}$/)
  })

  test('N12 a chat goes on when its folder is named late in its file', async () => {
    await w.open('Late folder')
    await w.ask('say Found it.')
    await w.page.locator('.answer', { hasText: 'Found it.' }).waitFor()
    await w.page.locator('.rail-row', { hasText: 'garden' }).first().waitFor()
  })

  test('N12 a chat whose folder is gone says so and can go on elsewhere', async () => {
    await w.open('Lost chat')
    await w.shot('chat-lost')
    await w.send('say Still here')
    await w.page.locator('.chat', { hasText: /folder/i }).waitFor()
    expect(await w.page.locator('.chat').innerText()).toMatch(/lost-folder/)
    await w.shot('chat-lost-sent')
  })
})

test('N3 a chat without a folder gets one of its own', async () => {
  await w.page.keyboard.press('Control+n')
  await w.page.locator('[data-picker="folder"]').click()
  await w.pick('Start from scratch')
  await w.send('edit first.txt Hello')
  await w.page.locator('.request').getByRole('button', { name: 'Allow once' }).click()
  await w.page.locator('.answer', { hasText: 'I changed' }).waitFor()
  await w.idle()
  await w.page.locator('.rail').getByText('Scratch folder').waitFor()
})

test('N11 a chat that waits for me is listed on the new-session screen', async () => {
  await w.newChat(garden, 'say Ready.')
  await w.send('question')
  await w.page.locator('.request').waitFor()
  await w.page.keyboard.press('Control+n')
  await w.page.locator('.waiting-row', { hasText: 'Waiting' }).first().click()
  await w.page.locator('.request').waitFor()
})

test('S18 the sidebar gets wider and stays so', async () => {
  const width = async (): Promise<number> => (await w.page.locator('.sidebar').boundingBox())!.width
  const before = await width()
  const edge = (await w.page.locator('.sidebar-edge').boundingBox())!
  await w.page.mouse.move(edge.x + 1, 400)
  await w.page.mouse.down()
  await w.page.mouse.move(edge.x + 61, 400, { steps: 4 })
  await w.page.mouse.up()
  await expect.poll(width).toBeCloseTo(before + 60, -1)
})

test('W8 a second start brings up the first window and ends', async () => {
  const code = await new Promise<number | null>((done) => {
    const again = spawn(createRequire(import.meta.url)('electron') as unknown as string, [process.env['APP'] ?? '.', '--test-mode'], {
      windowsHide: true, stdio: 'ignore',
      env: { ...process.env, SWITCHBOARD_HOME: w.home, SWITCHBOARD_CLAUDE_HOME: w.claude, SWITCHBOARD_DATA: w.data, SWITCHBOARD_LOCALAPPDATA: w.local, SWITCHBOARD_OFFSCREEN: '1' }
    })
    again.once('exit', done)
    setTimeout(() => again.kill(), 15_000)
  })
  expect(code).toBe(0)
  expect(await w.app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length)).toBe(1)
})

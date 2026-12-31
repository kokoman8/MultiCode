// From Claude to ChatGPT and back: only by hand, and only after I have read what goes out.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { World } from './world.ts'
import { fence } from './fence.ts'

const w = new World()
const stateFile = join(w.claude, 'fake-codex.json')
const threadsFile = join(w.claude, 'fake-codex-threads.json')
/** Everything the stand-in for Codex was ever told, in order. */
const heard = (): string[] => (existsSync(threadsFile) ? Object.values(w.json<Record<string, { heard: string[] }>>(threadsFile)).flatMap((t) => t.heard) : [])
let folder = ''

const provider = () => w.page.locator('.chat [data-picker="provider"]')
const dialog = () => w.page.locator('.dialog-layer')
const button = (name: string | RegExp) => dialog().getByRole('button', { name })
const lastAnswer = (): Promise<string> => w.page.locator('.chat .answer').last().innerText()
/** The whole chat as text, also the parts that are scrolled away. */
const wholeChat = (): Promise<string> => w.page.locator('.chat').evaluate((e) => (e.textContent ?? '').replace(/\s+/g, ' '))
const divider = (text: string) => w.page.locator('.chat').getByText(text)
/** Closes an open menu with a click beside it. */
const beside = (): Promise<void> => w.page.mouse.click(300, 600)
/** Clicks Send in the dialog and waits for the end of the first answer. */
const sendTo = async (company: string): Promise<void> => {
  const before = await w.page.locator('.chat .answer').count()
  await button(`Send to ${company}`).click()
  await dialog().waitFor({ state: 'detached' })
  await w.page.waitForFunction((n) => document.querySelectorAll('.chat .answer').length > n, before)
  await w.idle()
}
const moveTo = async (name: 'ChatGPT' | 'Claude'): Promise<void> => {
  await provider().click()
  await w.pick(name)
  await dialog().getByText(`Go on with ${name}`).first().waitFor()
  await dialog().locator('.handoff-text').waitFor()
}
const edited = async (): Promise<string> => {
  await dialog().getByText('Edit', { exact: true }).click()
  return dialog().getByLabel('Handoff message').inputValue()
}

beforeAll(async () => {
  folder = w.project('bird-log', { 'notes.txt': 'first line\nsecond line\n', 'README.md': '# Bird log\n' }, true)
  await w.start()
  await fence(w)
  await w.newChat(folder, 'say We count the birds at the feeder.')
  await w.send('edit notes.txt')
  await w.page.getByRole('button', { name: 'Allow once' }).click()
  await w.idle()
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

describe('to ChatGPT', () => {
  test('X3 X10 the picker shows both, and what is left of each', async () => {
    expect(await provider().innerText()).toBe('Claude')
    await provider().click()
    const menu = w.page.locator('.menu')
    expect((await menu.innerText()).replace(/\s+/g, ' ')).toMatch(/Claude.*first@example\.com.*29% left.*ChatGPT.*Through Codex · Plus.*60% left/)
    await w.shot('handoff-picker')
    await beside()
  })

  test('X7 the message is shown first, and nothing is sent when I stay', async () => {
    await moveTo('ChatGPT')
    await w.shot('handoff-dialog')
    const text = await dialog().innerText()
    expect(text).toContain('It goes to OpenAI')
    expect(text).toContain('We count the birds at the feeder.')
    expect(text).toMatch(/notes\.txt \(modified, \+1 −1\)/)
    expect(text).toContain('names 1 file')
    expect(heard()).toEqual([])
    await button('Stay with Claude').click()
    await dialog().waitFor({ state: 'detached' })
    expect(await provider().innerText()).toBe('Claude')
    expect(heard()).toEqual([])
  })

  test('X7 X8 I change it, and exactly that text goes out', async () => {
    await moveTo('ChatGPT')
    const text = await edited()
    expect(text).toMatch(/^You are taking over a coding chat that Claude worked on until now/)
    const mine = `${text.replace('We count the birds at the feeder.', 'We count birds.')}\n\nOne more thing: the feeder is red.`
    await dialog().getByLabel('Handoff message').fill(mine)
    await dialog().getByText('Changed by you').waitFor()
    await sendTo('OpenAI')
    await divider('Continues with ChatGPT · GPT-6.3 Astra').waitFor()
    expect(heard()).toEqual([mine])
    expect(await provider().innerText()).toBe('ChatGPT')
    expect(await w.page.locator('.chat .user-from').last().innerText()).toBe('Handoff')
    await w.shot('handoff-done')
  })
})

describe('a chat with ChatGPT', () => {
  test('X5 answers and thinking come in as with Claude', async () => {
    await w.ask('say The feeder is **empty**.')
    expect(await w.page.locator('.chat .answer').last().locator('strong').innerText()).toBe('empty')
    await w.ask('think Which bird came first?')
    expect(await lastAnswer()).toContain('Thought about it.')
  })

  test('X5 X6 an edit waits for my approval and shows its change', async () => {
    await w.send('edit notes.txt')
    await w.page.getByRole('button', { name: 'Allow once' }).waitFor()
    await w.shot('handoff-approval')
    const card = await w.page.locator('.request').innerText()
    expect(readFileSync(join(folder, 'notes.txt'), 'utf8')).not.toContain('(codex)')
    await w.page.getByRole('button', { name: 'Allow once' }).click()
    await w.idle()
    expect(readFileSync(join(folder, 'notes.txt'), 'utf8')).toBe('first line (changed) (codex)\nsecond line\n')
    expect(await lastAnswer()).toContain('I changed notes.txt')
    // I have to see what I approve: which file, and which lines.
    expect(card).toContain('notes.txt')
    expect(card).toContain('first line (changed) (codex)')
  })

  test('X6 a command I deny does not run, and a plain no ends the turn', async () => {
    await w.send('run remove-everything')
    const card = w.page.locator('.request')
    await card.waitFor()
    expect(await card.innerText()).toContain('remove-everything')
    await card.getByRole('button', { name: 'Deny' }).click()
    await card.getByRole('button', { name: 'Deny' }).click()
    await w.idle()
    expect(await w.page.locator('.chat').innerText()).toMatch(/remove-everything\s*denied/)
    expect(await w.page.locator('.chat').innerText()).not.toContain('The command ran')
  })

  test('X12 a correction reaches it while it works', async () => {
    await w.send('edit notes.txt')
    const card = w.page.locator('.request')
    await card.waitFor()
    await w.send('Leave the notes alone')
    await w.page.locator('.chat .user', { hasText: 'Leave the notes alone' }).waitFor()
    await card.getByRole('button', { name: 'Deny' }).click()
    await card.getByLabel('What to do instead').fill('Read them only')
    await card.getByRole('button', { name: 'Deny and tell' }).click()
    await w.page.locator('.chat .answer', { hasText: 'Fine, no change.' }).waitFor()
    await w.idle()
    expect(await lastAnswer()).toContain('Fine, no change. Leave the notes alone Read them only')
    expect(readFileSync(join(folder, 'notes.txt'), 'utf8')).toBe('first line (changed) (codex)\nsecond line\n')
  })

  test('X12 Stop stops it, and the chat goes on', async () => {
    await w.send('slow 20')
    await w.page.locator('.chat .icon-button.stop').click()
    await w.idle()
    expect(await w.page.locator('.chat').innerText()).not.toContain('The slow work is done.')
    await w.ask('say Still here.')
    expect(await lastAnswer()).toContain('Still here.')
  })

  test('X4 X6 model, effort and mode go to Codex', async () => {
    await w.page.locator('.chat [data-picker="model"]').click()
    await w.shot('handoff-models')
    await w.pick('GPT-6 Luna')
    await w.page.keyboard.press('Control+Shift+e')
    await w.pick('Low')
    await expect.poll(async () => (await w.page.locator('.chat [data-picker="model"]').innerText()).replace(/\s+/g, ' ')).toBe('GPT-6 Luna Low')
    await w.page.locator('.chat [data-picker="mode"]').click()
    await w.pick('Plan')
    await w.ask('settings')
    expect(await lastAnswer()).toMatch(/model=gpt-6-luna effort=low .*sandbox=readOnly/)
    await w.page.locator('.chat [data-picker="mode"]').click()
    await w.pick('Manual')
  })

  test('X11 what only Claude can do says so', async () => {
    await w.page.locator('.chat [data-picker="model"]').click()
    expect(await w.page.locator('.menu').innerText()).not.toContain('Ultracode')
    await beside()
    await w.page.keyboard.press('Control+;')
    const pane = w.page.locator('[data-pane-body="side"]')
    await pane.waitFor()
    await w.page.waitForTimeout(400)
    await w.shot('handoff-side-chat')
    const text = await pane.innerText()
    await w.page.keyboard.press('Control+\\')
    // Otherwise my question would go to Claude, which does not know what ChatGPT did here.
    expect(text).toMatch(/not available with ChatGPT/i)
  })
})

describe('back to Claude', () => {
  test('X7 X8 Claude gets only what is new to it, and the history stays one', async () => {
    await moveTo('Claude')
    expect(await dialog().innerText()).toContain('It goes to Anthropic')
    expect(await dialog().innerText()).toContain('Claude took part earlier and still knows its own part.')
    const text = await edited()
    expect(text).toContain('The feeder is **empty**.')
    expect(text).not.toContain('We count the birds')
    await sendTo('Anthropic')
    await w.ask('recall')
    expect(await lastAnswer()).toMatch(/You wrote before: say We count the birds at the feeder\. \| edit notes\.txt/)
    const all = await wholeChat()
    const order = ['We count the birds at the feeder.', 'Continues with ChatGPT · GPT-6.3 Astra', 'The feeder is empty.', 'Still here.', 'Continues with Claude'].map((t) => all.indexOf(t))
    expect(order.every((at, n) => at >= 0 && at > (order[n - 1] ?? -1)), `${order}`).toBe(true)
  })

  test('X8 the whole history is there after a restart', async () => {
    await w.app.close()
    await w.start()
    await fence(w)
    await w.open('We count the birds')
    await w.page.locator('.chat .answer').first().waitFor()
    const all = await wholeChat()
    for (const text of ['Continues with ChatGPT · GPT-6.3 Astra', 'The feeder is empty.', 'Still here.', 'Continues with Claude']) expect(all).toContain(text)
    expect(await provider().innerText()).toBe('Claude')
  })

  test('X9 at the limit of Claude the chat stays with Claude', async () => {
    const before = heard().length
    await w.ask('limit')
    await w.shot('handoff-limit')
    expect(await provider().innerText()).toBe('Claude')
    expect(heard().length).toBe(before)
    expect(await w.page.locator('.dialog-layer').count()).toBe(0)
  })
})

describe('without Codex', () => {
  test('X3 not signed in: the picker names the command, and it works after a new check', async () => {
    // The notice about the limit lies over the button.
    for (const close of await w.page.locator('.notice').getByRole('button', { name: 'Close' }).all()) await close.click()
    w.write(stateFile, JSON.stringify({ signedOut: true }))
    await w.page.keyboard.press('Control+,')
    await dialog().getByRole('button', { name: 'ChatGPT' }).click()
    // Limits and login are read again from the usage page.
    await dialog().getByRole('button', { name: 'Usage' }).click()
    await dialog().getByRole('button', { name: 'Refresh' }).click()
    await dialog().getByText('Codex is not signed in').waitFor()
    await w.page.keyboard.press('Escape')
    await provider().click()
    expect(await w.page.locator('.menu').innerText()).toContain('Sign in with “codex login” first')
    await beside()
    w.write(stateFile, '{}')
    await w.page.keyboard.press('Control+,')
    await dialog().getByRole('button', { name: 'ChatGPT' }).click()
    await w.shot('settings-chatgpt-signed-out')
    await dialog().getByRole('button', { name: /check again/i }).click()
    await dialog().getByText('Codex 9.9.9').waitFor()
    await w.page.keyboard.press('Escape')
  })
})

// Import from Claude, with an invented copy of the Claude app's folders. The original stays as it is.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { fingerprint, levelDbLog } from '../unit/original.ts'
import { World } from './world.ts'
import { fence } from './fence.ts'

const HOUR = 3_600_000
const START = Date.now() - 20 * 24 * HOUR
const w = new World()
const original = join(w.local, 'Claude-Data', 'claude_one')
const records = join(original, 'claude-code-sessions', 'account', 'org')
const loose = join(original, 'scratch-workspaces', 'chat-4')
const copies = join(w.dir, 'copies')
const garden = w.project('garden-planner', undefined, true)
const id = (n: number): string => `0000000${n}-1111-4222-8333-444444444444`

const record = (n: number, title: string, more: Record<string, unknown> = {}): void =>
  w.write(join(records, `local_${n}.json`), JSON.stringify({ sessionId: `local_${n}`, cliSessionId: id(n), title, cwd: garden, createdAt: START + n * HOUR, lastActivityAt: START + n * HOUR + 8000, isArchived: false, ...more }))
const talk = (n: number, cwd = garden): void => void w.chat(cwd, `Terminal title ${n}`, [{ role: 'user', text: `Question ${n}` }, { role: 'assistant', text: `Answer ${n}` }], { id: id(n), at: START + n * HOUR })

/** Everything the import could touch over there: the app's own folder and all conversations. */
const everything = (): Record<string, string> => ({ ...fingerprint(original), ...fingerprint(join(w.claude, 'projects')) })
const transcriptOf = (n: number, cwd = garden): string => readFileSync(w.transcript(cwd, id(n)), 'utf8')

const page = () => w.page.locator('.page')
const line = (title: string) => page().locator('.chat-line').filter({ hasText: title })
const box = (title: string) => page().getByRole('checkbox', { name: title, exact: true })
const run = () => page().getByRole('button', { name: /^Import \d+ chats?$/ })
const openPage = async (): Promise<void> => {
  await w.page.locator('.sidebar').getByRole('button', { name: 'More', exact: true }).click()
  await w.pick('Import from Claude')
  await run().waitFor()
}
const lastAnswer = (): Promise<string> => w.page.locator('.chat .answer').last().innerText()
let before: Record<string, string>
let said = ''

beforeAll(async () => {
  record(1, 'Plan the beds', { model: 'opus', effort: 'high', permissionMode: 'acceptEdits', isStarred: true })
  record(2, 'Old idea', { isArchived: true })
  record(3, 'Count the seeds')
  record(4, 'Loose thoughts', { cwd: loose })
  record(5, 'Lost chat')
  record(6, 'Open over there')
  w.write(join(records, 'local_7.json'), '{ "sessionId": "local_7", "titl')
  for (const n of [1, 2, 3, 6]) talk(n)
  talk(4, loose)
  w.write(join(loose, 'notes.txt'), 'first line\n')
  w.write(join(w.claude, 'projects', garden.replace(/[^a-zA-Z0-9]/g, '-'), 'memory', 'soil.md'), 'The soil is heavy.\n')
  mkdirSync(join(original, 'Local Storage', 'leveldb'), { recursive: true })
  writeFileSync(join(original, 'Local Storage', 'leveldb', '000003.log'), levelDbLog([
    ['LSS-dframe-group-scopes', JSON.stringify({ value: { mine: { groups: [{ id: 'g1', name: 'Zahrada – květen' }, { id: 'g2', name: 'Empty' }], assignments: { 'code:local_1': 'g1', 'code:local_3': 'g1' } } } })],
    ['LSS-starred-local-code-sessions', JSON.stringify({ value: ['code:local_3'] })]
  ]))
  // The Claude app has this one open right now: a running process says so.
  w.write(join(w.claude, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: id(6), entrypoint: 'claude-desktop', startedAt: START }))
  before = everything()
  await w.start()
  await fence(w)
  await openPage()
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

describe('before the import', () => {
  test('I1 I4 shows what is there, by group, and what is shared already', async () => {
    await w.shot('import-preview')
    const text = (await page().innerText()).replace(/\s+/g, ' ')
    expect(text).toContain('Claude app: 6 chats')
    expect(text).toMatch(/5 transcripts and 1 memory file are in the folder that Claude Code itself uses/)
    expect(text).toContain('Zahrada – květen (2)')
    expect(text).not.toContain('Empty (')
    expect(await run().innerText()).toBe('Import 5 chats')
    expect((await line('Plan the beds').innerText()).replace(/\s+/g, ' ')).toMatch(/pinned.*Accept edits.*garden-planner/)
    expect(await line('Old idea').innerText()).toContain('archived')
    expect(await line('Loose thoughts').innerText()).toContain('Scratch')
  })

  test('I7 marks the chat that is open in the Claude app', async () => {
    expect(await line('Open over there').innerText()).toContain('open there')
    expect(await line('Count the seeds').innerText()).not.toContain('open there')
  })

  test('I9 says what cannot be brought over, and why', async () => {
    expect(await line('Lost chat').innerText()).toContain('Its conversation file is gone')
    expect(await box('Lost chat').isDisabled()).toBe(true)
    await page().getByText('1 thing cannot be transferred').click()
    expect(await page().locator('.problems').innerText()).toContain('damaged')
  })

  test('I4 I choose single chats or a whole group', async () => {
    await box('Old idea').click()
    expect(await run().innerText()).toBe('Import 4 chats')
    await box('Select Zahrada – květen').click()
    expect(await run().innerText()).toBe('Import 2 chats')
    expect(await box('Plan the beds').getAttribute('aria-checked')).toBe('false')
    // A click on the row works too.
    await line('Plan the beds').getByText('Plan the beds').click()
    expect(await box('Plan the beds').getAttribute('aria-checked')).toBe('true')
    expect(await box('Select Zahrada – květen').getAttribute('aria-checked')).toBe('mixed')
    await box('Select Zahrada – květen').click()
    await box('Old idea').click()
    expect(await run().innerText()).toBe('Import 5 chats')
  })

  test('nothing was changed by looking', () => {
    expect(everything()).toEqual(before)
    expect(existsSync(join(w.data, 'chats.json')) ? Object.keys(w.json(join(w.data, 'chats.json')).entries) : []).toEqual([])
  })
})

describe('the import', () => {
  test('I2 I3 I6 I8 brings titles, groups, pins and files, and leaves the original alone', async () => {
    await w.app.evaluate(({ dialog }, to) => {
      dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [to] })) as never
    }, copies)
    await page().getByRole('button', { name: 'Choose folder' }).click()
    await page().getByText(copies).waitFor()
    await run().click()
    await page().getByText('Done').waitFor()
    await w.shot('import-done')
    const text = (await page().innerText()).replace(/\s+/g, ' ')
    expect(text).toMatch(/5 chats added, 0 updated, 0 unchanged\. The Claude app still has all of them\./)
    expect(text).toContain(`Loose thoughts: 1 file to ${join(copies, 'Loose thoughts')}`)
    expect(everything()).toEqual(before)
    const sidebar = async (): Promise<string> => (await w.page.locator('.sidebar').innerText()).replace(/\s+/g, ' ')
    await expect.poll(sidebar).toMatch(/Pinned.*Zahrada – květen/)
    const side = await sidebar()
    for (const title of ['Plan the beds', 'Count the seeds', 'Loose thoughts', 'Open over there']) expect(side).toContain(title)
    expect(side).not.toContain('Old idea')
    expect(side).not.toContain('Terminal title')
  })

  test('I9 the report can be saved', async () => {
    const file = join(w.dir, 'report.txt')
    await w.app.evaluate(({ dialog }, to) => {
      dialog.showSaveDialog = (async () => ({ canceled: false, filePath: to })) as never
    }, file)
    await page().getByRole('button', { name: 'Save report' }).click()
    await w.page.locator('.notice', { hasText: 'Saved as report.txt' }).waitFor()
    const text = readFileSync(file, 'utf8')
    expect(text).toContain('5 added, 0 updated, 0 unchanged')
    expect(text).toMatch(/Not transferred:\r\n- One chat record: .*damaged/)
    expect(text).toContain('- Loose thoughts: 1 files to')
  })

  test('I9 the report also names the chats that could not even be chosen', async () => {
    expect(readFileSync(join(w.dir, 'report.txt'), 'utf8')).toMatch(/- Lost chat: Its conversation file is gone/)
  })

  test('I5 a second time adds nothing', async () => {
    // The app writes its own list a moment later.
    const saved = (): string => (existsSync(join(w.data, 'chats.json')) ? JSON.stringify(w.json(join(w.data, 'chats.json'))) : '')
    await expect.poll(saved).toContain('Plan the beds')
    const chats = saved()
    const rows = await w.page.locator('.session').count()
    await page().getByRole('button', { name: 'Import more' }).click()
    await run().waitFor()
    expect(await run().isDisabled()).toBe(true)
    await w.shot('import-again')
    said = await page().innerText()
    const all = page().getByRole('radio', { name: /^All/ })
    if (await all.count()) await all.click()
    expect(await line('Plan the beds').innerText()).toContain('here already')
    await box('Select Zahrada – květen').click()
    await box('Select all without a group').click()
    expect(await run().innerText()).toBe('Import 5 chats')
    await run().click()
    await expect.poll(async () => (await page().innerText()).replace(/\s+/g, ' ')).toContain('0 chats added, 0 updated, 5 unchanged')
    expect(await w.page.locator('.session').count()).toBe(rows)
    await w.page.waitForTimeout(600)
    expect(saved()).toBe(chats)
    expect(readdirSync(copies)).toEqual(['Loose thoughts'])
    expect(everything()).toEqual(before)
  })

  test('I5 says that everything is here, although one chat can never come', () => {
    expect(said).toContain('Everything is here already')
    expect(said).not.toContain('New (1)')
  })
})

describe('imported chats', () => {
  test('I6 go on as a copy, so the Claude app keeps its own', async () => {
    const own = transcriptOf(1)
    await w.open('Plan the beds')
    await w.page.locator('.chat .answer', { hasText: 'Answer 1' }).waitFor()
    await expect.poll(async () => (await w.page.locator('.under').innerText()).replace(/\s+/g, ' ')).toMatch(/Accept edits.*Opus 5\.6 High/)
    await w.ask('recall')
    expect(await lastAnswer()).toContain('You wrote before: Question 1')
    expect(transcriptOf(1)).toBe(own)
    expect(await w.page.locator('.session', { hasText: 'Plan the beds' }).count()).toBe(1)
    // The chat goes on in the copy it has now, and stays one chat after a restart.
    await w.ask('say Goes on.')
    await w.app.close()
    await w.start()
    await fence(w)
    expect(await w.page.locator('.session', { hasText: 'Plan the beds' }).count()).toBe(1)
    await w.open('Plan the beds')
    await w.page.locator('.chat .answer', { hasText: 'Goes on.' }).waitFor()
    expect(await w.page.locator('.chat').evaluate((e) => e.textContent)).toContain('Answer 1')
    expect(transcriptOf(1)).toBe(own)
  })

  test('I8 a chat without a project goes on in the folder with its copied files', async () => {
    await w.open('Loose thoughts')
    await w.page.locator('.chat .answer', { hasText: 'Answer 4' }).waitFor()
    await w.ask('recall')
    expect(await lastAnswer()).toContain('You wrote before: Question 4')
    await w.send('edit notes.txt')
    await w.page.getByRole('button', { name: 'Allow once' }).click()
    await w.idle()
    expect(readFileSync(join(copies, 'Loose thoughts', 'notes.txt'), 'utf8')).toBe('first line (changed)\n')
    expect(readFileSync(join(loose, 'notes.txt'), 'utf8')).toBe('first line\n')
  })

  test('I7 also the one that is open over there right now', async () => {
    const own = transcriptOf(6)
    await w.open('Open over there')
    await w.page.locator('.chat .answer', { hasText: 'Answer 6' }).waitFor()
    await w.ask('recall')
    expect(await lastAnswer()).toContain('You wrote before: Question 6')
    expect(transcriptOf(6)).toBe(own)
  })

  test('nothing in the Claude app was ever changed', () => {
    const now = everything()
    expect(Object.fromEntries(Object.keys(before).map((path) => [path, now[path]]))).toEqual(before)
  })
})

test('a chat that is open in a terminal waits, or goes on in a copy', async () => {
  const own = w.chat(garden, 'Open in a terminal', [{ role: 'user', text: 'Question 9' }, { role: 'assistant', text: 'Answer 9' }], { id: id(9), at: Date.now() - HOUR })
  w.write(join(w.claude, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: own, entrypoint: 'cli', startedAt: START }))
  // The list is read again when I come back to the window after a while.
  await w.app.evaluate(({ app }) => {
    const real = Date.now
    Date.now = () => real() + 60_000
    app.emit('browser-window-focus')
    Date.now = real
  })
  await w.row('Open in a terminal').waitFor()
  await w.open('Open in a terminal')
  const note = w.page.locator('.locked')
  await note.waitFor()
  await w.shot('chat-open-elsewhere')
  expect(await note.innerText()).toContain('This chat is open in a terminal')
  const text = transcriptOf(9)
  await note.getByRole('button', { name: 'Go on in a copy' }).click()
  await w.page.locator('.chat-title', { hasText: '(fork)' }).waitFor()
  await w.ask('recall')
  expect(await lastAnswer()).toContain('You wrote before: Question 9')
  expect(transcriptOf(9)).toBe(text)
  // The terminal is closed: the chat itself can go on.
  w.write(join(w.claude, 'sessions', `${process.pid}.json`), '{}')
  await w.page.locator('.session', { hasText: /^Open in a terminal$/ }).first().click()
  await note.getByRole('button', { name: 'Check again' }).click()
  await note.waitFor({ state: 'detached' })
  await w.page.waitForTimeout(500)
  await w.send('say Back here.')
  await w.page.locator('.chat .answer', { hasText: 'Back here.' }).waitFor()
  await w.idle()
  // The chat was read again in between; my message must not get lost in it.
  expect(await w.page.locator('.chat .user-text').allInnerTexts()).toEqual(['Question 9', 'say Back here.'])
})

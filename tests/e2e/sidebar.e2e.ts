// The list of chats: finding, naming, sorting, grouping, archiving, deleting,
// split view and extra windows.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { World } from './world.ts'

const w = new World()
const ids: Record<string, string> = {}
let garden = ''
let photos = ''
const titles = (): Promise<string[]> => w.page.locator('.session .session-title').allInnerTexts()
const sections = (): Promise<string[]> => w.page.locator('.section-head > button:first-child').allInnerTexts()
const chatNotes = () => w.json<{ entries: Record<string, { pinned?: boolean; group?: string; archived?: boolean; title?: string }>; groups: { id: string; name: string }[] }>(join(w.data, 'chats.json'))

beforeAll(async () => {
  garden = w.project('garden-planner', undefined, true)
  photos = w.project('photo-sorter')
  const now = Date.now()
  const long = Array.from({ length: 80 }, (_, n) => [{ role: 'user' as const, text: `Question number ${n} about soil` }, { role: 'assistant' as const, text: `Answer number ${n}. ${n === 12 ? 'The word rhubarb appears only here.' : 'Nothing special.'}\n\n${'Some more text to read. '.repeat(20)}` }]).flat()
  ids['long'] = w.chat(garden, 'Soil questions', long, { at: now - 5 * 3_600_000 })
  ids['beds'] = w.chat(garden, 'Plan the raised beds', [{ role: 'user', text: 'How deep?' }, { role: 'assistant', text: 'About 30 cm.' }], { at: now - 1 * 3_600_000 })
  ids['photos'] = w.chat(photos, 'Sort photos by place', [{ role: 'user', text: 'Sort them' }, { role: 'assistant', text: 'Done.' }], { at: now - 30 * 3_600_000 })
  ids['old'] = w.chat(photos, 'Another old chat', [{ role: 'user', text: 'Old' }, { role: 'assistant', text: 'Yes.' }], { at: now - 300 * 3_600_000 })
  await w.start()
  await w.row('Soil questions').waitFor()
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

test('past chats of the CLI are listed, newest first', async () => {
  expect(await titles()).toEqual(['Plan the raised beds', 'Soil questions', 'Sort photos by place', 'Another old chat'])
})

test('group by project and by date, sort by name', async () => {
  await w.page.locator('.section-head').first().hover()
  await w.page.getByRole('button', { name: 'Group, sort and filter' }).first().click()
  await w.shot('menu-list')
  await w.pick('Project', 0)
  expect(await sections()).toEqual(['garden-planner', 'photo-sorter'])
  await w.pick('Name')
  expect(await titles()).toEqual(['Plan the raised beds', 'Soil questions', 'Another old chat', 'Sort photos by place'])
  await w.pick('Date')
  expect((await sections()).length).toBeGreaterThan(1)
  await w.pick('My groups')
  await w.pick('Last activity')
  await w.page.keyboard.press('Escape')
})

test('search finds titles and message text and jumps to the message', async () => {
  await w.page.keyboard.press('Control+k')
  await w.page.locator('.palette input').fill('rhubarb')
  await w.page.locator('.palette-row', { hasText: 'Soil questions' }).waitFor()
  await w.shot('search')
  await w.page.keyboard.press('Enter')
  await w.page.locator('.block', { hasText: 'rhubarb' }).waitFor()
  await w.page.waitForFunction(() => {
    const row = [...document.querySelectorAll('.block')].find((b) => b.textContent!.includes('rhubarb'))!.getBoundingClientRect()
    return row.top > 40 && row.bottom < innerHeight - 60
  })
  await w.page.keyboard.press('Control+k')
  await w.page.locator('.palette input').fill('photos place')
  await w.page.locator('.palette-row.at', { hasText: 'Sort photos by place' }).waitFor()
  await w.page.keyboard.press('Escape')
})

test('rename, also from the header', async () => {
  await w.row('Another old chat').click({ button: 'right' })
  await w.shot('menu-chat')
  await w.pick('Rename')
  await w.page.locator('.session input').fill('A better name')
  await w.page.keyboard.press('Enter')
  await w.row('A better name').waitFor()
  await w.open('A better name')
  await w.page.locator('.bar .chat-title').click()
  await w.page.locator('input.chat-title').fill('The best name')
  await w.page.keyboard.press('Enter')
  await w.row('The best name').waitFor()
  await expect.poll(() => readFileSync(w.transcript(photos, ids['old']!), 'utf8')).toContain('The best name')
})

test('pin and groups', async () => {
  await w.row('Sort photos').click({ button: 'right' })
  await w.pick('Pin')
  await expect.poll(sections).toEqual(['Pinned', 'Recents'])
  await w.row('Soil questions').click({ button: 'right' })
  await w.pick('Group')
  await w.pick('New group')
  await w.page.locator('.dialog input').fill('Outdoors')
  await w.page.keyboard.press('Enter')
  await expect.poll(sections).toEqual(['Pinned', 'Outdoors', 'Recents'])
  await expect.poll(() => chatNotes().entries[ids['long']!]?.group).toBeTruthy()
  const group = chatNotes().groups[0]!
  await w.row('Plan the raised beds').dragTo(w.page.locator('.section', { hasText: 'Outdoors' }).locator('.section-head'))
  await expect.poll(() => chatNotes().entries[ids['beds']!]?.group).toBe(group.id)
  await w.shot('sidebar-groups')
  await w.page.locator('.section-head', { hasText: 'Outdoors' }).locator('button').first().click()
  await expect.poll(titles).toEqual(['Sort photos by place', 'The best name'])
  await w.page.locator('.section-head', { hasText: 'Outdoors' }).locator('button').first().click()
  await w.page.locator('.section-head', { hasText: 'Outdoors' }).click({ button: 'right' })
  await w.pick('Rename group')
  await w.page.locator('.dialog input').fill('Garden')
  await w.page.keyboard.press('Enter')
  await expect.poll(sections).toEqual(['Pinned', 'Garden', 'Recents'])
  await w.page.locator('.section-head', { hasText: 'Garden' }).click({ button: 'right' })
  await w.pick('Remove group')
  await w.page.locator('.dialog').getByRole('button', { name: 'Remove group' }).click()
  await expect.poll(sections).toEqual(['Pinned', 'Recents'])
  expect((await titles()).length).toBe(4)
})

test('archive, show archived, unarchive', async () => {
  await w.row('The best name').click({ button: 'right' })
  await w.pick('Archive')
  await expect.poll(async () => (await titles()).includes('The best name')).toBe(false)
  await expect.poll(() => chatNotes().entries[ids['old']!]?.archived).toBe(true)
  await w.page.getByRole('button', { name: 'More', exact: true }).click()
  await w.pick('Archived chats')
  await w.page.locator('.page').getByText('The best name').waitFor()
  await w.shot('page-archived')
  await w.page.locator('.section-head').first().hover()
  await w.page.getByRole('button', { name: 'Group, sort and filter' }).first().click()
  await w.pick('Show archived')
  await w.page.keyboard.press('Escape')
  await w.row('The best name').click({ button: 'right' })
  await w.pick('Unarchive')
  await expect.poll(() => chatNotes().entries[ids['old']!]?.archived ?? false).toBe(false)
})

test('fork makes a new chat below the first and leaves the first alone', async () => {
  const before = readFileSync(w.transcript(garden, ids['beds']!), 'utf8')
  await w.row('Plan the raised beds').click({ button: 'right' })
  await w.pick('Fork')
  await expect.poll(async () => (await titles()).filter((t) => t.includes('Plan the raised beds')).length).toBe(2)
  await w.page.getByText('About 30 cm.').first().waitFor()
  await w.ask('recall')
  expect(await w.page.locator('.answer').last().innerText()).toContain('How deep?')
  expect(readFileSync(w.transcript(garden, ids['beds']!), 'utf8')).toBe(before)
})

test('split view with Alt+click, and closing one side', async () => {
  await w.open('Sort photos by place')
  await w.row('Soil questions').click({ modifiers: ['Alt'] })
  await expect.poll(() => w.page.locator('.split').count()).toBe(2)
  await w.shot('split')
  await w.page.keyboard.press('Control+Alt+w')
  await expect.poll(() => w.page.locator('.split').count()).toBe(1)
  expect(await w.page.locator('.bar .chat-title').innerText()).toBe('Sort photos by place')
})

test('Ctrl+click opens a window of its own', async () => {
  const [second] = await Promise.all([w.app.waitForEvent('window'), w.row('Soil questions').click({ modifiers: ['Control'] })])
  w.watch(second)
  await second.waitForSelector('.chat .composer')
  expect(await second.locator('.sidebar').count()).toBe(0)
  await w.send('say from the second window', second)
  await second.locator('.answer', { hasText: 'from the second window' }).waitFor()
  await w.idle(second)
  await w.shot('window-chat', second)
  await second.close()
})

test('next and previous chat with the keyboard', async () => {
  await w.open('Sort photos by place')
  await w.page.keyboard.press('Control+Tab')
  const second = await w.page.locator('.bar .chat-title').innerText()
  expect(second).not.toBe('Sort photos by place')
  await w.page.keyboard.press('Control+Shift+Tab')
  await expect.poll(() => w.page.locator('.bar .chat-title').innerText()).toBe('Sort photos by place')
  await w.page.keyboard.press('Control+w')
  await w.page.waitForSelector('.greeting')
})

test('delete asks first and moves the transcript to the Recycle Bin', async () => {
  const file = w.transcript(photos, ids['photos']!)
  await w.main((test) => (test.trashed = []))
  await w.app.evaluate(({ shell }) => {
    const kept = (globalThis as any).switchboardTest
    shell.trashItem = async (path) => {
      kept.trashed.push(path)
      process.getBuiltinModule('fs').rmSync(path)
    }
  })
  await w.row('Sort photos by place').click({ button: 'right' })
  await w.pick('Delete')
  await w.page.locator('.dialog').getByText('Also delete the transcript').waitFor()
  await w.shot('dialog-delete')
  await w.page.locator('.dialog').getByRole('button', { name: 'Cancel' }).click()
  expect(existsSync(file)).toBe(true)
  await w.row('Sort photos by place').click({ button: 'right' })
  await w.pick('Delete')
  await w.page.locator('.dialog').getByRole('button', { name: 'Delete' }).click()
  await expect.poll(async () => (await titles()).includes('Sort photos by place')).toBe(false)
  await expect.poll(() => existsSync(file)).toBe(false)
  expect(await w.main((test) => test.trashed)).toEqual([file])
})

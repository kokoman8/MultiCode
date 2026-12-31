// What Claude knows before I say anything: instruction files, rules and its own notes.
import { existsSync, readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { World } from './world.ts'
import { desktop, fence } from './fence.ts'

const w = new World()
const slug = (folder: string): string => folder.replace(/[^a-zA-Z0-9]/g, '-')
const garden = w.project('garden-planner', {
  'README.md': '# Garden planner\n',
  'CLAUDE.md': '# Garden planner\n\nUse metric units. The style is in @docs/style.md.\n',
  'CLAUDE.local.md': 'My greenhouse is on the roof.\n',
  'AGENTS.md': 'Run the tests first.\n',
  '.claude/CLAUDE.md': 'Beds are named after herbs.\n',
  '.claude/rules/tests.md': '# Test names\n\nSay what a test shows.\n',
  'docs/style.md': 'Short sentences.\n'
}, true)
const bakery = w.project('bakery-site')
const notes = join(w.claude, 'projects', slug(garden), 'memory')
const note = (name: string): string => readFileSync(join(notes, name), 'utf8')
const settings = (): Record<string, unknown> => w.json(join(w.claude, 'settings.json'))

const files = () => w.page.locator('.memory-file')
const line = (title: string) => files().filter({ has: w.page.locator('.memory-name > .cut', { hasText: new RegExp(`^${title.replace(/[.()]/g, '\\$&')}$`) }) })
const opened = () => w.page.locator('.memory-open')
const text = () => opened().locator('textarea')
const button = (name: string) => w.page.getByRole('button', { name, exact: true })
/** Notices lie over the buttons at the top right. */
const calm = async (): Promise<void> => {
  while (await w.page.locator('.notice button[aria-label="Close"]').count()) await w.page.locator('.notice button[aria-label="Close"]').first().click({ force: true }).catch(() => {})
}
const goTo = async (page: string): Promise<void> => {
  await w.page.getByRole('complementary', { name: 'Sidebar' }).getByRole('button', { name: 'More' }).click()
  await w.pick(page)
  await w.page.locator('.page-title', { hasText: page }).waitFor()
}
const choose = async (project: string): Promise<void> => {
  await w.page.locator('.page-head .select').click()
  await w.pick(project)
  await w.page.locator('.page-head .select', { hasText: project }).waitFor()
  // The list of the project before stays until the new one is read.
  await w.page.locator(`.memory-file[title$="\\\\${project}\\\\CLAUDE.md"]`).waitFor()
}

beforeAll(async () => {
  w.write(join(w.claude, 'CLAUDE.md'), 'Answer briefly.\n')
  w.write(join(w.claude, 'rules', 'commits.md'), '# Commit messages\n\nUse the present tense.\n')
  w.write(join(w.claude, 'settings.json'), JSON.stringify({ model: 'opus', env: { EXAMPLE: '1' } }))
  w.write(join(notes, 'MEMORY.md'), '- [Watering](watering-times.md) — before nine\n- [Plants](plant-list.md) — what grows where\n- [Old plan](old-plan.md) — from last year\n')
  w.write(join(notes, 'watering-times.md'), '---\nname: watering-times\ndescription: Water before nine in the morning\nmetadata:\n  type: project\n---\n\nWater the beds **before nine**.\n')
  w.write(join(notes, 'plant-list.md'), '---\nname: plant-list\ndescription: What grows where\nmetadata:\n  type: reference\n---\n\nBasil next to the tomatoes.\n')
  w.write(join(notes, 'old-plan.md'), '---\nname: old-plan\ndescription: The plan from last year\n---\n\nThree beds.\n')
  w.chat(garden, 'Planning the beds', [
    { role: 'user', text: 'Remember when I water' },
    { role: 'assistant', tool: { name: 'Write', input: { file_path: join(notes, 'watering-times.md'), content: 'Water before nine.' }, result: 'File created successfully', structured: { type: 'create', filePath: join(notes, 'watering-times.md'), content: 'Water before nine.', structuredPatch: [] } } },
    { role: 'assistant', text: 'I will remember it.' },
    { role: 'user', text: 'When do I water?' },
    { role: 'assistant', tool: { name: 'Read', input: { file_path: join(notes, 'watering-times.md') }, result: '1\tWater before nine.', structured: { type: 'text', file: { filePath: join(notes, 'watering-times.md'), content: 'Water before nine.', numLines: 1, startLine: 1, totalLines: 1 } } } },
    { role: 'assistant', text: 'Before nine in the morning.' }
  ])
  w.chat(bakery, 'Opening hours', [{ role: 'user', text: 'Hi' }, { role: 'assistant', text: 'Hello' }], { at: Date.now() - 7_200_000 })
  await w.start()
  await fence(w)
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

describe('in a chat', () => {
  beforeAll(() => w.open('Planning the beds'))

  test('M7 saved and recalled notes have their own lines', async () => {
    const chat = w.page.locator('.chat')
    await chat.getByText('Saved to memory: watering times').waitFor()
    await chat.getByText('Recalled watering times').waitFor()
  })

  test('M7 the line appears while Claude writes a note', async () => {
    const path = join(w.claude, 'projects', slug(bakery), 'memory', 'opening-hours.md')
    await w.send(`edit ${path} Closed on Mondays.`)
    await w.page.locator('.request').waitFor()
    await w.page.locator('.request').getByRole('button', { name: 'Allow once' }).click()
    await w.page.locator('.chat').getByText('Saved to memory: opening hours').waitFor()
    await w.idle()
    expect(readFileSync(path, 'utf8')).toBe('Closed on Mondays.')
  })

  test('M2 the details beside the chat lead to what was loaded', async () => {
    const rail = w.page.locator('.rail')
    // Two of mine; in the project three files, one for all agents, one rule and one that is pulled in.
    await expect.poll(async () => (await rail.locator('.rail-row', { hasText: 'Instructions' }).innerText()).replace(/\D/g, '')).toBe('8')
    await rail.locator('.rail-row', { hasText: 'Memory' }).click()
    await w.page.locator('.page-title', { hasText: 'Memory' }).waitFor()
    expect(await w.page.locator('.page-head .select').innerText()).toContain('garden-planner')
    await line('watering-times').waitFor()
  })
})

describe('instructions', () => {
  beforeAll(async () => {
    await goTo('Memory')
    await choose('garden-planner')
    await line('Project instructions').waitFor()
  })

  test('M4 every kind of file is listed with where it counts', async () => {
    const where = async (title: string): Promise<string> => (await line(title).locator('.memory-name .muted').innerText())
    expect(await where('My instructions')).toBe('All projects')
    expect(await where('Commit messages')).toBe('Rule')
    expect(await where('Project instructions')).toBe('Shared in the project')
    expect(await where('Project instructions (.claude)')).toBe('Shared in the project')
    expect(await where('Only for me')).toBe('Only you')
    expect(await where('AGENTS.md')).toBe('For all agents')
    expect(await where('Test names')).toBe('Rule')
    expect(await where('style.md')).toBe('Pulled in with @')
    await w.shot('memory')
  })

  test('nothing is listed that does not belong to me or to the project', async () => {
    const paths = await files().evaluateAll((all) => all.map((e) => (e as HTMLElement).title))
    expect(paths.filter((p) => !p.startsWith(w.dir))).toEqual([])
  })

  test('M4 reading, changing and saving a file', async () => {
    await line('Project instructions').click()
    await opened().getByText('Use metric units.').waitFor()
    await opened().getByRole('button', { name: 'Edit' }).click()
    await text().fill('# Garden planner\n\nUse metric units and litres. The style is in @docs/style.md.\n')
    await opened().getByRole('button', { name: 'Save' }).click()
    await opened().getByText('metric units and litres').waitFor()
    expect(readFileSync(join(garden, 'CLAUDE.md'), 'utf8')).toBe('# Garden planner\n\nUse metric units and litres. The style is in @docs/style.md.\n')
    await calm()
  })

  test('M4 Cancel leaves the file alone', async () => {
    await line('Only for me').click()
    await opened().getByRole('button', { name: 'Edit' }).click()
    await text().fill('Something else')
    await opened().getByRole('button', { name: 'Cancel' }).click()
    await opened().getByText('My greenhouse is on the roof.').waitFor()
    expect(readFileSync(join(garden, 'CLAUDE.local.md'), 'utf8')).toBe('My greenhouse is on the roof.\n')
  })

  test('M4 a file that changed meanwhile is not overwritten, and my text stays', async () => {
    const path = join(garden, 'AGENTS.md')
    await line('AGENTS.md').click()
    await opened().getByRole('button', { name: 'Edit' }).click()
    await text().fill('Run the tests twice.\n')
    writeFileSync(path, 'Somebody else was here.\n')
    utimesSync(path, new Date(), new Date(statSync(path).mtimeMs + 5000))
    await opened().getByRole('button', { name: 'Save' }).click()
    await w.page.getByText('This file changed while you were editing').waitFor()
    expect(readFileSync(path, 'utf8')).toBe('Somebody else was here.\n')
    expect(await text().inputValue()).toBe('Run the tests twice.\n')
    await calm()
  })

  test('M4 instructions of a project can be started from nothing', async () => {
    await choose('bakery-site')
    await line('Project instructions').click()
    await text().fill('Prices are in euros.\n')
    await opened().getByRole('button', { name: 'Save' }).click()
    await opened().getByText('Prices are in euros.').waitFor()
    await expect.poll(() => existsSync(join(bakery, 'CLAUDE.md')) && readFileSync(join(bakery, 'CLAUDE.md'), 'utf8')).toBe('Prices are in euros.\n')
    await calm()
  })
})

describe('notes', () => {
  beforeAll(async () => {
    await goTo('Memory')
    await choose('garden-planner')
    await line('watering-times').waitFor()
  })

  test('M3 the index comes first, every note with its kind and what it is about', async () => {
    const list = await w.page.locator('.memory-file[title*="\\\\memory\\\\"]').evaluateAll((all) => all.map((e) => (e as HTMLElement).innerText.replace(/\s+/g, ' ')))
    expect(list).toHaveLength(4)
    expect(list[0]).toContain('Index')
    expect(list.find((t) => t.startsWith('watering-times'))).toBe('watering-times Project Water before nine in the morning')
    expect(list.find((t) => t.startsWith('plant-list'))).toContain('Reference')
  })

  test('M3 a note is read without its header, and saved with Ctrl+S', async () => {
    await line('watering-times').click()
    await opened().getByText('Water the beds').waitFor()
    expect(await opened().innerText()).not.toContain('metadata')
    await opened().getByRole('button', { name: 'Edit' }).click()
    await text().fill((await text().inputValue()).replace('before nine**', 'before eight**'))
    await text().press('Control+s')
    await opened().getByText('before eight').waitFor()
    expect(note('watering-times.md')).toBe('---\nname: watering-times\ndescription: Water before nine in the morning\nmetadata:\n  type: project\n---\n\nWater the beds **before eight**.\n')
    await calm()
  })

  test('M3 deleting asks first, uses the Recycle Bin and takes the line out of the index', async () => {
    await line('old-plan').click()
    await opened().getByRole('button', { name: 'Delete' }).click()
    await w.page.locator('.dialog-layer').getByRole('button', { name: 'Cancel' }).click()
    expect(existsSync(join(notes, 'old-plan.md'))).toBe(true)
    await opened().getByRole('button', { name: 'Delete' }).click()
    await w.page.locator('.dialog-layer').getByRole('button', { name: 'Delete' }).click()
    await expect.poll(() => line('old-plan').count()).toBe(0)
    expect((await desktop(w)).filter((d) => d.what === 'trash').map((d) => d.target)).toEqual([join(notes, 'old-plan.md')])
    expect(note('MEMORY.md')).toBe('- [Watering](watering-times.md) — before nine\n- [Plants](plant-list.md) — what grows where\n')
    await opened().getByText('Pick a file').waitFor()
  })

  test('M3 a new note gets a file and a line in the index', async () => {
    await button('New note').click()
    await w.page.locator('.dialog-layer').locator('input, textarea').first().fill('The compost is turned on Sundays')
    await w.page.keyboard.press('Enter')
    await line('the-compost-is-turned-on-sundays').waitFor()
    expect(note('the-compost-is-turned-on-sundays.md')).toContain('\nThe compost is turned on Sundays\n')
    const index = note('MEMORY.md').trimEnd().split('\n')
    expect(index).toHaveLength(3)
    expect(index[2]).toContain('(the-compost-is-turned-on-sundays.md)')
    // The same note again would overwrite the first one.
    await button('New note').click()
    await w.page.locator('.dialog-layer').locator('input, textarea').first().fill('The compost is turned on Sundays')
    await w.page.keyboard.press('Enter')
    await w.page.getByText('A note with this name exists already.').waitFor()
    expect(note('MEMORY.md').trimEnd().split('\n')).toHaveLength(3)
    await calm()
  })

  test('M3 without a project the page shows which projects have notes', async () => {
    await w.page.locator('.page-head .select').click()
    await w.pick('All projects')
    const project = files().filter({ hasText: 'garden-planner' })
    await expect.poll(() => project.innerText().then((t) => t.replace(/\s+/g, ' '))).toBe('garden-planner 3 notes')
    await project.click()
    await line('watering-times').waitFor()
  })

  test('M5 turning notes off and on uses the key of the CLI and leaves the rest', async () => {
    const toggle = w.page.getByRole('switch', { name: 'Let Claude remember things between chats' })
    expect(await toggle.getAttribute('aria-checked')).toBe('true')
    await toggle.click()
    await w.page.getByText('Notes (off)').waitFor()
    expect(settings()).toEqual({ model: 'opus', env: { EXAMPLE: '1' }, autoMemoryEnabled: false })
    await w.shot('memory-off')
    await toggle.click()
    await expect.poll(settings).toEqual({ model: 'opus', env: { EXAMPLE: '1' } })
    await expect.poll(() => w.page.getByText('Notes (off)').count()).toBe(0)
  })

  test('M5 off through the environment says so', async () => {
    writeFileSync(join(w.claude, 'settings.json'), JSON.stringify({ env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' } }))
    await choose('bakery-site')
    await w.page.getByText('Turned off in CLAUDE_CODE_DISABLE_AUTO_MEMORY in settings.json').waitFor()
    writeFileSync(join(w.claude, 'settings.json'), '{}')
  })
})

test('M6 Claude writes instructions for a folder that has none', async () => {
  const empty = w.project('train-timetable')
  await w.newChat(empty, 'say Ready.')
  await goTo('Memory')
  await choose('train-timetable')
  await button('Let Claude write the project instructions').click()
  await w.page.locator('.chat .user', { hasText: '/init' }).waitFor()
  await w.page.locator('.chat .answer').waitFor()
  await w.idle()
  expect(await w.page.locator('.chat-title').innerText()).not.toBe('')
  expect(await w.page.locator('.under').innerText()).toContain('train-timetable')
})

test('M6 also when only a folder above has instructions', async () => {
  // Such as a folder with many projects and one file for all of them.
  w.write(join(w.projects, 'shop', 'CLAUDE.md'), 'Prices are in euros.\n')
  const inside = w.project(join('shop', 'price-list'))
  await w.newChat(inside, 'say Ready.')
  await goTo('Memory')
  await choose('price-list')
  await files().filter({ hasText: /^Instructions in/ }).waitFor()
  await button('Let Claude write the project instructions').waitFor()
})

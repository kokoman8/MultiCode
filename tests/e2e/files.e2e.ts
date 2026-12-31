// The Changes pane with its comments, and the Files pane.
import { readFileSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'vitest'
import { World } from './world.ts'
import { fence } from './fence.ts'

const w = new World()
const garden = w.project('garden-planner', {
  'README.md': '# Garden planner\n\nA plan for *every* bed.\n',
  'src/beds.ts': Array.from({ length: 12 }, (_, n) => `export const bed${n} = ${n}`).join('\n') + '\n',
  'src/water.ts': 'export const litres = 4\n',
  'old.txt': 'gone soon\n',
  '.claude/settings.json': '{ "permissions": {} }\n'
}, true)
const plain = w.project('no-git')
const pane = (id: string): Locator => w.page.locator(`[data-pane-body="${id}"]`)
const change = (file: string): Locator => pane('changes').locator(`[data-file="${file}"]`)
const editor = (): Locator => pane('files').locator('.cm-content')
const disk = (file: string): string => readFileSync(join(garden, file), 'utf8')

beforeAll(async () => {
  await w.start()
  await fence(w)
  await w.newChat(garden, 'say Ready.')
  writeFileSync(join(garden, 'src/beds.ts'), disk('src/beds.ts').replace('bed3 = 3', 'bed3 = 33').replace('export const bed9 = 9\n', ''))
  writeFileSync(join(garden, 'notes.md'), 'one\ntwo\n')
  const { rmSync } = await import('node:fs')
  rmSync(join(garden, 'old.txt'))
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

describe('changes', () => {
  beforeAll(async () => {
    await w.page.keyboard.press('Control+Shift+D')
    await change('src/beds.ts').waitFor()
  })

  test('P3 every changed file with its counts and lines', async () => {
    const files = await pane('changes').locator('[data-file]').evaluateAll((all) => all.map((e) => (e as HTMLElement).dataset['file']))
    expect(files.sort()).toEqual(['notes.md', 'old.txt', 'src/beds.ts'])
    expect(await pane('changes').locator('.pane-tools').innerText()).toMatch(/Not committed[\s\S]*3 files[\s\S]*\+3[\s\S]*−3/)
    expect(await change('notes.md').locator('.change-head').innerText()).toMatch(/New[\s\S]*\+2/)
    expect(await change('old.txt').locator('.change-head').innerText()).toContain('Deleted')
    await expect.poll(() => change('src/beds.ts').locator('.diff-row.added code').innerText()).toBe('export const bed3 = 33')
    expect(await change('src/beds.ts').locator('.diff-row.removed').count()).toBe(2)
    await w.shot('pane-changes')
  })

  test('P3 other things to compare with', async () => {
    const pick = pane('changes').locator('.pane-tools .pick')
    await pick.click()
    expect(await w.page.locator('.menu .menu-label').allInnerTexts()).toEqual(['Not committed', 'Whole branch', 'Since the commit before', 'Edits in this chat'])
    await w.pick('Edits in this chat')
    await pane('changes').getByText('No changes').waitFor()
    await pick.click()
    await w.pick('Not committed')
    await change('src/beds.ts').waitFor()
  })

  test('P4 comments on lines go to Claude as one message', async () => {
    const comment = async (row: Locator, text: string): Promise<void> => {
      await row.hover()
      await row.locator('.diff-comment').click()
      await pane('changes').locator('.comment-box textarea').fill(text)
      await w.page.keyboard.press('Enter')
      await pane('changes').locator('.comment', { hasText: text }).waitFor()
    }
    await comment(change('src/beds.ts').locator('.diff-row.added').first(), 'Why so many?')
    await comment(change('src/beds.ts').locator('.diff-row.removed').last(), 'Keep this one.')
    await comment(change('notes.md').locator('.diff-row.added').first(), 'Not needed')
    await pane('changes').getByText('3 comments').waitFor()
    await pane('changes').locator('.comment', { hasText: 'Not needed' }).getByRole('button', { name: 'Remove comment' }).click()
    await pane('changes').getByText('2 comments').waitFor()
    // Ctrl+Enter also works from the comment box.
    await change('src/beds.ts').locator('.diff-row.added').first().hover()
    await pane('changes').locator('.comment', { hasText: 'Why so many?' }).locator('button').first().click()
    await w.page.keyboard.press('Control+Enter')
    await expect.poll(() => w.page.locator('.chat .user').count()).toBe(2)
    const text = await w.page.locator('.chat .user').last().innerText()
    expect(text).toContain('src/beds.ts:4')
    expect(text).toContain('Why so many?')
    expect(text).toContain('src/beds.ts:10 (removed line)')
    expect(text).toContain('Keep this one.')
    expect(text).not.toContain('Not needed')
    expect(await pane('changes').locator('.comment').count()).toBe(0)
    await w.idle()
  })

  test('P3 the list follows what Claude edits', async () => {
    await w.send('edit src/water.ts More water.')
    await w.page.locator('.request').getByRole('button', { name: 'Allow once' }).click()
    await change('src/water.ts').waitFor()
    await w.idle()
  })
})

describe('files', () => {
  beforeAll(async () => {
    await w.page.keyboard.press('Control+Shift+F')
    await pane('files').getByRole('treeitem', { name: 'README.md' }).waitFor()
  })
  const open = (name: string): Promise<void> => pane('files').getByRole('treeitem', { name }).click()

  test('P6 the tree opens folders, and markdown is shown as a page', async () => {
    await open('README.md')
    await pane('files').locator('em', { hasText: 'every' }).waitFor()
    await open('src')
    await open('water.ts')
    await editor().waitFor()
    expect(await editor().innerText()).toContain('litres = 4')
    await w.shot('pane-files')
  })

  test('P6 changes save by themselves', async () => {
    await editor().click()
    await w.page.keyboard.press('Control+End')
    await w.page.keyboard.type('export const extra = 1')
    await expect.poll(() => disk('src/water.ts')).toContain('export const extra = 1')
  })

  test('P6 without auto save there are buttons and Ctrl+S', async () => {
    await pane('files').getByRole('button', { name: 'File menu' }).click()
    await w.pick('Auto save')
    await editor().click()
    await w.page.keyboard.press('Control+End')
    await w.page.keyboard.type('// later')
    await pane('files').getByRole('button', { name: 'Save', exact: true }).waitFor()
    await w.page.waitForTimeout(900)
    expect(disk('src/water.ts')).not.toContain('// later')
    await w.page.keyboard.press('Control+s')
    await expect.poll(() => disk('src/water.ts')).toContain('// later')
    await w.page.keyboard.type(' or never')
    await pane('files').getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect.poll(() => editor().innerText()).not.toContain('or never')
  })

  test('P6 a file that changed on disk meanwhile is not overwritten without a question', async () => {
    await editor().click()
    await w.page.keyboard.press('Control+End')
    await w.page.keyboard.type('mine')
    const path = join(garden, 'src/water.ts')
    writeFileSync(path, 'from outside\n')
    utimesSync(path, new Date(), new Date(statSync(path).mtimeMs + 4000))
    await w.page.keyboard.press('Control+s')
    await pane('files').getByText('This file changed on disk while you edited it.').waitFor()
    expect(disk('src/water.ts')).toBe('from outside\n')
    await pane('files').getByRole('button', { name: 'Take the new version' }).click()
    await expect.poll(() => editor().innerText()).toContain('from outside')
    await editor().click()
    await w.page.keyboard.press('Control+End')
    await w.page.keyboard.type('mine')
    writeFileSync(path, 'again\n')
    utimesSync(path, new Date(), new Date(statSync(path).mtimeMs + 8000))
    await w.page.keyboard.press('Control+s')
    await pane('files').getByRole('button', { name: 'Keep mine' }).click()
    await expect.poll(() => disk('src/water.ts')).toBe('from outside\nmine')
  })

  test('P6 settings that decide what Claude may do are view-only', async () => {
    await pane('files').getByLabel('Find a file').fill('settings.json')
    await pane('files').locator('.tree-row', { hasText: 'settings.json' }).first().click()
    await pane('files').getByText('View only').waitFor()
    await editor().click()
    await w.page.keyboard.type('x')
    expect(await editor().innerText()).not.toContain('x')
    await pane('files').getByLabel('Find a file').fill('')
  })

  test('C12 a file name in an answer opens at its line, the right mouse button offers more', async () => {
    await w.ask('say See [beds](src/beds.ts:5).')
    const link = w.page.locator('.chat .answer').last().getByText('beds', { exact: true })
    await link.click()
    await expect.poll(() => pane('files').locator('.file-name').innerText()).toContain('beds.ts')
    await expect.poll(() => pane('files').locator('.cm-activeLine').innerText()).toContain('bed4 = 4')
    await link.click({ button: 'right' })
    const labels = await w.page.locator('.menu .menu-label').allInnerTexts()
    expect(labels).toEqual(expect.arrayContaining(['Attach as context', 'Open in Files', 'Open in', 'Show in Explorer', 'Copy']))
    await w.pick('Attach as context')
    await w.page.locator('.composer .attachment', { hasText: 'beds.ts' }).waitFor()
  })
})

test('P3 without git the pane shows the edits of this chat', async () => {
  await w.newChat(plain, 'say Ready.')
  await w.page.keyboard.press('Control+Shift+D')
  await pane('changes').getByText('This folder is not a git repository').waitFor()
  await w.send('edit README.md More.')
  await w.page.locator('.request').getByRole('button', { name: 'Allow once' }).click()
  await change('README.md').waitFor()
  expect(await pane('changes').locator('.pane-tools').innerText()).toContain('Edits in this chat')
  await change('README.md').locator('.diff-row.added').first().waitFor()
})

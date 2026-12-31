// A chat in its own copy of the repository.
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Locator } from 'playwright-core'
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest'
import { World } from './world.ts'
import { fence } from './fence.ts'

const w = new World()
const garden = w.project('garden-planner', { 'README.md': '# Garden planner\n', '.gitignore': '*.secret\n', '.worktreeinclude': 'local.secret\n' }, true)
w.write(join(garden, 'local.secret'), 'for tests only')
w.write(join(garden, 'other.secret'), 'stays here')
const git = (...args: string[]): string => execFileSync('git', args, { cwd: garden, encoding: 'utf8', windowsHide: true })
const trees = (): string[] => git('worktree', 'list', '--porcelain').split('\n').filter((l) => l.startsWith('worktree ')).slice(1).map((l) => l.slice(9))
const dialog = (): Locator => w.page.locator('.dialog-layer')
const button = (name: string): Locator => dialog().getByRole('button', { name })
let tree = ''

async function start(text: string): Promise<void> {
  await w.page.keyboard.press('Control+n')
  await w.page.locator('.greeting').waitFor()
  const place = w.page.locator('[data-picker="folder"]').first()
  if (!(await place.innerText()).includes('garden-planner')) {
    await w.app.evaluate(({ dialog: d }, dir) => void (d.showOpenDialog = (async () => ({ canceled: false, filePaths: [dir] })) as never), garden)
    await place.click()
    await w.pick('Choose folder')
    await w.page.locator('[data-picker="folder"]', { hasText: 'garden-planner' }).waitFor()
  }
  const from = w.page.locator('[data-tip="Branch the worktree starts from"]')
  if (!(await from.count())) {
    await w.page.locator('[data-picker="environment"]').click()
    await w.pick('Work in a git worktree')
    await from.waitFor()
  }
  expect(await from.innerText()).toContain('main')
  await w.send(text)
  // Making the folder takes several git commands, which is slow on a busy PC.
  await w.page.locator('.chat .answer').first().waitFor({ timeout: 20_000 })
  await w.idle()
}
const chatMenu = async (entry: string): Promise<void> => {
  await w.page.locator('.chat').getByRole('button', { name: 'Chat menu' }).click()
  await w.pick(entry)
}

beforeAll(async () => {
  w.settings({ branchPrefix: 'claude/' })
  await w.start()
  await fence(w)
})
afterAll(() => w.stop())
afterEach((context) => w.failed(context))

test('N7 a chat gets its own folder and branch, with the files named in .worktreeinclude', async () => {
  await start('say Water the beds')
  expect(trees()).toHaveLength(1)
  tree = trees()[0]!
  expect(tree.replaceAll('/', '\\')).toContain('garden-planner\\.claude\\worktrees\\')
  expect(git('branch', '--format=%(refname:short)')).toMatch(/^claude\//m)
  expect(readFileSync(join(tree, 'local.secret'), 'utf8')).toBe('for tests only')
  expect(existsSync(join(tree, 'other.secret'))).toBe(false)
  // The main folder does not see it as a new file.
  expect(git('status', '--porcelain')).toBe('')
  expect(await w.page.locator('.rail').innerText()).toContain('claude/')
})

test('Claude works there, not in the main folder', async () => {
  await w.send('edit README.md Mint.')
  await w.page.locator('.request').getByRole('button', { name: 'Allow once' }).click()
  await w.page.locator('.answer', { hasText: 'I changed' }).waitFor()
  await w.idle()
  expect(readFileSync(join(tree, 'README.md'), 'utf8')).toContain('Mint.')
  expect(readFileSync(join(garden, 'README.md'), 'utf8')).toBe('# Garden planner\n')
})

test('archiving warns about work that would be lost, and Cancel changes nothing', async () => {
  await chatMenu('Archive')
  await dialog().getByText('This worktree still holds work').waitFor()
  expect(await dialog().innerText()).toContain('README.md')
  await w.shot('dialog-worktree')
  await button('Cancel').click()
  expect(existsSync(tree)).toBe(true)
  expect(await w.page.locator('.session').count()).toBe(1)
})

test('it can be kept', async () => {
  await chatMenu('Archive')
  await button('keep').click()
  await expect.poll(() => w.page.locator('.session').count()).toBe(0)
  expect(readFileSync(join(tree, 'README.md'), 'utf8')).toContain('Mint.')
})

test('or thrown away after the question', async () => {
  await start('say Pick the herbs')
  const second = trees().find((t) => t !== tree)!
  writeFileSync(join(second, 'new.txt'), 'x')
  await chatMenu('Archive')
  await button('discard').click()
  await expect.poll(() => existsSync(second)).toBe(false)
  await expect.poll(trees).toHaveLength(1)
})

test('a worktree without work goes without a question', async () => {
  await start('say Nothing to keep')
  expect(trees()).toHaveLength(2)
  await chatMenu('Archive')
  await expect.poll(trees).toHaveLength(1)
  expect(await dialog().count()).toBe(0)
})

test('Settings list the worktrees', async () => {
  await w.page.keyboard.press('Control+Comma')
  await dialog().getByRole('button', { name: 'Code', exact: true }).click()
  await dialog().locator('.tree-list').getByText('claude/').first().waitFor()
  await w.page.keyboard.press('Escape')
})

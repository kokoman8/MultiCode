// Accounts: the menu at the bottom left, switching by hand and by itself, and the usage window.
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest'
import { World } from './world.ts'
import { fence } from './fence.ts'

const HOUR = 3_600_000
const w = new World()
const file = join(w.claude, 'fake-cswap.json')
const pidFile = join(w.data, 'auto-switch.pid')
interface Row { number: number; email: string; plan?: string; expired?: boolean; fiveHour?: object; sevenDay?: object; [more: string]: unknown }
const row = (number: number, name: string, five: number, week: number, more: object = {}): Row => ({ number, email: `${name}@example.com`, plan: 'Pro', fiveHour: { pct: five, resetsAt: Date.now() + 2.4 * HOUR }, sevenDay: { pct: week, resetsAt: Date.now() + 60 * HOUR }, ...more })
const state = (accounts: Row[], more: object = {}): void => w.write(file, JSON.stringify({ active: 1, accounts, ...more }))
const usual = (): Row[] => [row(1, 'first', 38, 71), row(2, 'second', 4, 22, { alias: 'work', plan: 'Max 5x', scoped: [{ name: 'Opus', pct: 31, resetsAt: Date.now() + 100 * HOUR }] }), { number: 3, email: 'third@example.com', plan: 'Pro', expired: true }]

const popover = () => w.page.locator('.account-popover')
const entry = (name: string) => popover().locator('.account-row').filter({ hasText: name })
const openAccounts = async (): Promise<void> => {
  if (!(await popover().count())) await w.page.locator('[data-account="menu"]').click()
  await popover().waitFor()
}
const refresh = async (): Promise<void> => {
  await openAccounts()
  await popover().getByRole('button', { name: 'Refresh' }).click()
  await w.page.waitForFunction(() => !document.querySelector('.account-popover .spinning'))
}
const notice = (text: string) => w.page.locator('.notice').filter({ hasText: text })
const lastAnswer = (): Promise<string> => w.page.locator('.chat .answer').last().innerText()
const running = (pid: number): boolean => {
  try {
    return process.kill(pid, 0)
  } catch {
    return false
  }
}

beforeAll(async () => {
  state(usual())
  await w.start({ env: { USERPROFILE: w.home } })
  await fence(w)
  await w.newChat(w.project('garden-planner', undefined, true), 'account')
})
afterAll(() => w.stop())
beforeEach(async () => {
  await w.page.keyboard.press('Escape')
  for (const close of await w.page.locator('.notice').getByRole('button', { name: 'Close' }).all()) await close.click().catch(() => {})
})
afterEach((context) => w.failed(context))

describe('the menu', () => {
  test('A1 shows the account in use and both limits of each account', async () => {
    expect(await w.page.locator('[data-account="menu"]').innerText()).toMatch(/first@example\.com\s*· Pro/)
    await openAccounts()
    await w.shot('accounts-menu')
    expect(await entry('first@example.com').getByRole('option').getAttribute('aria-selected')).toBe('true')
    expect((await entry('first@example.com').innerText()).replace(/\s+/g, ' ')).toMatch(/5h 38%.*7d 71%/)
    expect((await entry('work').innerText()).replace(/\s+/g, ' ')).toMatch(/Max 5x.*5h 4%.*7d 22%/)
    expect(await entry('third@example.com').innerText()).toContain('Login expired')
    expect(await entry('work').locator('.account-bars [title]').first().getAttribute('title')).toMatch(/5-hour limit, resets /)
  })

  test('A2 one click switches, and the open chat goes on with the new account', async () => {
    expect(await lastAnswer()).toContain('first@example.com')
    await openAccounts()
    await entry('work').getByRole('option').click()
    await notice('Switched to work').waitFor()
    await popover().waitFor({ state: 'detached' })
    expect(await w.page.locator('[data-account="menu"]').innerText()).toContain('work')
    await w.ask('account')
    expect(await lastAnswer()).toContain('second@example.com')
    await w.ask('recall')
    expect(await lastAnswer()).toContain('You wrote before: account')
    expect(JSON.parse(readFileSync(file, 'utf8')).active).toBe(2)
  })

  test('A5 an expired login cannot be picked and offers the command to renew it', async () => {
    await openAccounts()
    expect(await entry('third@example.com').getByRole('option').isDisabled()).toBe(true)
    expect(await entry('third@example.com').getByRole('button', { name: /Log in again/ }).getAttribute('title')).toBe('cswap login 3')
  })

  test('A5 a switch that cswap refuses says why and changes nothing', async () => {
    // The login ended after the list was read.
    const now = JSON.parse(readFileSync(file, 'utf8'))
    w.write(file, JSON.stringify({ ...now, accounts: now.accounts.map((a: Row) => (a.number === 1 ? { ...a, expired: true } : a)) }))
    await openAccounts()
    await entry('first@example.com').getByRole('option').click()
    await notice('Could not switch to first@example.com').waitFor()
    expect(await notice('Could not switch').innerText()).toContain('cswap login 1')
    expect(JSON.parse(readFileSync(file, 'utf8')).active).toBe(2)
    expect(await w.page.locator('[data-account="menu"]').innerText()).toContain('work')
  })

  test('A5 a problem of cswap is shown in its own words', async () => {
    state(usual(), { broken: 'The account list is locked' })
    await refresh()
    expect(await popover().innerText()).toContain('The account list is locked')
    state(usual())
    await refresh()
    expect(await popover().innerText()).not.toContain('locked')
  })
})

describe('automatic switching', () => {
  test('A3 switches at the threshold, says so, and the chat goes on', async () => {
    state(usual())
    await refresh()
    await popover().getByRole('switch', { name: 'Switch automatically' }).click()
    await expect.poll(() => existsSync(pidFile)).toBe(true)
    await w.shot('accounts-automatic')
    await w.page.keyboard.press('Escape')
    await w.page.waitForTimeout(500)
    expect(await notice('Switched to').count()).toBe(0)
    state([row(1, 'first', 93, 71), row(2, 'second', 4, 22, { alias: 'work' })])
    await notice('Switched to work').waitFor()
    await w.ask('account')
    expect(await lastAnswer()).toContain('second@example.com')
    expect(await w.page.locator('.divider, .block.is-divider').filter({ hasText: /work/ }).count()).toBeGreaterThan(0)
  })

  test('A5 says when no account has anything left, and stays with Claude', async () => {
    state([row(1, 'first', 100, 71), row(2, 'second', 100, 22, { alias: 'work' })])
    await notice('All Claude accounts are at their limit').waitFor()
    await refresh()
    expect(await popover().innerText()).toMatch(/All Claude accounts are at their limit\. The first one is free again/)
    await w.shot('accounts-all-used')
    await w.page.keyboard.press('Escape')
    expect(await w.page.locator('[data-picker="provider"]').innerText()).toContain('Claude')
  })

  test('A3 the watcher ends when it is switched off, and with the app', async () => {
    state(usual())
    await refresh()
    const first = Number(readFileSync(pidFile, 'utf8'))
    await popover().getByRole('switch', { name: 'Switch automatically' }).click()
    await expect.poll(() => running(first)).toBe(false)
    await popover().getByRole('switch', { name: 'Switch automatically' }).click()
    await expect.poll(() => existsSync(pidFile)).toBe(true)
    const second = Number(readFileSync(pidFile, 'utf8'))
    expect(running(second)).toBe(true)
    await w.app.close()
    await expect.poll(() => running(second)).toBe(false)
    await w.start({ env: { USERPROFILE: w.home } })
    await fence(w)
    // It was on, so it goes on, once.
    await expect.poll(() => existsSync(pidFile)).toBe(true)
    await openAccounts()
    expect(await popover().getByRole('switch', { name: 'Switch automatically' }).getAttribute('aria-checked')).toBe('true')
    await popover().getByRole('switch', { name: 'Switch automatically' }).click()
  })
})

describe('the usage window', () => {
  test('shows both limits with the mark of an even pace', async () => {
    const accounts = usual()
    state(accounts)
    await refresh()
    await w.page.keyboard.press('Escape')
    await w.page.locator('[data-account="usage"]').click()
    const card = w.page.locator('.usage-popover')
    await card.waitFor()
    await w.shot('usage-window')
    expect((await card.innerText()).replace(/\s+/g, ' ')).toMatch(/Plan usage limits · Pro.*5-hour limit.*Resets.*38%.*Weekly · all models.*71%/)
    const mark = async (key: string): Promise<number> => parseFloat(await card.locator(`[data-limit="${key}"] .usage-marker`).evaluate((e) => (e as HTMLElement).style.left))
    expect(await mark('five_hour')).toBeCloseTo(((5 - 2.4) / 5) * 100, 0)
    // The weekly mark is where cswap says it is.
    expect(await mark('seven_day')).toBeCloseTo(Math.round((1 - 60 / 168) * 100), -0.5)
    await card.getByRole('button', { name: /See all/ }).click()
    const page = w.page.locator('.settings-page')
    await page.getByText('Your usage').waitFor()
    await w.shot('usage-page')
    expect((await page.innerText()).replace(/\s+/g, ' ')).toMatch(/Current session.*Resets.*38%.*Now: 2 hr 36 min of 5 hr.*This week, all models.*Now: day 5 of 7/)
    await page.getByRole('radiogroup').or(page.locator('.segmented')).first().getByText('work').click()
    await page.getByText('Weekly · Opus').waitFor()
    expect(await page.innerText()).toContain('This account is not in use now.')
    await w.page.keyboard.press('Escape')
  })

  test('old numbers say how old they are, and none are made up', async () => {
    state([{ ...row(1, 'first', 38, 71), fetchedAt: Date.now() - 45 * 60_000 }, { number: 2, email: 'second@example.com', plan: 'Pro', sevenDay: { pct: 10, resetsAt: Date.now() + 9 * HOUR } }])
    await refresh()
    expect((await entry('second@example.com').innerText()).replace(/\s+/g, ' ')).not.toMatch(/5h/)
    await w.page.keyboard.press('Escape')
    await w.page.locator('[data-account="usage"]').click()
    expect(await w.page.locator('.usage-popover').innerText()).toMatch(/Measured 45 min ago/)
  })
})

test('A5 without cswap the chats still work', async () => {
  const bare = new World()
  try {
    await bare.start({ env: { USERPROFILE: bare.home, SWITCHBOARD_CSWAP: join(bare.dir, 'nowhere', 'cswap.exe') } })
    await bare.page.locator('[data-account="menu"]', { hasText: 'Claude Code login' }).click()
    expect(await bare.page.locator('.account-popover').innerText()).toMatch(/One Claude login is enough[\s\S]*Chats still work/)
    await bare.page.keyboard.press('Escape')
    await bare.newChat(bare.project('garden-planner'), 'say Works.')
    expect(await bare.page.locator('.chat .answer').last().innerText()).toContain('Works.')
  } finally {
    await bare.stop()
  }
})

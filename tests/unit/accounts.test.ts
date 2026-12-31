// Accounts as cswap reports them, and switching with the stand-in for cswap.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { claude, data, json, read, until, write } from './place.ts'
import { Accounts, parseAccounts, type AccountsHost } from '../../src/main/services/accounts.ts'
import { DEFAULT_SETTINGS } from '../../src/shared/defaults.ts'
import type { Account, Notice, Settings, UsageLimit } from '../../src/shared/types.ts'

const NOW = Date.parse('2026-08-14T12:00:00Z')
const HOUR = 3_600_000
const at = (hours: number): string => new Date(NOW + hours * HOUR).toISOString()
const one = (row: Record<string, unknown>, more: Record<string, unknown> = {}): Account => parseAccounts({ schemaVersion: 1, accounts: [{ number: 1, email: 'first@example.com', ...row }], ...more }, NOW)[0]!

describe('what cswap reports', () => {
  it('shows both limits with their reset, forecast and age', () => {
    const account = one({
      alias: 'work', active: true, usageStatus: 'ok', plan: { label: 'Max 5x' }, organizationName: 'Personal', usageFetchedAt: at(-0.1),
      usage: { fiveHour: { pct: 38, resetsAt: at(2) }, sevenDay: { pct: 71, resetsAt: at(60), expectedPct: 64, projectedExhaustionAt: at(40), willLastToReset: false } }
    })
    expect(account).toMatchObject({ number: 1, label: 'work', active: true, state: 'ok', plan: 'Max 5x', organization: 'Personal', measuredAt: NOW - 0.1 * HOUR })
    expect(account.limits).toEqual([
      { key: 'five_hour', label: '5-hour limit', windowMs: 5 * HOUR, pct: 38, resetsAt: NOW + 2 * HOUR, measuredAt: NOW - 0.1 * HOUR },
      { key: 'seven_day', label: 'Weekly · all models', windowMs: 168 * HOUR, pct: 71, resetsAt: NOW + 60 * HOUR, expectedPct: 64, exhaustsAt: NOW + 40 * HOUR, lastsToReset: false, measuredAt: NOW - 0.1 * HOUR }
    ])
    expect(account.message).toBeUndefined()
  })

  it('leaves out what is missing instead of showing 0 %', () => {
    expect(one({ usageStatus: 'ok', usage: { fiveHour: null, sevenDay: { resetsAt: at(5) } } }).limits).toEqual([])
    expect(one({ usageStatus: 'ok', usage: { fiveHour: { pct: 0, resetsAt: at(5) } } }).limits.map((l) => [l.key, l.pct])).toEqual([['five_hour', 0]])
    expect(one({ usageStatus: 'ok', usage: { sevenDay: { pct: 12 } } }).limits[0]).not.toHaveProperty('resetsAt')
  })

  it('shows the last known numbers with their real age when usage cannot be read', () => {
    const account = one({ usageStatus: 'unavailable', usageError: 'HTTP 429', usage: null, lastGoodUsage: { fiveHour: { pct: 50, resetsAt: at(1) } }, lastGoodAgeSeconds: 600 })
    expect(account.state).toBe('unavailable')
    expect(account.limits[0]).toMatchObject({ pct: 50, measuredAt: NOW - 600_000 })
    expect(account.message).toContain('HTTP 429')
  })

  it.each(['token_expired', 'relogin_required', 'login_expired', 'quarantined'])('says how to sign in again for %s', (usageStatus) => {
    const account = one({ usageStatus, usage: null })
    expect(account).toMatchObject({ state: 'expired', limits: [] })
    expect(account.message).toContain('cswap login 1')
  })

  it('counts a login whose date has passed as expired, and warns before that', () => {
    expect(one({ usageStatus: 'ok', loginExpiresAt: at(-1) }).state).toBe('expired')
    const soon = one({ usageStatus: 'ok', loginExpiresAt: at(30) })
    expect(soon.state).toBe('ok')
    expect(soon.message).toMatch(/ends in 1 d.*cswap login 1/)
    expect(one({ usageStatus: 'ok', loginExpiresAt: at(24 * 20) }).message).toBeUndefined()
  })

  it('reads limits per model as a list and as an object', () => {
    const list = one({ usageStatus: 'ok', usage: { scoped: [{ name: 'Opus', pct: 31, resetsAt: at(9) }] } })
    const object = one({ usageStatus: 'ok', usage: { scoped: { Opus: { pct: 31, resetsAt: at(9) } } } })
    expect(list.limits).toEqual(object.limits)
    expect(list.limits[0]).toMatchObject({ key: 'model:Opus', label: 'Weekly · Opus', pct: 31 })
  })

  it('finds the account in use by its number too, and marks disabled ones', () => {
    expect(one({ usageStatus: 'ok' }, { activeAccountNumber: 1 }).active).toBe(true)
    expect(one({ usageStatus: 'ok' }, { activeAccountNumber: 2 }).active).toBe(false)
    expect(one({ usageStatus: 'ok', disabled: true }).disabled).toBe(true)
  })

  it('copes with an answer it does not know', () => {
    expect(parseAccounts({}, NOW)).toEqual([])
    expect(parseAccounts({ accounts: 'none' }, NOW)).toEqual([])
    expect(one({}).state).toBe('unknown')
    expect(one({ usageStatus: 'something_new' }).state).toBe('unavailable')
  })
})

describe('switching with cswap', () => {
  const file = join(claude, 'fake-cswap.json')
  const pidFile = join(data, 'auto-switch.pid')
  let open: Accounts[] = []
  const world = (): { accounts: Accounts; notices: Omit<Notice, 'id'>[]; switched: (string | undefined)[]; settings: Settings } => {
    const settings = structuredClone(DEFAULT_SETTINGS)
    const notices: Omit<Notice, 'id'>[] = []
    const switched: (string | undefined)[] = []
    const host: AccountsHost = {
      dataFolder: data, settings: () => settings, saveAuto: (value) => (settings.autoSwitch = value), changed: () => {}, notice: (n) => notices.push(n), switched: (a) => switched.push(a?.label)
    }
    const accounts = new Accounts(host)
    open.push(accounts)
    return { accounts, notices, switched, settings }
  }
  const state = (first: number, second: number): void => {
    const row = (number: number, pct: number): object => ({ number, email: `account${number}@example.com`, plan: 'Pro', fiveHour: { pct, resetsAt: Date.now() + 2 * HOUR }, sevenDay: { pct: 10, resetsAt: Date.now() + 90 * HOUR } })
    write(file, JSON.stringify({ active: 1, accounts: [row(1, first), row(2, second), { number: 3, email: 'account3@example.com', plan: 'Pro', expired: true }] }))
  }
  afterEach(() => {
    for (const accounts of open) accounts.close()
    open = []
  })

  it('switches, and tells which account is in use then', async () => {
    state(20, 5)
    const { accounts, switched } = world()
    expect((await accounts.refresh()).status).toBe('ok')
    expect(accounts.active()?.number).toBe(1)
    expect(await accounts.switch(2)).toEqual({ ok: true })
    expect(accounts.active()?.number).toBe(2)
    expect(switched).toEqual(['account2@example.com'])
    expect(accounts.get().switching).toBeUndefined()
  })

  it('says what to do when the login has expired, and stays where it was', async () => {
    state(20, 5)
    const { accounts, switched } = world()
    await accounts.refresh()
    const result = await accounts.switch(3)
    expect(result.ok).toBe(false)
    expect(result.message).toContain('cswap login 3')
    expect(accounts.active()?.number).toBe(1)
    expect(switched).toEqual([])
    expect(accounts.get().switching).toBeUndefined()
  })

  it('does not run two switches at once', async () => {
    state(20, 5)
    const { accounts } = world()
    await accounts.refresh()
    const [first, second] = await Promise.all([accounts.switch(2), accounts.switch(1)])
    expect(first.ok).toBe(true)
    expect(second).toMatchObject({ ok: false })
  })

  it('keeps the last list when cswap fails, with its reason', async () => {
    state(20, 5)
    const { accounts } = world()
    await accounts.refresh()
    write(file, JSON.stringify({ ...json(file), broken: 'The list is locked' }))
    const now = await accounts.refresh()
    expect(now).toMatchObject({ status: 'error', message: 'The list is locked' })
    expect(now.accounts).toHaveLength(3)
  })

  it('takes over newer numbers that come with a reply, only for the account in use', async () => {
    state(20, 5)
    const { accounts } = world()
    await accounts.refresh()
    const fresh: UsageLimit = { key: 'five_hour', label: '5-hour limit', windowMs: 5 * HOUR, pct: 27, resetsAt: Date.now() + HOUR, measuredAt: Date.now() }
    accounts.note([fresh])
    const [first, second] = accounts.get().accounts
    expect(first!.limits.map((l) => l.pct)).toEqual([27, 10])
    expect(second!.limits.map((l) => l.pct)).toEqual([5, 10])
    accounts.note([])
    expect(accounts.get().accounts[0]!.limits).toHaveLength(2)
  })

  it('switches by itself at the limit, says so once and asks for nothing', async () => {
    state(20, 5)
    const { accounts, notices, switched, settings } = world()
    await accounts.start()
    expect(accounts.get().auto.running).toBe(false)
    accounts.setAuto(true, 90)
    expect(settings.autoSwitch).toEqual({ on: true, threshold: 90 })
    await until(() => existsSync(pidFile))
    await new Promise((r) => setTimeout(r, 600))
    expect(notices).toEqual([])
    const now = json(file)
    now.accounts[0].fiveHour.pct = 94
    write(file, JSON.stringify(now))
    await until(() => switched.length > 0)
    expect(notices.map((n) => n.text)).toEqual(['Switched to account2@example.com'])
    expect(accounts.active()?.number).toBe(2)
  })

  it('says when every account is at its limit, and only once', async () => {
    state(100, 100)
    const { accounts, notices } = world()
    await accounts.refresh()
    expect(accounts.get().allExhausted).toBe(true)
    accounts.setAuto(true, 90)
    await until(() => accounts.get().auto.running)
    await new Promise((r) => setTimeout(r, 700))
    expect(notices.filter((n) => /All Claude accounts/.test(n.text)).length).toBeLessThanOrEqual(1)
    expect(accounts.active()?.number).toBe(1)
  })

  it('ends the watcher when it is switched off or the app closes', async () => {
    state(20, 5)
    const { accounts } = world()
    await accounts.refresh()
    accounts.setAuto(true)
    await until(() => existsSync(pidFile))
    const pid = Number(read(pidFile))
    accounts.setAuto(false)
    expect(existsSync(pidFile)).toBe(false)
    expect(accounts.get().auto.running).toBe(false)
    await until(() => {
      try {
        process.kill(pid, 0)
        return false
      } catch {
        return true
      }
    })
  })

  it('never ends another program whose process number was left in its file', async () => {
    state(20, 5)
    const stranger = spawn('node', ['-e', 'setTimeout(() => {}, 20000)'], { stdio: 'ignore', windowsHide: true })
    write(pidFile, String(stranger.pid))
    const { accounts } = world()
    await accounts.start()
    expect(existsSync(pidFile)).toBe(false)
    expect(stranger.exitCode).toBeNull()
    expect(stranger.killed).toBe(false)
    expect(() => process.kill(stranger.pid!, 0)).not.toThrow()
    stranger.kill()
  })
})

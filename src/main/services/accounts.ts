// Accounts and their usage. cswap does all of it; MultiCode only starts it and
// reads what it prints. No token or credential file is ever opened here.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createInterface } from 'node:readline'
import type { Account, AccountsState, Notice, Settings, UsageLimit, UsageWeek } from '../../shared/types.ts'
import { rememberWeek } from '../../shared/month.ts'
import { duration, FIVE_HOURS, SEVEN_DAYS } from '../../shared/pace.ts'
import { cleanEnv } from '../env.ts'
import { cswapPath } from '../paths.ts'
import { JsonStore } from '../store.ts'
import { run, startWith } from './run.ts'

type Raw = Record<string, any>

export interface AccountsHost {
  dataFolder: string
  settings(): Settings
  saveAuto(value: Settings['autoSwitch']): void
  changed(state: AccountsState): void
  notice(notice: Omit<Notice, 'id'>): void
  /** The login behind all Claude chats is another one now. */
  switched(account: Account | undefined): void
}

const time = (value: unknown): number | undefined => {
  const at = typeof value === 'string' ? Date.parse(value) : NaN
  return Number.isNaN(at) ? undefined : at
}

function limitFrom(key: string, label: string, windowMs: number, raw: Raw | undefined | null, measuredAt: number | undefined): UsageLimit[] {
  // A missing window or percentage is left out, never shown as zero.
  if (!raw || typeof raw['pct'] !== 'number') return []
  const resetsAt = time(raw['resetsAt'])
  const exhaustsAt = time(raw['projectedExhaustionAt'])
  return [{
    key, label, windowMs, pct: raw['pct'],
    ...(resetsAt !== undefined ? { resetsAt } : {}),
    ...(typeof raw['expectedPct'] === 'number' ? { expectedPct: raw['expectedPct'] } : {}),
    ...(exhaustsAt !== undefined ? { exhaustsAt } : {}),
    ...(typeof raw['willLastToReset'] === 'boolean' ? { lastsToReset: raw['willLastToReset'] } : {}),
    ...(measuredAt !== undefined ? { measuredAt } : {})
  }]
}

const STATES: Record<string, Account['state']> = { ok: 'ok', token_expired: 'expired', relogin_required: 'expired', login_expired: 'expired', unavailable: 'unavailable' }

export function parseAccounts(json: Raw, now = Date.now()): Account[] {
  const rows = Array.isArray(json['accounts']) ? (json['accounts'] as Raw[]) : []
  return rows.map((row) => {
    const live = row['usage'] as Raw | null | undefined
    const usage = live ?? (row['lastGoodUsage'] as Raw | undefined)
    const age = live ? row['usageAgeSeconds'] : row['lastGoodAgeSeconds']
    const measuredAt = time(live ? row['usageFetchedAt'] : row['lastGoodFetchedAt']) ?? (typeof age === 'number' ? now - age * 1000 : undefined)
    const status = String(row['usageStatus'] ?? '')
    const loginEnds = time(row['loginExpiresAt'])
    const state = loginEnds !== undefined && loginEnds < now ? 'expired' : (STATES[status] ?? (/expired|relogin|quarantin/i.test(status) ? 'expired' : status ? 'unavailable' : 'unknown'))
    const number = Number(row['number'])
    const scoped = usage?.['scoped']
    const perModel: [string, Raw][] = Array.isArray(scoped) ? scoped.map((s: Raw) => [String(s['name'] ?? s['model'] ?? s['displayName'] ?? 'Model'), s]) : scoped && typeof scoped === 'object' ? Object.entries(scoped as Record<string, Raw>) : []
    const soon = loginEnds !== undefined && loginEnds > now && loginEnds - now < 3 * SEVEN_DAYS / 7
    const message =
      state === 'expired' ? `The login has expired. Run "cswap login ${number}" in a terminal and sign in.`
      : state === 'unavailable' ? `Usage cannot be read right now${row['usageError'] ? ` (${row['usageError']})` : ''}.`
      : soon ? `The login ends in ${duration(loginEnds! - now)}. Renew it with "cswap login ${number}".`
      : undefined
    return {
      number,
      label: String(row['alias'] ?? row['email'] ?? `Account ${number}`),
      active: row['active'] === true || json['activeAccountNumber'] === number,
      state,
      limits: usage
        ? [
            ...limitFrom('five_hour', '5-hour limit', FIVE_HOURS, usage['fiveHour'], measuredAt),
            ...limitFrom('seven_day', 'Weekly · all models', SEVEN_DAYS, usage['sevenDay'], measuredAt),
            ...perModel.flatMap(([name, window]) => limitFrom(`model:${name}`, `Weekly · ${name}`, SEVEN_DAYS, window, measuredAt))
          ]
        : [],
      ...(row['organizationName'] ? { organization: String(row['organizationName']) } : {}),
      ...(row['plan']?.['label'] ? { plan: String(row['plan']['label']) } : {}),
      ...(row['disabled'] ? { disabled: true } : {}),
      ...(message ? { message } : {}),
      ...(measuredAt !== undefined ? { measuredAt } : {})
    }
  })
}

const errorText = (json: Raw | undefined, fallback: string): string => {
  const error = json?.['error']
  return typeof error === 'string' ? error : String(error?.['message'] ?? error?.['type'] ?? fallback)
}

const parse = (text: string): Raw | undefined => {
  try {
    return JSON.parse(text) as Raw
  } catch {
    return undefined
  }
}

const POLL = 60_000

export class Accounts {
  private readonly host: AccountsHost
  private state: AccountsState
  private child: ChildProcess | undefined
  private poll: NodeJS.Timeout | undefined
  private reading: Promise<AccountsState> | undefined
  private closing = false
  /** Failures in a row, so a broken cswap is not started again and again. */
  private failures = 0
  private readonly pidFile: string
  /** cswap only knows the current week, so the last reading of each is kept here. */
  private readonly history: JsonStore<{ weeks: Record<string, UsageWeek[]> }>

  constructor(host: AccountsHost) {
    this.host = host
    this.pidFile = join(host.dataFolder, 'auto-switch.pid')
    this.history = new JsonStore(join(host.dataFolder, 'usage-history.json'), { weeks: {} })
    this.state = { status: 'loading', accounts: [], auto: { running: false, threshold: host.settings().autoSwitch.threshold } }
  }

  get(): AccountsState {
    return this.state
  }

  active(): Account | undefined {
    return this.state.accounts.find((a) => a.active)
  }

  async start(): Promise<void> {
    await this.endLeftover()
    await this.refresh()
    if (this.host.settings().autoSwitch.on) this.startAuto()
    this.poll = setInterval(() => void this.refresh(), POLL)
  }

  private set(change: Partial<AccountsState>): AccountsState {
    this.state = { ...this.state, ...change, ...(change.accounts ? { accounts: change.accounts.map((a) => this.remember(a)) } : {}) }
    this.host.changed(this.state)
    return this.state
  }

  private remember(account: Account): Account {
    const { weeks } = this.history.value
    const old = weeks[account.label] ?? []
    const next = rememberWeek(old, account.limits.find((l) => l.key === 'seven_day'), Date.now())
    if (next !== old) {
      weeks[account.label] = next
      this.history.save()
    }
    return next.length ? { ...account, weeks: next } : account
  }

  refresh(): Promise<AccountsState> {
    this.reading ??= this.read().finally(() => (this.reading = undefined))
    return this.reading
  }

  private async read(): Promise<AccountsState> {
    if (!existsSync(cswapPath)) return this.set({ status: 'missing', message: `cswap was not found at ${cswapPath}. Install it to switch between accounts. Chats still work with the login Claude Code has now.`, accounts: [] })
    const done = await run(cswapPath, ['list', '--json'], { env: cleanEnv(), timeout: 45_000 })
    const json = parse(done.out)
    if (done.code !== 0 || !json || json['error']) {
      return this.set({ status: 'error', message: errorText(json, done.err.trim() || 'cswap could not list the accounts.') })
    }
    const before = this.active()
    const accounts = parseAccounts(json)
    const full = accounts.filter((a) => !a.disabled)
    const now = Date.now()
    const exhausted = full.length > 0 && full.every((a) => a.state === 'expired' || a.limits.some((l) => l.pct >= 100 && (l.resetsAt ?? Infinity) > now))
    const next = this.set({ status: 'ok', accounts, allExhausted: exhausted, fetchedAt: now, message: undefined as never })
    const after = this.active()
    if (before && after && before.number !== after.number) this.host.switched(after)
    return next
  }

  /** Newer percentages that came with a reply of the account in use. */
  note(limits: UsageLimit[]): void {
    const active = this.active()
    if (!active || limits.length === 0) return
    const merged = active.limits.map((old) => {
      const fresh = limits.find((l) => l.key === old.key)
      if (!fresh) return old
      // Without cswap's own projection for the new number, MultiCode works it out.
      const { exhaustsAt: _a, lastsToReset: _b, expectedPct: _c, ...rest } = old
      return { ...rest, ...fresh }
    })
    for (const fresh of limits) if (!merged.some((l) => l.key === fresh.key)) merged.push(fresh)
    const at = Math.max(...limits.map((l) => l.measuredAt ?? 0))
    this.set({ accounts: this.state.accounts.map((a) => (a === active ? { ...a, limits: merged, measuredAt: at } : a)) })
  }

  async switch(number: number): Promise<{ ok: boolean; message?: string }> {
    if (!existsSync(cswapPath)) return { ok: false, message: `cswap was not found at ${cswapPath}.` }
    if (this.state.switching !== undefined) return { ok: false, message: 'A switch is already running.' }
    const target = this.state.accounts.find((a) => a.number === number)
    this.set({ switching: number })
    try {
      const done = await run(cswapPath, ['switch', String(number), '--json'], { env: cleanEnv(), timeout: 60_000 })
      const json = parse(done.out)
      if (done.code !== 0 || !json || json['error']) {
        const why = errorText(json, done.err.trim() || 'cswap reported no reason.')
        const expired = target?.state === 'expired' || /expired|re-?login|refresh token|invalid_grant/i.test(why)
        return { ok: false, message: expired ? `The login of ${target?.label ?? `account ${number}`} has expired. Run "cswap login ${number}" in a terminal, sign in, then try again.` : `cswap could not switch: ${why}` }
      }
      await this.read()
      return { ok: true, ...(json['switched'] === false && json['reason'] ? { message: String(json['reason']) } : {}) }
    } finally {
      const { switching: _, ...rest } = this.state
      this.state = rest
      this.host.changed(this.state)
    }
  }

  // ---------------------------------------------------------------- automatic switching

  setAuto(on: boolean, threshold?: number): AccountsState {
    const value = { on, threshold: threshold ?? this.host.settings().autoSwitch.threshold }
    const changed = value.threshold !== this.state.auto.threshold
    this.host.saveAuto(value)
    this.failures = 0
    if (!on || changed) this.stopAuto()
    this.set({ auto: { ...this.state.auto, threshold: value.threshold } })
    if (on) this.startAuto()
    return this.state
  }

  private startAuto(): void {
    if (this.child || this.closing) return
    if (!existsSync(cswapPath)) return void this.set({ auto: { ...this.state.auto, running: false, error: 'cswap was not found.' } })
    const { threshold } = this.host.settings().autoSwitch
    const start = startWith(cswapPath, ['auto', '--json', '--threshold', String(threshold), '--strategy', 'consume-first'])
    const child = spawn(start.file, start.args, { env: cleanEnv({ PYTHONUNBUFFERED: '1' }), stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true })
    this.child = child
    if (child.pid) writeFileSync(this.pidFile, String(child.pid))
    let lastError = ''
    child.stderr.on('data', (d: Buffer) => (lastError = (lastError + d.toString()).slice(-600)))
    child.on('error', (error) => (lastError = error.message))
    const { error: _, elsewhere: _e, ...rest } = this.state.auto
    this.set({ auto: { ...rest, running: true, threshold } })
    createInterface({ input: child.stdout }).on('line', (line) => {
      const event = parse(line)
      if (event) this.autoEvent(event)
    })
    child.on('close', (code) => {
      if (this.child !== child) return
      this.child = undefined
      rmSync(this.pidFile, { force: true })
      if (this.closing || !this.host.settings().autoSwitch.on) return
      this.failures++
      const why = lastError.trim().split('\n').pop() || `cswap ended with code ${code}.`
      this.set({ auto: { ...this.state.auto, running: false, error: why } })
      if (this.failures <= 5) setTimeout(() => this.host.settings().autoSwitch.on && this.startAuto(), Math.min(60_000, 2_000 * 2 ** this.failures))
      else this.host.notice({ tone: 'error', text: 'Automatic switching stopped', detail: why, sticky: true })
    })
  }

  private autoEvent(event: Raw): void {
    const at = time(event['ts']) ?? Date.now()
    const name = (value: unknown): string => {
      const raw = value && typeof value === 'object' ? (value as Raw) : undefined
      const number = Number(raw?.['number'] ?? value)
      return this.state.accounts.find((a) => a.number === number)?.label ?? String(raw?.['email'] ?? raw?.['alias'] ?? value ?? 'another account')
    }
    this.failures = 0
    switch (event['event']) {
      case 'switch': {
        if (event['dryRun'] === true || event['dry_run'] === true) break
        const text = `Switched to ${name(event['to'])}`
        this.set({ auto: { ...this.state.auto, last: { at, text } } })
        this.host.notice({ tone: 'info', text, detail: event['from'] !== undefined ? `${name(event['from'])} was active. Open chats go on.` : 'Open chats go on.' })
        void this.refresh()
        break
      }
      case 'no-switch': {
        const why = String(event['reason'] ?? event['detail'] ?? '')
        const elsewhere = /standby|another (live )?engine|other engine/i.test(`${why} ${event['message'] ?? ''}`)
        if (elsewhere !== Boolean(this.state.auto.elsewhere)) this.set({ auto: { ...this.state.auto, elsewhere } })
        break
      }
      case 'all-exhausted':
        if (!this.state.allExhausted) this.host.notice({ tone: 'warning', text: 'All Claude accounts are at their limit', detail: 'Chats wait until a limit resets. Nothing is moved to ChatGPT unless you do it.', sticky: true })
        this.set({ allExhausted: true })
        void this.refresh()
        break
      case 'account-quarantined': {
        const number = event['account']?.['number'] ?? event['number'] ?? event['account']
        this.host.notice({ tone: 'warning', text: `${name(event['account'] ?? event['number'])} needs a new login`, detail: `Run "cswap login ${number}" in a terminal.`, sticky: true })
        void this.refresh()
        break
      }
      case 'error': {
        const message = errorText(event, String(event['message'] ?? 'cswap reported an error.'))
        this.set({ auto: { ...this.state.auto, error: message } })
        break
      }
      case 'poll':
        if (this.state.auto.error) {
          const { error: _, ...rest } = this.state.auto
          this.set({ auto: rest })
        }
        break
    }
  }

  private stopAuto(): void {
    const child = this.child
    this.child = undefined
    child?.kill()
    rmSync(this.pidFile, { force: true })
    const { elsewhere: _, error: _e, ...rest } = this.state.auto
    this.set({ auto: { ...rest, running: false } })
  }

  /** A copy that outlived a crash of the app would switch behind my back. */
  private async endLeftover(): Promise<void> {
    if (!existsSync(this.pidFile)) return
    const pid = Number(readFileSync(this.pidFile, 'utf8'))
    rmSync(this.pidFile, { force: true })
    if (!pid) return
    // The number may belong to an unrelated program by now, so check its name.
    const found = await run('tasklist', ['/FI', `PID eq ${pid}`, '/FO', 'CSV', '/NH'], { timeout: 10_000 })
    if (/^"cswap\.exe"/im.test(found.out)) process.kill(pid)
  }

  close(): void {
    this.closing = true
    this.history.flush()
    if (this.poll) clearInterval(this.poll)
    this.stopAuto()
  }
}

import { describe, expect, it } from 'vitest'
import { duration, expectedPercent, FIVE_HOURS, paceOf, paceSentence, sameReset, SEVEN_DAYS } from '../../src/shared/pace.ts'
import type { UsageLimit } from '../../src/shared/types.ts'
import { parseAccounts } from '../../src/main/services/accounts.ts'
import { limitsFrom } from '../../src/main/engine/claude.ts'
import { cleanEnv, isProtected } from '../../src/main/env.ts'

const now = Date.parse('2026-12-30T12:00:00Z')
const HOUR = 3_600_000
const limit = (part: Partial<UsageLimit>): UsageLimit => ({ key: 'five_hour', label: '5-hour limit', windowMs: FIVE_HOURS, pct: 0, measuredAt: now, ...part })

describe('pace', () => {
  it('starts at 0, is half way in the middle and ends at 100', () => {
    expect(expectedPercent(now + FIVE_HOURS, FIVE_HOURS, now)).toBe(0)
    expect(expectedPercent(now + FIVE_HOURS / 2, FIVE_HOURS, now)).toBe(50)
    expect(expectedPercent(now, FIVE_HOURS, now)).toBe(100)
    expect(expectedPercent(now + SEVEN_DAYS / 4, SEVEN_DAYS, now)).toBe(75)
  })

  it('stays between 0 and 100 when clocks disagree', () => {
    expect(expectedPercent(now + FIVE_HOURS + HOUR, FIVE_HOURS, now)).toBe(0)
    expect(expectedPercent(now - HOUR, FIVE_HOURS, now)).toBe(100)
  })

  it('tells ahead from under and projects the end', () => {
    const ahead = paceOf(limit({ pct: 80, resetsAt: now + 2.5 * HOUR }), now)
    expect(ahead).toMatchObject({ marker: 50, points: 30, reset: false })
    // 80 % in 2.5 h leaves 20 %, which is 37.5 minutes more.
    expect(ahead.runsOutAt).toBeCloseTo(now + 37.5 * 60_000, -2)
    const under = paceOf(limit({ pct: 20, resetsAt: now + 2.5 * HOUR }), now)
    expect(under.points).toBe(-30)
    expect(under.runsOutAt).toBeUndefined()
  })

  it('makes no projection in the first minutes, at zero, or at the limit', () => {
    expect(paceOf(limit({ pct: 5, resetsAt: now + FIVE_HOURS - 60_000 }), now).runsOutAt).toBeUndefined()
    expect(paceOf(limit({ pct: 0, resetsAt: now + HOUR }), now).runsOutAt).toBeUndefined()
    expect(paceOf(limit({ pct: 100, resetsAt: now + HOUR }), now).runsOutAt).toBeUndefined()
  })

  it('keeps the marker moving after the last reading', () => {
    const old = limit({ pct: 40, resetsAt: now + 2.5 * HOUR })
    expect(paceOf(old, now + HOUR).marker).toBe(70)
    const fromCswap = limit({ key: 'seven_day', windowMs: SEVEN_DAYS, pct: 40, expectedPct: 51.4, resetsAt: now + 3 * 24 * HOUR })
    expect(paceOf(fromCswap, now).marker).toBe(51.4)
    expect(paceOf(fromCswap, now + SEVEN_DAYS / 100).marker).toBeCloseTo(52.4)
  })

  it("prefers cswap's projection and trusts it when it says the limit lasts", () => {
    const base = limit({ key: 'seven_day', windowMs: SEVEN_DAYS, pct: 78, resetsAt: now + 80 * HOUR })
    expect(paceOf({ ...base, exhaustsAt: now + 24 * HOUR, lastsToReset: false }, now).runsOutAt).toBe(now + 24 * HOUR)
    expect(paceOf({ ...base, exhaustsAt: now + 900 * HOUR, lastsToReset: true }, now).runsOutAt).toBeUndefined()
  })

  it('shows nothing it cannot know', () => {
    expect(paceOf(limit({ pct: NaN }), now)).toEqual({ reset: false })
    expect(paceOf(limit({ pct: 12 }), now)).toEqual({ pct: 12, reset: false })
    expect(paceOf(limit({ pct: 90, resetsAt: now - 1 }), now)).toEqual({ reset: true })
    expect(paceSentence(limit({ pct: 12 }), now)).toBeUndefined()
  })

  it('writes durations and compares reset times like cswap', () => {
    expect([30_000, 5 * 60_000, 90 * 60_000, 26 * HOUR, 48 * HOUR].map(duration)).toEqual(['under a minute', '5 min', '1 h 30 min', '1 d 2 h', '2 d'])
    expect(sameReset(now, now + 4_000)).toBe(true)
    expect(sameReset(now, now + 60_000)).toBe(false)
  })
})

describe('accounts from cswap', () => {
  const row = { number: 1, email: 'a@example.com', active: true, usageStatus: 'ok', usageFetchedAt: '2026-12-30T11:59:00Z', plan: { label: 'Pro' } }

  it('reads both windows, per-model limits and the plan', () => {
    const [account] = parseAccounts({
      activeAccountNumber: 1,
      accounts: [{ ...row, usage: { fiveHour: { pct: 31, resetsAt: '2026-12-30T14:00:00+00:00' }, sevenDay: { pct: 78, resetsAt: '2027-01-03T07:00:00Z', expectedPct: 51.4, projectedExhaustionAt: '2026-12-31T21:47:37Z', willLastToReset: false }, scoped: [{ name: 'Fable', pct: 12, resetsAt: '2027-01-03T07:00:00Z' }] } }]
    }, now)
    expect(account).toMatchObject({ number: 1, label: 'a@example.com', plan: 'Pro', active: true, state: 'ok', measuredAt: now - 60_000 })
    expect(account!.limits.map((l) => [l.key, l.pct])).toEqual([['five_hour', 31], ['seven_day', 78], ['model:Fable', 12]])
    expect(account!.limits[1]).toMatchObject({ expectedPct: 51.4, lastsToReset: false })
  })

  it('leaves out what is missing instead of showing zero', () => {
    const [account] = parseAccounts({ accounts: [{ ...row, usage: { fiveHour: { pct: null, resetsAt: '2026-12-30T14:00:00Z' } } }] }, now)
    expect(account!.limits).toEqual([])
  })

  it('names the command for an expired login and keeps the last known numbers', () => {
    const [account] = parseAccounts({ accounts: [{ ...row, usageStatus: 'token_expired', usage: null, lastGoodUsage: { sevenDay: { pct: 40, resetsAt: '2027-01-03T07:00:00Z' } }, lastGoodAgeSeconds: 7200 }] }, now)
    expect(account).toMatchObject({ state: 'expired', measuredAt: now - 7_200_000 })
    expect(account!.message).toContain('cswap login 1')
    expect(account!.limits).toHaveLength(1)
  })

  it('reads the percentages that come with a reply', () => {
    const limits = limitsFrom({ unifiedWindows: { five_hour: { utilization: 0.31, resetsAt: 1798668000 }, seven_day: { resetsAt: 1798668000 } } })
    expect(limits).toHaveLength(1)
    expect(limits[0]).toMatchObject({ key: 'five_hour', pct: 31, resetsAt: 1798668000000 })
  })
})

describe('environment for the CLI', () => {
  it('drops variables inherited from another Claude session', () => {
    const env = cleanEnv({ MINE: '1' }, { PATH: 'p', ANTHROPIC_API_KEY: 'x', CLAUDE_CODE_ENTRYPOINT: 'y', CLAUDECODE: '1', anthropic_base_url: 'z', HOME: 'h' })
    expect(env).toEqual({ PATH: 'p', HOME: 'h', MINE: '1' })
  })
  it('keeps saved environments from changing the login', () => {
    expect(isProtected('ANTHROPIC_API_KEY')).toBe(true)
    expect(isProtected('MY_API_KEY')).toBe(false)
  })
})

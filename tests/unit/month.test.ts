import { describe, expect, it } from 'vitest'
import { monthOf, planSize, rememberWeek, together } from '../../src/shared/month.ts'
import type { Account, UsageLimit } from '../../src/shared/types.ts'

const DAY = 86_400_000
const at = (day: number, hour = 0): number => new Date(2027, 0, day, hour).getTime()
const limit = (key: string, pct: number, resetsAt?: number): UsageLimit => ({ key, label: key, windowMs: key === 'five_hour' ? 5 * 3_600_000 : 7 * DAY, pct, ...(resetsAt ? { resetsAt } : {}) })
const account = (label: string, part: Partial<Account>): Account => ({ number: 1, label, active: false, state: 'ok', limits: [], ...part })

describe('all accounts together', () => {
  const now = at(8, 12)
  it('averages accounts of the same size and counts bigger plans for more', () => {
    const a = account('a', { plan: 'Pro', limits: [limit('seven_day', 80, now + 3.5 * DAY)] })
    const b = account('b', { plan: 'Pro', limits: [limit('seven_day', 20, now + 7 * DAY)] })
    expect(together([a, b], 'seven_day', now)).toMatchObject({ pct: 50, marker: 25 })
    expect(planSize('Max 20x')).toBe(20)
    expect(together([a, { ...b, plan: 'Max 5x' }], 'seven_day', now)!.pct).toBeCloseTo(30)
  })
  it('counts a window that has reset as empty and leaves out accounts without numbers', () => {
    const a = account('a', { limits: [limit('five_hour', 90, now - 1000)] })
    const b = account('b', { limits: [limit('five_hour', 10, now + 3_600_000)] })
    const both = together([a, b, account('c', {})], 'five_hour', now)!
    expect(both.pct).toBe(5)
    expect(both.accounts.map((x) => x.label)).toEqual(['a', 'b'])
    expect(together([account('c', {})], 'five_hour', now)).toBeUndefined()
  })
})

describe('weeks', () => {
  it('keeps the newest reading of each week and drops very old ones', () => {
    let weeks = rememberWeek([], limit('seven_day', 10, at(8)), at(3))
    weeks = rememberWeek(weeks, { ...limit('seven_day', 40, at(8) + 2000) }, at(6))
    weeks = rememberWeek(weeks, { ...limit('seven_day', 20, at(8)), measuredAt: at(4) }, at(6))
    expect(weeks).toEqual([{ end: at(8) + 2000, pct: 40, at: at(6) }])
    weeks = rememberWeek(weeks, limit('seven_day', 5, at(15)), at(9))
    expect(weeks.map((w) => w.pct)).toEqual([40, 5])
    expect(rememberWeek(weeks, undefined, at(9))).toBe(weeks)
    expect(rememberWeek([{ end: at(1), pct: 1, at: at(1) }], limit('seven_day', 1, at(100)), at(95))).toHaveLength(1)
  })
})

describe('the month', () => {
  // January has 31 days, so 31/7 weekly limits.
  const share = (weeks: number): number => (weeks / (31 / 7)) * 100
  it('adds up full weeks', () => {
    const m = monthOf([account('a', { weeks: [{ end: at(8), pct: 100, at: at(8) }, { end: at(15), pct: 50, at: at(15) }] })], at(15))!
    expect(m.pct).toBeCloseTo(share(1.5))
    expect(m.measured).toBeCloseTo(1)
    expect(m.marker).toBeCloseTo((14 / 31) * 100)
    expect(m.endPct).toBeCloseTo(75)
  })
  it('counts only the part of a week that lies in the month', () => {
    const m = monthOf([account('a', { weeks: [{ end: at(4, 12), pct: 70, at: at(4, 12) }] })], at(4, 12))!
    expect(m.pct).toBeCloseTo(share(0.35))
  })
  it('fills days without a reading with the average and says how much was measured', () => {
    const m = monthOf([account('a', { weeks: [{ end: at(15), pct: 50, at: at(15) }] })], at(15))!
    expect(m.measured).toBeCloseTo(0.5)
    expect(m.pct).toBeCloseTo(share(1))
  })
  it('says nothing about the end on the first day, and nothing at all without a reading', () => {
    expect(monthOf([account('a', { weeks: [{ end: at(3), pct: 50, at: at(1, 6) }] })], at(1, 6))!.endPct).toBeUndefined()
    expect(monthOf([account('a', {})], at(15))).toBeUndefined()
  })
  it('sees more than the accounts allow', () => {
    const week = (pct: number) => ({ weeks: [{ end: at(8), pct, at: at(8) }] })
    expect(monthOf([account('a', week(100)), account('b', week(100))], at(8))!.endPct).toBeCloseTo(100)
    expect(monthOf([account('a', week(100)), account('b', week(20))], at(8))!.endPct).toBeCloseTo(60)
  })
})

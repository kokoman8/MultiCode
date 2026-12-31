// Several accounts as one, and how far through a month of usage they are.
// Claude has no monthly limit, only a weekly one, so a month counts as its
// weeks: 31 days are 4.43 times the weekly limit.
import { expectedPercent, sameReset, SEVEN_DAYS } from './pace.ts'
import type { Account, UsageLimit, UsageWeek } from './types.ts'

const DAY = 86_400_000
const KEEP = 70 * DAY

/** Adds a reading of the weekly limit to what is remembered. */
export function rememberWeek(weeks: UsageWeek[], limit: UsageLimit | undefined, now: number): UsageWeek[] {
  if (!limit || limit.resetsAt === undefined || !Number.isFinite(limit.pct)) return weeks
  const at = Math.min(limit.measuredAt ?? now, limit.resetsAt)
  const old = weeks.find((w) => sameReset(w.end, limit.resetsAt) || Math.abs(w.end - limit.resetsAt!) < 3_600_000)
  if (old && at <= old.at) return weeks
  return [...weeks.filter((w) => w !== old && w.end > now - KEEP), { end: limit.resetsAt, pct: limit.pct, at }].sort((a, b) => a.end - b.end)
}

/** Plans differ in size: a Max 5x plan holds five times a Pro plan. */
export const planSize = (plan: string | undefined): number => Number(/(\d+)\s*x/i.exec(plan ?? '')?.[1] ?? 1)

export interface Together {
  pct: number
  /** Where even use would be. */
  marker?: number
  accounts: { label: string; pct: number; resetsAt?: number }[]
}

/** One limit over all accounts that report it, each counted by the size of its plan. */
export function together(accounts: Account[], key: string, now: number): Together | undefined {
  const rows = accounts.flatMap((a) => {
    const limit = a.limits.find((l) => l.key === key)
    if (!limit) return []
    const over = limit.resetsAt !== undefined && limit.resetsAt <= now
    return [{ size: planSize(a.plan), label: a.label, pct: over ? 0 : limit.pct, ...(over || limit.resetsAt === undefined ? {} : { resetsAt: limit.resetsAt, marker: expectedPercent(limit.resetsAt, limit.windowMs, now) }) }]
  })
  if (!rows.length) return undefined
  const size = rows.reduce((n, r) => n + r.size, 0)
  const paced = rows.every((r) => r.marker !== undefined)
  return {
    pct: rows.reduce((n, r) => n + r.pct * r.size, 0) / size,
    ...(paced ? { marker: rows.reduce((n, r) => n + r.marker! * r.size, 0) / size } : {}),
    accounts: rows.map(({ label, pct, resetsAt }) => ({ label, pct, ...(resetsAt !== undefined ? { resetsAt } : {}) }))
  }
}

export interface MonthUse extends Together {
  start: number
  end: number
  /** Percent of the month's usage at its end, at this rate. */
  endPct?: number
  /** Share of the days so far that were really measured, 0 to 1. */
  measured: number
}

/** Usage of this calendar month. Days without a reading count at the average of the measured ones. */
export function monthOf(accounts: Account[], now: number): MonthUse | undefined {
  const today = new Date(now)
  const start = new Date(today.getFullYear(), today.getMonth(), 1).getTime()
  const end = new Date(today.getFullYear(), today.getMonth() + 1, 1).getTime()
  const gone = Math.max(1, now - start)
  const rows = accounts.flatMap((a) => {
    let used = 0
    let covered = 0
    for (const week of a.weeks ?? []) {
      const from = week.end - SEVEN_DAYS
      const span = week.at - from
      const inside = Math.min(week.at, now) - Math.max(from, start)
      if (span <= 0 || inside <= 0) continue
      used += week.pct * (inside / span)
      covered += inside
    }
    if (covered <= 0) return []
    const estimate = covered < gone ? used * (gone / covered) : used
    return [{ label: a.label, size: planSize(a.plan), covered: Math.min(1, covered / gone), pct: (estimate / (((end - start) / SEVEN_DAYS) * 100)) * 100 }]
  })
  if (!rows.length) return undefined
  const size = rows.reduce((n, r) => n + r.size, 0)
  const pct = rows.reduce((n, r) => n + r.pct * r.size, 0) / size
  return {
    start, end, pct,
    marker: (gone / (end - start)) * 100,
    accounts: rows.map(({ label, pct }) => ({ label, pct })),
    measured: rows.reduce((n, r) => n + r.covered * r.size, 0) / size,
    // The first hours of a month say nothing about its end.
    ...(gone >= DAY ? { endPct: (pct * (end - start)) / gone } : {})
  }
}

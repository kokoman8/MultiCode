// Usage pace: where an even use of the limit would be right now.
import type { UsageLimit } from './types.ts'

export const FIVE_HOURS = 5 * 3_600_000
export const SEVEN_DAYS = 7 * 86_400_000

export interface Pace {
  /** Percent used, or undefined when the window has already reset. */
  pct?: number
  /** Where even use would be, 0 to 100. */
  marker?: number
  /** Percent used minus the marker: positive means ahead of the pace. */
  points?: number
  /** When the limit runs out at the current rate, if that is before the reset. */
  runsOutAt?: number
  /** The reset time has passed since the numbers were measured. */
  reset: boolean
  /** Time already gone in the window. */
  elapsedMs?: number
}

const clamp = (n: number, low: number, high: number): number => Math.min(high, Math.max(low, n))

/** `(now - (resetsAt - window)) / window`, between 0 and 100 %. */
export function expectedPercent(resetsAt: number, windowMs: number, now: number): number {
  return clamp(((now - (resetsAt - windowMs)) / windowMs) * 100, 0, 100)
}

/** Needs this much of the window behind it before a rate means anything. */
const MIN_ELAPSED = 0.01

export function paceOf(limit: UsageLimit, now: number): Pace {
  const { resetsAt, windowMs, pct } = limit
  if (!Number.isFinite(pct)) return { reset: false }
  if (resetsAt === undefined || !Number.isFinite(resetsAt) || windowMs <= 0) return { pct, reset: false }
  if (now >= resetsAt) return { reset: true }

  // cswap's own figure is used when it reports one, and moved on from the moment it was read.
  const marker =
    limit.expectedPct !== undefined && limit.measuredAt !== undefined
      ? clamp(limit.expectedPct + ((now - limit.measuredAt) / windowMs) * 100, 0, 100)
      : expectedPercent(resetsAt, windowMs, now)
  const elapsedMs = clamp(now - (resetsAt - windowMs), 0, windowMs)
  const pace: Pace = { pct, marker, points: pct - marker, reset: false, elapsedMs }

  if (pct >= 100) return pace
  if (limit.lastsToReset === true) return pace
  if (limit.exhaustsAt !== undefined) {
    if (limit.exhaustsAt > now && limit.exhaustsAt < resetsAt) pace.runsOutAt = limit.exhaustsAt
    return pace
  }
  // The rate is taken up to the moment the percentage was measured, so an old
  // number does not look slower than it was.
  const measuredAt = clamp(limit.measuredAt ?? now, resetsAt - windowMs, now)
  const measuredElapsed = measuredAt - (resetsAt - windowMs)
  if (pct > 0 && measuredElapsed / windowMs >= MIN_ELAPSED) {
    const at = measuredAt + ((100 - pct) / pct) * measuredElapsed
    if (at > now && at < resetsAt) pace.runsOutAt = at
  }
  return pace
}

/** cswap allows a few seconds of drift between two readings of one reset time. */
export const sameReset = (a?: number, b?: number): boolean =>
  a !== undefined && b !== undefined && Math.abs(a - b) <= 5_000

/** "4 h 12 min", "3 d 4 h", "under a minute". */
export function duration(ms: number): string {
  if (ms < 60_000) return 'under a minute'
  const minutes = Math.floor(ms / 60_000)
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const rest = minutes % 60
  if (days > 0) return hours > 0 ? `${days} d ${hours} h` : `${days} d`
  if (hours > 0) return rest > 0 ? `${hours} h ${rest} min` : `${hours} h`
  return `${rest} min`
}

/** "3 min ago" for the age of a reading. */
export function age(at: number, now: number): string {
  const ms = Math.max(0, now - at)
  return ms < 60_000 ? 'just now' : `${duration(ms)} ago`
}

const timeOf = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' })
const dayTimeOf = new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })
const dateTimeOf = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })

/** Local clock time, with the day when it is not today. */
export function clock(at: number, now: number): string {
  const a = new Date(at)
  const n = new Date(now)
  if (a.toDateString() === n.toDateString()) return timeOf.format(a)
  if (Math.abs(at - now) < 6.5 * 86_400_000) return dayTimeOf.format(a)
  return dateTimeOf.format(a)
}

/** One sentence about the pace, or undefined when there is nothing sure to say. */
export function paceSentence(limit: UsageLimit, now: number): string | undefined {
  const pace = paceOf(limit, now)
  if (pace.reset || pace.points === undefined || limit.resetsAt === undefined) return undefined
  if (pace.pct !== undefined && pace.pct >= 100) return `Limit reached. It resets ${clock(limit.resetsAt, now)}.`
  const points = Math.round(Math.abs(pace.points))
  const unit = points === 1 ? 'point' : 'points'
  if (pace.runsOutAt !== undefined) {
    return `${points} ${unit} ahead of pace. At this rate it runs out ${clock(pace.runsOutAt, now)}, before the reset.`
  }
  if (points === 0) return 'Right on pace.'
  return pace.points > 0 ? `${points} ${unit} ahead of pace.` : `${points} ${unit} under pace.`
}

// Usage bars with the mark that shows an even pace.
import type { ReactNode } from 'react'
import { age, clock, duration, FIVE_HOURS, paceOf, paceSentence } from '../../shared/pace.ts'
import type { Together } from '../../shared/month.ts'
import type { UsageLimit } from '../../shared/types.ts'
import { cx, useNow } from '../lib/util.ts'

/** Numbers older than this are marked with their age. */
const STALE = 10 * 60_000

const nowText = (elapsed: number, windowMs: number): string => {
  if (windowMs > FIVE_HOURS * 2) return `Now: day ${Math.min(Math.round(windowMs / 86_400_000), Math.floor(elapsed / 86_400_000) + 1)} of ${Math.round(windowMs / 86_400_000)}`
  const total = Math.round(windowMs / 3_600_000)
  return `Now: ${elapsed < 3_600_000 ? `${Math.floor(elapsed / 60_000)} min` : duration(elapsed).replace(/ h/, ' hr')} of ${total} hr`
}

export function UsageBar({ limit, now, thin }: { limit: UsageLimit; now: number; thin?: boolean }): ReactNode {
  const pace = paceOf(limit, now)
  return (
    <div className={cx('usage-bar', thin && 'thin', (pace.points ?? 0) > 0 && 'ahead', (pace.pct ?? 0) >= 100 && 'full')} role="img" aria-label={`${limit.label}: ${pace.pct === undefined ? 'not known' : `${Math.round(pace.pct)}% used`}${pace.marker === undefined ? '' : `, even pace would be ${Math.round(pace.marker)}%`}`}>
      <i className="usage-fill" style={{ width: `${Math.min(100, pace.pct ?? 0)}%` }} />
      {pace.marker !== undefined && <i className="usage-marker" style={{ left: `${pace.marker}%` }} />}
    </div>
  )
}

/** One limit with its bar. `full` adds the pace in words and a caption under the mark. */
export function LimitRow({ limit, full, title }: { limit: UsageLimit; full?: boolean; title?: string }): ReactNode {
  const now = useNow(5000)
  const pace = paceOf(limit, now)
  const sentence = full ? paceSentence(limit, now) : undefined
  const stale = limit.measuredAt !== undefined && now - limit.measuredAt > STALE
  return (
    <div className="limit" data-limit={limit.key}>
      <div className="limit-head">
        <span>{title ?? limit.label}</span>
        <span className="grow" />
        {pace.reset ? <span className="muted">Has reset, waiting for new numbers</span> : limit.resetsAt !== undefined && <span className="muted" title={clock(limit.resetsAt, now)}>Resets {clock(limit.resetsAt, now)}{full && ` · in ${duration(limit.resetsAt - now)}`}</span>}
        {pace.pct !== undefined && <b className="limit-percent">{Math.round(pace.pct)}%</b>}
      </div>
      <UsageBar limit={limit} now={now} thin={!full} />
      {full && pace.marker !== undefined && pace.elapsedMs !== undefined && <div className="limit-now" style={{ paddingLeft: `clamp(0px, calc(${pace.marker}% - 60px), calc(100% - 130px))` }}><span>{nowText(pace.elapsedMs, limit.windowMs)}</span></div>}
      {(sentence || stale) && (
        <div className={cx('limit-note', pace.runsOutAt !== undefined && 'amber')}>
          {sentence}
          {stale && <span className="muted"> Measured {age(limit.measuredAt!, now)}.</span>}
        </div>
      )}
    </div>
  )
}

/** One bar over several accounts. */
export function TogetherRow({ title, use, note, now, amber, children }: { title: string; use: Together; note?: string; now: number; amber?: boolean; children?: ReactNode }): ReactNode {
  const ahead = use.marker !== undefined && use.pct > use.marker
  return (
    <div className="limit" data-limit={title}>
      <div className="limit-head"><span>{title}</span><span className="grow" />{note && <span className="muted">{note}</span>}<b className="limit-percent">{Math.round(use.pct)}%</b></div>
      <div className={cx('usage-bar', ahead && 'ahead', use.pct >= 100 && 'full')} role="img" aria-label={`${title}: ${Math.round(use.pct)}% used${use.marker === undefined ? '' : `, even pace would be ${Math.round(use.marker)}%`}`}>
        <i className="usage-fill" style={{ width: `${Math.min(100, use.pct)}%` }} />
        {use.marker !== undefined && <i className="usage-marker" style={{ left: `${use.marker}%` }} />}
      </div>
      <div className="limit-each">{use.accounts.map((a) => <span key={a.label}><span className="cut">{a.label}</span> {Math.round(a.pct)}%{a.resetsAt !== undefined && <span className="muted"> · resets {clock(a.resetsAt, now)}</span>}</span>)}</div>
      {children && <div className={cx('limit-note', amber && 'amber')}>{children}</div>}
    </div>
  )
}

/** Ring in the corner: how much of a limit is used. */
export function Ring({ pct, size = 14 }: { pct: number | undefined; size?: number }): ReactNode {
  const r = size / 2 - 1.5
  const length = 2 * Math.PI * r
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className={cx('ring', (pct ?? 0) >= 90 && 'red', (pct ?? 0) >= 75 && (pct ?? 0) < 90 && 'amber')} aria-hidden>
      <circle cx={size / 2} cy={size / 2} r={r} className="ring-track" />
      {pct !== undefined && <circle cx={size / 2} cy={size / 2} r={r} className="ring-fill" strokeDasharray={`${(Math.min(100, Math.max(2, pct)) / 100) * length} ${length}`} transform={`rotate(-90 ${size / 2} ${size / 2})`} />}
    </svg>
  )
}

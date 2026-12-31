// The marks for what a chat is doing. Each has its own shape, so they can be
// told apart without colour and without movement.
import type { ReactNode } from 'react'
import { cx } from '../lib/util.ts'

export type Mark = 'working' | 'waiting' | 'done' | 'error'

export function StatusIcon({ mark, size = 14, className }: { mark: Mark; size?: number; className?: string }): ReactNode {
  return (
    <svg className={cx('status-icon', `is-${mark}`, className)} width={size} height={size} viewBox="0 0 16 16" aria-hidden>
      {mark === 'working' && <g className="orbit"><path className="arc-a" d="M8 2a6 6 0 0 1 5.6 8.1" /><path className="arc-b" d="M8 14a6 6 0 0 1-5.6-8.1" /><circle className="core" cx="8" cy="8" r="2" /></g>}
      {mark === 'waiting' && <><circle className="ping" cx="8" cy="7.4" r="6" /><path className="bubble" d="M8 1.2c3.9 0 6.8 2.6 6.8 6s-2.9 6-6.8 6c-.7 0-1.4-.1-2-.3L2.9 14.8c-.4.2-.8-.1-.7-.5l.4-2.9A5.7 5.7 0 0 1 1.2 7.2c0-3.4 2.9-6 6.8-6Z" /><path className="cut" d="M8 4.1v3.7M8 10.3v.05" /></>}
      {mark === 'done' && <><circle className="disc" cx="8" cy="8" r="6.8" /><path className="cut check" pathLength="1" d="m5 8.3 2.1 2.1L11.1 6" /></>}
      {mark === 'error' && <><path className="disc" d="M5.5 1.2h5L14.8 5.5v5l-4.3 4.3h-5L1.2 10.5v-5Z" /><path className="cut" d="m5.9 5.9 4.2 4.2M10.1 5.9l-4.2 4.2" /></>}
    </svg>
  )
}

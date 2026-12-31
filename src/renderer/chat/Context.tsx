// What fills the context window, as a bar and a list.
import { ChevronDown, ChevronRight } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { ContextPart } from '../../shared/types.ts'
import { call } from '../lib/api.ts'
import { sendMessage, useChat, useMeta } from '../state/chats.ts'
import { openDialog, useApp } from '../state/app.ts'
import { openMenu } from '../ui/menu.tsx'
import { Button, Spinner } from '../ui/basics.tsx'
import { cx, plural, tokens } from '../lib/util.ts'

const COLOURS: [RegExp, string][] = [
  [/message/i, 'var(--ctx-messages)'], [/system tool|built-?in|^tools/i, 'var(--ctx-tools)'], [/mcp/i, 'var(--ctx-mcp)'], [/memory|instruction/i, 'var(--ctx-memory)'], [/skill/i, 'var(--ctx-skills)'], [/agent/i, 'var(--ctx-agents)'], [/system/i, 'var(--ctx-system)']
]
export const colourOf = (part: ContextPart): string => (part.kind === 'free' ? 'var(--ctx-free)' : part.kind === 'buffer' ? 'var(--ctx-buffer)' : (COLOURS.find(([name]) => name.test(part.name))?.[1] ?? 'var(--ctx-system)'))

export function ContextBreakdown({ chatId, onDone }: { chatId: string; onDone?(): void }): ReactNode {
  const chat = useChat(chatId)
  const meta = useMeta(chatId)
  const context = chat?.state.context
  const [loading, setLoading] = useState(true)
  useEffect(() => {
    let alive = true
    void call('sessions.context', { id: chatId }).catch(() => null).then(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [chatId])
  if (!context) return <div className="context">{loading ? <><Spinner /> Reading the context</> : <span className="muted">The context is known after the first answer.</span>}</div>
  const percent = Math.min(100, context.percent)
  const filled = context.parts.filter((p) => p.kind !== 'deferred' && p.tokens > 0)
  const running = chat.state.status === 'running'
  const codex = chat.state.provider === 'codex'
  const window_ = async (value: string): Promise<void> => {
    await sendMessage(chatId, `/autocompact ${value}`)
    onDone?.()
  }
  return (
    <div className="context">
      <div className="context-head">
        <b>Context</b>
        {loading && <Spinner size={12} />}
        <span className="grow" />
        <span><b>{Math.round(percent)}% used</b> <span className="muted">{tokens(context.used)} / {tokens(context.max)}</span></span>
      </div>
      <div className="context-bar" aria-hidden>
        {filled.map((p) => <i key={p.id} style={{ flexGrow: p.tokens, background: colourOf(p) }} title={`${p.name}: ${tokens(p.tokens)}`} />)}
        {filled.length === 0 && <i style={{ flexGrow: percent, background: 'var(--ctx-messages)' }} />}
        {!filled.some((p) => p.kind === 'free') && <i style={{ flexGrow: Math.max(0, filled.length ? context.max - filled.reduce((s, p) => s + p.tokens, 0) : 100 - percent), background: 'var(--ctx-free)' }} />}
      </div>
      {!codex && context.compactAt !== undefined && (
        <div className="context-compact">
          <button type="button" className="text-button strong" onClick={(e) => openMenu(e.currentTarget, [
            { label: 'Automatic', detail: 'Claude Code decides', onPick: () => void window_('auto') },
            ...[100_000, 200_000, 400_000, 700_000].filter((n) => n < context.max * 1.01).map((n) => ({ label: `At ${tokens(n)}`, checked: Math.abs((context.compactAt ?? 0) - n) < n * 0.03, onPick: () => void window_(String(n)) }))
          ], { side: 'bottom' })}>
            {context.autoCompact === false ? 'Auto-compact is off' : `Auto-compact at ${tokens(context.compactAt)}`} <ChevronDown size={13} />
          </button>
          <div className="muted">Older messages are summarised when the context gets that full. A smaller window uses your limits more slowly.</div>
        </div>
      )}
      <ul className="context-parts">{context.parts.map((p) => <PartRow key={p.id} part={p} max={context.max} />)}</ul>
      <div className="context-foot">
        <span className="muted">{context.compactAt !== undefined && context.autoCompact !== false ? `${tokens(Math.max(0, context.compactAt - context.used))} until auto-compact` : `${tokens(Math.max(0, context.max - context.used))} free`}</span>
        <span className="grow" />
        <button type="button" className="text-button" onClick={() => (onDone?.(), openDialog({ kind: 'stats', id: chatId }))}>Tokens and cost</button>
        <Button size="small" disabled={running || (meta?.draft ?? false)} title={running ? 'Wait until the turn is over' : undefined} onClick={() => (void sendMessage(chatId, '/compact'), onDone?.())}>Compact session</Button>
      </div>
    </div>
  )
}

function PartRow({ part, max }: { part: ContextPart; max: number }): ReactNode {
  const [open, setOpen] = useState(false)
  const items = part.items ?? []
  const share = (part.tokens / max) * 100
  return (
    <li>
      <button type="button" className="context-part" disabled={items.length === 0} aria-expanded={items.length ? open : undefined} onClick={() => setOpen(!open)}>
        <i className={part.kind} style={{ background: colourOf(part) }} />
        <span className="context-name">{part.name}{items.length > 0 && <><span className="muted">{items.length}</span><ChevronRight size={12} className={cx('turn', open && 'open')} /></>}</span>
        <span className="number">{part.kind === 'deferred' && !part.tokens ? '—' : tokens(part.tokens)}</span>
        <span className="number muted">{part.kind === 'deferred' ? '—' : `${share < 10 ? share.toFixed(1) : Math.round(share)}%`}</span>
      </button>
      {open && (
        <ul className="context-items" aria-label={plural(items.length, 'part')}>
          {items.map((i, n) => <li key={n} title={i.detail}><span>{i.name}</span><span className="number muted">{tokens(i.tokens)}</span></li>)}
        </ul>
      )}
    </li>
  )
}

/** Percent used, for the session card. */
export const useContextPercent = (id: string): number | undefined => useChat(id)?.state.context?.percent
export const useSuggestions = (): boolean => useApp((s) => s.settings.suggestions)

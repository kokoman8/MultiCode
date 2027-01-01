// Bottom left: the account in use, switching, and the small usage window.
import { ArrowRight, Check, ChevronDown, CircleAlert, RefreshCw, Settings, SquareTerminal } from 'lucide-react'
import { useRef, useState, type ReactNode } from 'react'
import { age, clock, paceOf } from '../../shared/pace.ts'
import type { Account, CodexState } from '../../shared/types.ts'
import { call } from '../lib/api.ts'
import { attempt, notify, openDialog, setAccounts, useApp } from '../state/app.ts'
import { Button, Chip, IconButton, Spinner, Toggle } from '../ui/basics.tsx'
import { openMenu, Popover } from '../ui/menu.tsx'
import { LimitRow, Ring, UsageBar } from '../ui/usage.tsx'
import { cx, useNow } from '../lib/util.ts'

export const activeAccount = (accounts: Account[]): Account | undefined => accounts.find((a) => a.active)
const initial = (label: string): string => (/[\p{L}\p{N}]/u.exec(label)?.[0] ?? '?').toUpperCase()

export async function switchAccount(account: Account): Promise<void> {
  if (account.active) return
  const result = await attempt(call('accounts.switch', { number: account.number }), 'The account was not switched')
  if (!result) return
  if (result.ok) notify({ tone: 'success', text: `Switched to ${account.label}`, detail: 'Open chats go on with this account from their next message.' })
  else notify({ tone: 'error', text: `Could not switch to ${account.label}`, detail: result.message ?? '' })
}

export function AccountFooter(): ReactNode {
  const state = useApp((s) => s.accounts)
  const codex = useApp((s) => s.codex)
  const [open, setOpen] = useState<'accounts' | 'usage'>()
  const button = useRef<HTMLButtonElement>(null)
  const ring = useRef<HTMLButtonElement>(null)
  const now = useNow(20_000)
  const account = activeAccount(state.accounts)
  const five = account?.limits.find((l) => l.key === 'five_hour') ?? account?.limits[0]
  const label = account?.label ?? (state.status === 'loading' ? 'Reading accounts' : 'Claude Code login')
  return (
    <footer className="account">
      <button ref={button} type="button" className="account-button" data-account="menu" aria-haspopup="dialog" aria-expanded={open === 'accounts'} onClick={() => setOpen(open === 'accounts' ? undefined : 'accounts')}>
        <span className="avatar" aria-hidden>{initial(label)}</span>
        <span className="account-name">{label}{account?.plan && <span className="muted"> · {account.plan}</span>}</span>
        {state.switching !== undefined ? <Spinner size={13} /> : <ChevronDown size={14} className="muted" />}
      </button>
      <button ref={ring} type="button" className="icon-button" data-account="usage" aria-label="Plan usage" data-tip="Plan usage" aria-expanded={open === 'usage'} onClick={() => setOpen(open === 'usage' ? undefined : 'usage')}>
        {state.allExhausted ? <CircleAlert size={15} className="red" /> : <Ring pct={five && paceOf(five, now).pct} />}
      </button>
      {open === 'accounts' && button.current && (
        <Popover anchor={button.current} side="top" align="start" label="Accounts" className="account-popover" onClose={() => setOpen(undefined)}>
          <Accounts onDone={() => setOpen(undefined)} />
        </Popover>
      )}
      {open === 'usage' && ring.current && (
        <Popover anchor={ring.current} side="top" align="start" label="Plan usage" className="usage-popover" onClose={() => setOpen(undefined)}>
          <UsagePopover account={account} codex={codex} onDone={() => setOpen(undefined)} />
        </Popover>
      )}
    </footer>
  )
}

function UsagePopover({ account, codex, onDone }: { account: Account | undefined; codex: CodexState; onDone(): void }): ReactNode {
  const state = useApp((s) => s.accounts)
  return (
    <div className="usage-card">
      <div className="usage-head">
        <b>Plan usage limits</b>{account?.plan && <span className="muted"> · {account.plan}</span>}
        <span className="grow" />
        <button type="button" className="text-button" onClick={() => (onDone(), openDialog({ kind: 'settings', page: 'usage' }))}>See all <ArrowRight size={13} /></button>
      </div>
      {state.allExhausted && <AllUsed />}
      {account?.limits.map((l) => <LimitRow key={l.key} limit={l} />)}
      {(!account || account.limits.length === 0) && <div className="muted">{state.message ?? account?.message ?? (state.status === 'loading' ? 'Reading the limits' : 'There are no numbers for this account yet.')}</div>}
      {(codex.status === 'ok' || codex.status === 'error') && (
        <>
          <div className="usage-head second"><b>ChatGPT</b>{codex.plan && <span className="muted"> · {codex.plan}</span>}</div>
          {(codex.status === 'error' || !codex.limits.length) && <div className="muted">
            {codex.limits.length ? 'Last known usage' + (codex.measuredAt ? ' (' + age(codex.measuredAt, Date.now()) + ')' : '') : 'Usage unavailable'}
            {' '}<button className="text-button" onClick={() => void attempt(call('codex.get', { refresh: true }))}>Retry</button>
          </div>}
          {codex.limits.map((l) => <LimitRow key={l.key} limit={l} />)}
        </>
      )}
    </div>
  )
}

function AllUsed(): ReactNode {
  const accounts = useApp((s) => s.accounts.accounts)
  const now = useNow(20_000)
  const next = accounts.flatMap((a) => a.limits.filter((l) => (l.pct ?? 0) >= 100 && l.resetsAt !== undefined && l.resetsAt > now).map((l) => l.resetsAt!)).sort((a, b) => a - b)[0]
  return <div className="notice-row warning"><CircleAlert size={15} /><div>All Claude accounts are at their limit.{next !== undefined && ` The first one is free again ${clock(next, now)}.`}</div></div>
}

/** The list of accounts, also used in the settings. */
export function Accounts({ onDone, full }: { onDone?(): void; full?: boolean }): ReactNode {
  const state = useApp((s) => s.accounts)
  const now = useNow(20_000)
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async (): Promise<void> => {
    setRefreshing(true)
    const fresh = await attempt(call('accounts.refresh'), 'The accounts could not be read')
    if (fresh) setAccounts(fresh)
    setRefreshing(false)
  }
  return (
    <div className={cx('accounts', full && 'full')}>
      <div className="usage-head">
        <b>Accounts</b>
        {state.fetchedAt !== undefined && <span className="muted"> · read {age(state.fetchedAt, now)}</span>}
        <span className="grow" />
        <IconButton icon={RefreshCw} size={14} label="Refresh" className={cx(refreshing && 'spinning')} disabled={refreshing} onClick={() => void refresh()} />
      </div>
      {state.allExhausted && <AllUsed />}
      {state.status === 'loading' && <div className="muted"><Spinner size={12} /> Reading the accounts</div>}
      {state.status === 'missing' && (
        <div className="account-problem">
          <b>One Claude login is enough</b>
          <div className="muted">{state.message ?? 'MultiCode switches accounts with cswap. Chats still work with the login Claude Code has now.'}</div>
        </div>
      )}
      {state.status !== 'loading' && !state.accounts.length && (
        <Button size="small" icon={SquareTerminal} onClick={() => {
          onDone?.()
          openDialog({ kind: 'terminal', title: 'Sign in to Claude Code', text: 'With Claude Code installed, press Enter to sign in through your browser.', command: 'claude auth login' })
        }}>Sign in to Claude Code</Button>
      )}
      {state.status === 'ok' && (
        <div className="account-problem">
          {!state.accounts.length && <div>Already signed in? Run <code>cswap add</code> in a terminal and click Refresh.</div>}
          <Button size="small" icon={SquareTerminal} onClick={() => {
            onDone?.()
            openDialog({ kind: 'terminal', title: 'Add Claude account', text: 'Press Enter and sign in through your browser. cswap stores the login for switching.', command: 'cswap login', done: () => void call('accounts.refresh').then(setAccounts, () => {}) })
          }}>Add Claude account</Button>
        </div>
      )}
      {state.status === 'error' && <div className="account-problem"><b>cswap reported a problem</b><div className="muted">{state.message}</div></div>}
      <div role="listbox" aria-label="Accounts">
        {state.accounts.map((a) => <AccountRow key={a.number} account={a} now={now} busy={state.switching === a.number} full={full === true} onPick={() => void switchAccount(a).then(() => a.state === 'ok' && onDone?.())} />)}
      </div>
      {state.status === 'ok' && state.accounts.length > 1 && <AutoSwitch />}
      {!full && (
        <div className="account-links">
          <button type="button" className="menu-item" onClick={() => (onDone?.(), openDialog({ kind: 'settings' }))}><Settings size={16} className="menu-icon" /><span className="menu-text">Settings</span><span className="menu-hint">Ctrl+,</span></button>
        </div>
      )}
    </div>
  )
}

function AccountRow({ account: a, now, busy, full, onPick }: { account: Account; now: number; busy: boolean; full: boolean; onPick(): void }): ReactNode {
  const expired = a.state === 'expired'
  const command = `cswap login ${a.number}`
  return (
    <div className={cx('account-row', a.active && 'active', a.disabled && 'off')}>
      <button type="button" role="option" aria-selected={a.active} className="account-pick" disabled={busy || expired || a.active} onClick={onPick} data-number={a.number}>
        <span className="avatar small" aria-hidden>{initial(a.label)}</span>
        <span className="account-text">
          <span className="account-label">{a.label}{a.plan && <span className="muted"> · {a.plan}</span>}{a.disabled && <Chip>paused</Chip>}</span>
          {a.organization && full && <span className="muted">{a.organization}</span>}
          {expired ? <span className="amber">Login expired</span> : a.message ? <span className="muted">{a.message}</span> : null}
          {!expired && !full && a.limits.length > 0 && (
            <span className="account-bars">
              {a.limits.slice(0, 2).map((l) => {
                const pace = paceOf(l, now)
                return <span key={l.key} title={`${l.label}${l.resetsAt ? `, resets ${clock(l.resetsAt, now)}` : ''}`}><UsageBar limit={l} now={now} thin /><small className="muted">{l.windowMs <= 6 * 3_600_000 ? '5h' : '7d'} {pace.pct === undefined ? '' : `${Math.round(pace.pct)}%`}</small></span>
              })}
            </span>
          )}
        </span>
        {busy ? <Spinner size={14} /> : a.active && <Check size={16} className="menu-check" />}
      </button>
      {expired && <Button size="small" icon={SquareTerminal} title={command} onClick={() => openDialog({ kind: 'terminal', title: `Log in to ${a.label} again`, text: 'Press Enter to run the command. cswap opens the login page in your browser; MultiCode does not see it.', command, done: () => void call('accounts.refresh').then(setAccounts, () => {}) })}>Log in again</Button>}
    </div>
  )
}

const THRESHOLDS = [70, 80, 85, 90, 95, 98]

export function AutoSwitch(): ReactNode {
  const auto = useApp((s) => s.accounts.auto)
  const now = useNow(30_000)
  const set = async (on: boolean, threshold = auto.threshold): Promise<void> => {
    const state = await attempt(call('accounts.auto', { on, threshold }), 'Automatic switching could not be changed')
    if (state) setAccounts(state)
  }
  return (
    <div className="auto-switch">
      <div className="auto-line">
        <span>Switch automatically</span>
        <span className="grow" />
        <button type="button" className="text-button" onClick={(e) => openMenu(e.currentTarget, THRESHOLDS.map((n) => ({ label: `At ${n}% used`, checked: n === auto.threshold, onPick: () => void set(auto.running, n) })), { side: 'top', align: 'end' })}>limit {auto.threshold}% <ChevronDown size={12} /></button>
        <Toggle on={auto.running} label="Switch automatically" disabled={auto.elsewhere === true} onChange={(on) => void set(on)} />
      </div>
      <div className="muted">
        {auto.elsewhere ? 'Another cswap auto is already running, for example in a terminal. It does the switching.' : auto.error ? <span className="amber">{auto.error}</span> : auto.last ? `${auto.last.text}, ${age(auto.last.at, now)}` : 'Prefers the account whose weekly limit resets soonest, even before reaching the threshold.'}
      </div>
    </div>
  )
}

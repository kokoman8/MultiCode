// The Browser pane. The page itself is a separate view that the main process
// lays over the empty area below; this file only draws the bar around it.
import { ArrowLeft, ArrowRight, ChevronDown, CircleStop, Crosshair, Ellipsis, ExternalLink, Globe, Play, Plus, RotateCw, ScrollText, Server, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { BrowserState, DevServer } from '../../shared/types.ts'
import { call, on } from '../lib/api.ts'
import { attempt, confirm, notify, openDialog, saveSettings, useApp } from '../state/app.ts'
import { openFile, openWeb } from '../lib/open.ts'
import { Button, Empty, IconButton, Spinner } from '../ui/basics.tsx'
import { openMenu, type MenuItem } from '../ui/menu.tsx'
import { cx } from '../lib/util.ts'

const EMPTY: BrowserState = { tabs: [], servers: [], autoVerify: true }

/** What a person types in the address line: an address, a port, or words to search for. */
export function addressOf(text: string): string {
  const t = text.trim()
  if (!t) return ''
  if (/^(https?|file|about):/i.test(t)) return t
  if (/^:?\d{2,5}([/?#].*)?$/.test(t)) return `http://localhost:${t.replace(/^:/, '')}`
  if (/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?([/?#].*)?$/i.test(t) || /^[\w.-]+\.(localhost|test)(:\d+)?([/?#].*)?$/i.test(t)) return `http://${t}`
  // Devices in the home network rarely have a certificate.
  if (/^(10|127|192\.168|169\.254|172\.(1[6-9]|2\d|3[01]))(\.\d{1,3}){1,3}(:\d+)?([/?#]\S*)?$/.test(t)) return `http://${t}`
  if (/^[\p{L}\p{N}_-]+(\.[\p{L}\p{N}_-]+)+(:\d+)?([/?#]\S*)?$/u.test(t)) return `https://${t}`
  return `https://duckduckgo.com/?q=${encodeURIComponent(t)}`
}

export function BrowserPane({ chatId, active }: { chatId: string; active: boolean }): ReactNode {
  const [state, setState] = useState<BrowserState>(EMPTY)
  const covered = useApp((s) => s.covers > 0)
  const settings = useApp((s) => s.settings)
  const [still, setStill] = useState<string>()
  const [typed, setTyped] = useState<string>()
  const area = useRef<HTMLDivElement>(null)
  const tab = state.tabs.find((t) => t.id === state.active)
  const hasPage = tab !== undefined && tab.url !== '' && tab.url !== 'about:blank'

  useEffect(() => {
    let alive = true
    void call('browser.state', { sessionId: chatId }).then((s) => alive && setState(s), () => {})
    const stop = on('browser', (e) => e.sessionId === chatId && setState(e.state))
    return () => {
      alive = false
      stop()
    }
  }, [chatId])

  // The native view follows the empty area; it goes away while a menu or dialog lies over it.
  const visible = active && hasPage && !covered && !tab?.error
  useLayoutEffect(() => {
    if (!visible) return
    let frame = 0
    let last = ''
    const place = (): void => {
      const box = area.current?.getBoundingClientRect()
      if (box && box.width > 1 && box.height > 1) {
        const rect = { x: box.x, y: box.y, width: box.width, height: box.height }
        const key = JSON.stringify(rect)
        if (key !== last) void call('browser.bounds', { sessionId: chatId, rect, scale: 1 }).catch(() => {})
        last = key
      }
      frame = requestAnimationFrame(place)
    }
    place()
    return () => {
      cancelAnimationFrame(frame)
      void call('browser.bounds', { sessionId: chatId, rect: null }).catch(() => {})
    }
  }, [visible, chatId, settings.zoom])
  useEffect(() => {
    if (!covered || !active || !hasPage) return setStill(undefined)
    let alive = true
    void call('browser.still', { sessionId: chatId }).then((s) => alive && s && setStill(s), () => {})
    return () => {
      alive = false
    }
  }, [covered, active, hasPage, chatId])

  const act = (action: 'select' | 'close' | 'back' | 'forward' | 'reload' | 'stop', tabId = tab?.id): void => {
    if (tabId) void attempt(call('browser.tab', { sessionId: chatId, tabId, action }))
  }
  const open = (url: string, newTab = false): void => void attempt(call('browser.open', { sessionId: chatId, ...(url ? { url } : {}), newTab }), 'The page could not be opened')
  const server = async (name: string, action: 'start' | 'stop' | 'stop-all'): Promise<void> => {
    const done = await attempt(call('browser.server', { sessionId: chatId, name, action }))
    if (done?.message) notify({ tone: action === 'start' ? 'info' : 'success', text: done.message })
  }
  const logs = async (name: string): Promise<void> => {
    const text = await attempt(call('browser.logs', { sessionId: chatId, name }))
    if (text !== undefined) openDialog({ kind: 'text', title: `Output of ${name}`, text: text || 'Nothing yet', mono: true })
  }
  const serverItems = (s: DevServer): MenuItem[] => {
    const running = s.status === 'running' || s.status === 'starting'
    return [
      { label: s.name, detail: `${{ stopped: 'Stopped', starting: 'Starting', running: 'Running', failed: 'Failed' }[s.status]}${s.port ? ` · port ${s.port}` : ''}${s.error ? ` · ${s.error}` : ''}`, icon: running ? CircleStop : Play, onPick: () => void server(s.name, running ? 'stop' : 'start'), extra: { icon: ScrollText, label: 'Output', onPick: () => void logs(s.name) } },
      ...(running && s.port ? [{ label: `Open ${s.name}`, icon: Globe, onPick: () => open(`http://localhost:${s.port}`) }] : [])
    ]
  }
  const servers = (): MenuItem[] => [
    { heading: 'Dev servers' },
    ...state.servers.flatMap(serverItems),
    ...(state.servers.length === 0 ? [{ label: state.configError ?? 'None set up in this folder', disabled: true, onPick: () => {} }] : []),
    'line',
    ...(state.servers.some((s) => s.status === 'running') ? [{ label: 'Stop all', icon: CircleStop, onPick: () => void server('', 'stop-all') }] : []),
    { label: 'Edit launch.json', icon: ScrollText, onPick: () => void openFile(chatId, '.claude/launch.json', 'files') }
  ]
  const more = (): MenuItem[] => [
    { label: 'Open in default browser', icon: ExternalLink, disabled: !hasPage || !/^https?:/.test(tab!.url), onPick: () => void openWeb(chatId, tab!.url, true) },
    'line',
    { label: 'Check changes in the browser by itself', detail: 'Claude looks at the page after it edits', checked: state.autoVerify, onPick: () => void attempt(call('browser.options', { sessionId: chatId, autoVerify: !state.autoVerify })) },
    { label: 'Open links in built-in browser', checked: settings.linksIn === 'pane', onPick: () => void saveSettings({ linksIn: settings.linksIn === 'pane' ? 'external' : 'pane' }) },
    { label: 'Keep cookies', detail: 'After you quit MultiCode', checked: settings.keepCookies, onPick: () => void saveSettings({ keepCookies: !settings.keepCookies }) },
    { label: 'Clear browsing data', onPick: () => void confirm('Clear all data of the Browser pane?', 'Clear', 'Cookies, sign-ins and stored files of all sites in this pane are removed. Your own browser is not touched.').then((yes) => void (yes && attempt(call('browser.clear').then(() => notify({ tone: 'success', text: 'Browsing data cleared' }))))) },
    'line',
    { label: 'More settings', onPick: () => openDialog({ kind: 'settings', page: 'browser' }) }
  ]
  const running = state.servers.filter((s) => s.status === 'running' || s.status === 'starting').length
  return (
    <div className="pane-fill browser">
      {state.tabs.length > 1 && (
        <div className="pane-tools browser-tabs" role="tablist" aria-label="Pages">
          {state.tabs.map((t) => (
            <div key={t.id} role="tab" tabIndex={0} aria-selected={t.id === state.active} className={cx('pane-tab', t.id === state.active && 'on')} title={t.url} onClick={() => act('select', t.id)} onKeyDown={(e) => e.key === 'Enter' && act('select', t.id)} onAuxClick={(e) => e.button === 1 && act('close', t.id)}>
              {t.loading ? <Spinner size={12} /> : t.favicon ? <img src={t.favicon} alt="" width={13} height={13} /> : <Globe size={13} />}<span>{t.title || t.url || 'New tab'}</span><button type="button" aria-label="Close tab" onClick={(e) => (e.stopPropagation(), act('close', t.id))}><X size={12} /></button>
            </div>
          ))}
        </div>
      )}
      <div className="pane-tools">
        <IconButton icon={ArrowLeft} size={15} label="Back" disabled={!tab?.canGoBack} onClick={() => act('back')} />
        <IconButton icon={ArrowRight} size={15} label="Forward" disabled={!tab?.canGoForward} onClick={() => act('forward')} />
        <IconButton icon={tab?.loading ? X : RotateCw} size={14} label={tab?.loading ? 'Stop loading' : 'Reload'} disabled={!hasPage} onClick={() => act(tab?.loading ? 'stop' : 'reload')} />
        <form className="address" onSubmit={(e) => { e.preventDefault(); const url = addressOf(typed ?? ''); if (url) open(url); setTyped(undefined); (document.activeElement as HTMLElement | null)?.blur() }}>
          <input value={typed ?? (hasPage ? tab!.url : '')} placeholder="Address, port or search" aria-label="Address" spellCheck={false} onFocus={(e) => (setTyped(hasPage ? tab!.url : ''), requestAnimationFrame(() => e.target.select()))} onBlur={() => setTyped(undefined)} onChange={(e) => setTyped(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), e.currentTarget.blur())} />
        </form>
        <IconButton icon={Crosshair} size={15} label="Pick an element" keys="Ctrl+Shift+S" active={state.picking === true} disabled={!hasPage} onClick={() => void attempt(call('browser.pick', { sessionId: chatId, on: !state.picking }))} />
        <button type="button" className="pick" data-tip="Dev servers" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, servers, { align: 'end', width: 300 })}><Server size={14} />{running > 0 && <span>{running}</span>}<ChevronDown size={12} /></button>
        <IconButton icon={Plus} size={15} label="New tab" onClick={() => open('', true)} />
        <IconButton icon={Ellipsis} size={15} label="Browser menu" onClick={(e) => openMenu(e.currentTarget, more, { align: 'end', width: 320 })} />
      </div>
      {state.picking && <div className="notice-row info">Click an element in the page to add it to your message. Esc stops.</div>}
      {state.busy && <div className="notice-row info"><Spinner size={13} /><div>Claude: {state.busy}</div></div>}
      <div className="browser-area" ref={area}>
        {tab?.error ? <Empty icon={Globe} title="The page did not load" action={<Button onClick={() => act('reload')}>Try again</Button>}>{tab.error}</Empty> : hasPage ? still && covered && <img src={still} alt="" /> : (
          <div className="browser-start">
            <Globe size={26} strokeWidth={1.5} />
            <p className="muted">Enter an address, or start a dev server of this project.</p>
            {state.servers.map((s) => <Button key={s.name} icon={s.status === 'running' ? Globe : Play} onClick={() => (s.status === 'running' && s.port ? open(`http://localhost:${s.port}`) : void server(s.name, 'start'))}>{s.status === 'running' ? `Open ${s.name}` : s.status === 'starting' ? `${s.name} is starting` : `Start ${s.name}`}</Button>)}
            {state.configError && <p className="amber">{state.configError}</p>}
          </div>
        )}
      </div>
    </div>
  )
}

// A real terminal per tab, in the chat's folder.
import { FitAddon } from '@xterm/addon-fit'
import { WebLinksAddon } from '@xterm/addon-web-links'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { MessageSquarePlus, Plus, SquareTerminal, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { TerminalInfo } from '../../shared/types.ts'
import { call, on } from '../lib/api.ts'
import { copy, openWeb, useTerminalText } from '../lib/open.ts'
import { attempt, useApp } from '../state/app.ts'
import { focusBox, insertText } from '../state/chats.ts'
import { Button, Empty, IconButton } from '../ui/basics.tsx'
import { menuAt } from '../ui/menu.tsx'
import { cx } from '../lib/util.ts'

const colour = (name: string): string => getComputedStyle(document.documentElement).getPropertyValue(name).trim()
const palette = (dark: boolean): ConstructorParameters<typeof Terminal>[0] => ({
  theme: {
    background: colour('--main'), foreground: colour('--text'), cursor: colour('--text'), cursorAccent: colour('--main'), selectionBackground: colour('--selection'),
    ...(dark
      ? { black: '#3a3a3a', red: '#f0716b', green: '#6cc391', yellow: '#dcb35c', blue: '#6aabf1', magenta: '#c792dd', cyan: '#5bc2c4', white: '#d6d6d6', brightBlack: '#808080', brightRed: '#ff938d', brightGreen: '#8bdcac', brightYellow: '#f3cf83', brightBlue: '#92c3f8', brightMagenta: '#dcaeee', brightCyan: '#80dadb', brightWhite: '#ffffff' }
      : { black: '#24292e', red: '#c4372f', green: '#1f7a46', yellow: '#8f6400', blue: '#1f6fd0', magenta: '#8a3fa5', cyan: '#127580', white: '#6b6b67', brightBlack: '#77777a', brightRed: '#d9483f', brightGreen: '#2b935a', brightYellow: '#a87600', brightBlue: '#3683e3', brightMagenta: '#a155bd', brightCyan: '#1b8c99', brightWhite: '#3a3a38' })
  }
})

export function TerminalPane({ chatId, active }: { chatId: string; active: boolean }): ReactNode {
  const [list, setList] = useState<TerminalInfo[]>()
  const [at, setAt] = useState<string>()
  const [error, setError] = useState<string>()
  const opening = useRef(false)
  const waiting = useTerminalText((s) => s[chatId])

  const open = async (): Promise<void> => {
    if (opening.current) return
    opening.current = true
    setError(undefined)
    const made = await call('term.open', { sessionId: chatId, cols: 80, rows: 24 }).catch((e: Error) => void setError(e.message))
    opening.current = false
    if (made) {
      setList((l) => [...(l ?? []).filter((t) => t.id !== made.id), made])
      setAt(made.id)
    }
  }
  useEffect(() => {
    let alive = true
    void call('term.list', { sessionId: chatId }).then((l) => {
      if (!alive) return
      setList(l)
      if (l.length) setAt(l.at(-1)!.id)
      else void open()
    }, (e: Error) => setError(e.message))
    const stop = on('terminals', (e) => e.sessionId === chatId && setList(e.list))
    return () => {
      alive = false
      stop()
    }
  }, [chatId])
  const current = list?.find((t) => t.id === at) ?? list?.at(-1)

  // A command from the chat is typed in, and I press Enter myself.
  useEffect(() => {
    if (!waiting || !current) return
    useTerminalText.setState({ [chatId]: '' })
    const timer = setTimeout(() => void attempt(call('term.write', { id: current.id, data: waiting })), 500)
    return () => clearTimeout(timer)
  }, [waiting, current?.id])

  const close = async (id: string): Promise<void> => {
    await attempt(call('term.close', { id }))
    setList((l) => l?.filter((t) => t.id !== id))
  }
  return (
    <div className="pane-fill terminal-pane">
      <div className="pane-tools term-tabs" role="tablist" aria-label="Terminals">
        {(list ?? []).map((t) => (
          <div key={t.id} role="tab" tabIndex={0} aria-selected={t.id === current?.id} className={cx('pane-tab', t.id === current?.id && 'on', t.exited !== undefined && 'muted')} title={t.cwd} onClick={() => setAt(t.id)} onKeyDown={(e) => e.key === 'Enter' && setAt(t.id)} onAuxClick={(e) => e.button === 1 && void close(t.id)}>
            <SquareTerminal size={13} /><span>{t.title}</span><button type="button" aria-label={`Close ${t.title}`} onClick={(e) => (e.stopPropagation(), void close(t.id))}><X size={12} /></button>
          </div>
        ))}
        <IconButton icon={Plus} size={14} label="New terminal" onClick={() => void open()} />
      </div>
      {error && !list?.length ? <Empty icon={SquareTerminal} title="The terminal could not start" action={<Button onClick={() => void open()}>Try again</Button>}>{error}</Empty> : list?.length === 0 && !opening.current ? <Empty icon={SquareTerminal} title="No terminal open" action={<Button onClick={() => void open()}>New terminal</Button>} /> : null}
      {(list ?? []).map((t) => <Screen key={t.id} info={t} chatId={chatId} shown={active && t.id === current?.id} />)}
    </div>
  )
}

export function Screen({ info, chatId, shown }: { info: TerminalInfo; chatId?: string; shown: boolean }): ReactNode {
  const holder = useRef<HTMLDivElement>(null)
  const term = useRef<Terminal>(undefined)
  const fit = useRef<FitAddon>(undefined)
  const [picked, setPicked] = useState('')
  const dark = useApp((s) => (s.settings.theme === 'system' ? s.dark : s.settings.theme === 'dark'))

  useEffect(() => {
    if (!holder.current) return
    const t = new Terminal({ ...palette(dark), fontFamily: getComputedStyle(holder.current).fontFamily, fontSize: 12.5, lineHeight: 1.25, cursorBlink: true, scrollback: 8000, allowProposedApi: false })
    const f = new FitAddon()
    t.loadAddon(f)
    t.loadAddon(new WebLinksAddon((e, url) => void openWeb(chatId, url, e.ctrlKey)))
    t.open(holder.current)
    term.current = t
    fit.current = f
    // Output that arrives while the earlier text loads is kept and shown after it.
    let early: string[] | undefined = []
    const stop = on('terminal', (e) => {
      if (e.id !== info.id) return
      if (e.data) early ? early.push(e.data) : t.write(e.data)
      if (e.exit !== undefined) t.write(`\r\n\x1b[90mEnded${e.exit ? ` with code ${e.exit}` : ''}.${chatId ? ' Press + for a new terminal.' : ''}\x1b[0m\r\n`)
    })
    void call('term.read', { id: info.id }).then((text) => {
      const rest = (early ?? []).join('')
      early = undefined
      t.write(text.endsWith(rest) ? text : text + rest)
    }, () => (early = undefined))
    t.onData((data) => void call('term.write', { id: info.id, data }).catch(() => {}))
    t.onResize(({ cols, rows }) => void call('term.resize', { id: info.id, cols, rows }).catch(() => {}))
    t.onSelectionChange(() => setPicked(t.getSelection()))
    t.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true
      // Ctrl+C copies when something is selected; otherwise it interrupts.
      if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'c' && t.hasSelection()) return copy(t.getSelection()), t.clearSelection(), e.preventDefault(), false
      if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'c') return t.hasSelection() && copy(t.getSelection()), e.preventDefault(), false
      if (e.ctrlKey && e.key.toLowerCase() === 'v') return false
      return true
    })
    const watch = new ResizeObserver(() => holder.current?.offsetParent && f.fit())
    watch.observe(holder.current)
    return () => {
      watch.disconnect()
      stop()
      t.dispose()
    }
  }, [info.id])
  useEffect(() => {
    if (term.current) Object.assign(term.current.options, palette(dark))
  }, [dark])
  useEffect(() => {
    if (!shown) return
    // Never steal focus back from a composer selected before the next frame.
    term.current?.focus()
    const frame = requestAnimationFrame(() => fit.current?.fit())
    return () => cancelAnimationFrame(frame)
  }, [shown])
  const attachPicked = (): void => {
    if (!chatId) return
    insertText(chatId, `\n\`\`\`\n${picked.trim()}\n\`\`\`\n`)
    focusBox(chatId)
    term.current?.clearSelection()
  }
  return (
    <div
      className="terminal" hidden={!shown} data-terminal={info.id}
      onContextMenu={(e) => menuAt(e, [
        { label: 'Copy', disabled: !picked, onPick: () => copy(picked) },
        { label: 'Paste', onPick: () => void navigator.clipboard.readText().then((text) => term.current?.paste(text), () => {}) },
        ...(chatId ? [{ label: 'Add to message', disabled: !picked, onPick: attachPicked }] : []),
        'line',
        { label: 'Clear', onPick: () => term.current?.clear() }
      ])}
    >
      <div className="terminal-holder" ref={holder} />
      {chatId && picked.trim().length > 1 && <Button size="small" icon={MessageSquarePlus} className="terminal-add" onClick={attachPicked}>Add to message</Button>}
    </div>
  )
}

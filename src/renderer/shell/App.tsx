// The window: sidebar, what is open beside it, and everything that lies on top.
import { ArrowLeftToLine } from 'lucide-react'
import { Fragment, lazy, Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import type { Settings } from '../../shared/types.ts'
import { ChatContext } from '../chat/Markdown.tsx'
import { DialogHost } from '../dialogs/Host.tsx'
import { call, on } from '../lib/api.ts'
import { NewSession } from '../pages/NewSession.tsx'
import { ChatArea } from '../panes/Area.tsx'
import { KINDS, PaneContent, paneName } from '../panes/kinds.tsx'
import { attempt, closeDialog, go, openChat, setSidebar, useApp, type View } from '../state/app.ts'
import { attach, focusBox, forgetChat, loadChat, useChats, useMeta, useSideChats } from '../state/chats.ts'
import { makePane, type PaneKind } from '../state/layout.ts'
import { closePane, showPane } from '../state/layouts.ts'
import { Button, Loading } from '../ui/basics.tsx'
import { Tips } from '../ui/dialog.tsx'
import { closeMenu, MenuHost } from '../ui/menu.tsx'
import { Safe } from '../ui/Safe.tsx'
import { cx, drag } from '../lib/util.ts'
import { Bar } from './Bar.tsx'
import { Notices } from './Notices.tsx'
import { DRAG, Sidebar } from './Sidebar.tsx'

const Projects = lazy(() => import('../pages/Projects.tsx').then((m) => ({ default: m.Projects })))
const Sessions = lazy(() => import('../pages/Sessions.tsx').then((m) => ({ default: m.Sessions })))
const Memory = lazy(() => import('../pages/Memory.tsx').then((m) => ({ default: m.Memory })))
const Plugins = lazy(() => import('../pages/Plugins.tsx').then((m) => ({ default: m.Plugins })))
const Servers = lazy(() => import('../pages/Servers.tsx').then((m) => ({ default: m.Servers })))
const Rules = lazy(() => import('../pages/Rules.tsx').then((m) => ({ default: m.Rules })))
const Import = lazy(() => import('../pages/Import.tsx').then((m) => ({ default: m.Import })))

export function App(): ReactNode {
  const mode = useApp((s) => s.mode)
  const view = useApp((s) => s.view)
  const sidebar = useApp((s) => s.sidebar)
  useLook()
  useMainEvents()
  if (mode.chat && mode.pane) return <><PaneWindow chatId={mode.chat} pane={mode.pane} /><Overlays /></>
  const showSidebar = sidebar.open && !mode.chat
  return (
    <>
      <div className="app">
        {showSidebar && (
          <>
            <div className="sidebar-holder" style={{ width: sidebar.width }}><Safe name="Sidebar"><Sidebar /></Safe></div>
            <div className="edge sidebar-edge" onPointerDown={(e) => drag(e, (dx) => setSidebar({ width: Math.min(460, Math.max(220, sidebar.width + dx)) }))} onDoubleClick={() => setSidebar({ width: 277 })} />
            <div className="sidebar-shade" onPointerDown={() => setSidebar({ open: false })} />
          </>
        )}
        <main className="main"><Safe key={view.page} name={view.page}><Suspense fallback={<Loading />}><Page view={view} /></Suspense></Safe></main>
      </div>
      <Overlays />
    </>
  )
}

const Overlays = (): ReactNode => (
  <>
    <Safe name="Dialog" as="nothing" onError={closeDialog}><DialogHost /></Safe>
    <Safe name="Menu" as="nothing" onError={closeMenu}><MenuHost /></Safe>
    <Safe name="Notices" as="nothing"><Notices /></Safe>
    <Safe name="Tips" as="nothing"><Tips /></Safe>
  </>
)

function Page({ view }: { view: View }): ReactNode {
  switch (view.page) {
    case 'new': return <NewSession key={view.key ?? 0} {...(view.folder ? { folder: view.folder } : {})} {...(view.environment ? { environment: view.environment } : {})} {...(view.text ? { text: view.text } : {})} />
    case 'chats': return <Chats view={view} />
    case 'projects': return <Projects {...(view.folder ? { folder: view.folder } : {})} />
    case 'sessions': return <Sessions archived={view.archived === true} />
    case 'memory': return <Memory {...(view.folder ? { folder: view.folder } : {})} {...(view.section ? { section: view.section } : {})} />
    case 'plugins': return <Plugins tab={view.tab ?? 'plugins'} {...(view.folder ? { folder: view.folder } : {})} />
    case 'mcp': return <Servers {...(view.folder ? { folder: view.folder } : {})} />
    case 'rules': return <Rules {...(view.folder ? { folder: view.folder } : {})} />
    case 'import': return <Import />
  }
}

/** One to four chats side by side. */
function Chats({ view }: { view: Extract<View, { page: 'chats' }> }): ReactNode {
  const root = useRef<HTMLDivElement>(null)
  const [dropAt, setDropAt] = useState<{ at: number; half: 'left' | 'right' | 'here' }>()
  const focus = (n: number): void => {
    const now = useApp.getState().view
    if (now.page === 'chats' && now.focus !== n) go({ ...now, focus: n }, true)
  }
  const resize = (n: number) => (e: React.PointerEvent): void => {
    const splits = root.current!.querySelectorAll<HTMLElement>(':scope > .split')
    const [a, b] = [splits[n]!.getBoundingClientRect().width, splits[n + 1]!.getBoundingClientRect().width]
    const both = view.sizes[n]! + view.sizes[n + 1]!
    drag(e, (dx) => {
      const share = Math.min(0.85, Math.max(0.15, (a + dx) / (a + b)))
      const now = useApp.getState().view
      if (now.page === 'chats') go({ ...now, sizes: now.sizes.map((s, i) => (i === n ? both * share : i === n + 1 ? both * (1 - share) : s)) }, true)
    })
  }
  const halfAt = (e: React.DragEvent): 'left' | 'right' | 'here' => {
    const box = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - box.left) / box.width
    return x < 0.3 ? 'left' : x > 0.7 ? 'right' : 'here'
  }
  const drop = (id: string, n: number, half: 'left' | 'right' | 'here'): void => {
    if (view.ids.includes(id)) return focus(view.ids.indexOf(id))
    if (half === 'here') return go({ ...view, ids: view.ids.map((x, i) => (i === n ? id : x)), focus: n })
    if (view.ids.length >= 4) return openChat(id, 'split')
    const at = half === 'left' ? n : n + 1
    go({ page: 'chats', ids: view.ids.toSpliced(at, 0, id), sizes: view.sizes.toSpliced(at, 0, 1), focus: at })
  }
  return (
    <div className="splits" ref={root}>
      {view.ids.map((id, n) => (
        <Fragment key={id}>
          {n > 0 && <div className="edge split-edge" onPointerDown={resize(n - 1)} />}
          <div
            className={cx('split', view.ids.length > 1 && view.focus === n && 'front')} style={{ flexGrow: view.sizes[n] ?? 1 }}
            onDragOver={(e) => e.dataTransfer.types.includes(DRAG) && (e.preventDefault(), setDropAt({ at: n, half: halfAt(e) }))} onDragLeave={(e) => !e.currentTarget.contains(e.relatedTarget as Node) && setDropAt(undefined)}
            onDrop={(e) => {
              const chat = e.dataTransfer.getData(DRAG)
              setDropAt(undefined)
              if (chat) (e.preventDefault(), drop(chat, n, halfAt(e)))
            }}
          >
            <Safe name="Chat"><ChatArea id={id} focused={view.focus === n} first={n === 0} last={n === view.ids.length - 1} alone={view.ids.length === 1} onFocus={() => focus(n)} /></Safe>
            {dropAt?.at === n && <div className={cx('split-drop', dropAt.half)}><i /></div>}
          </div>
        </Fragment>
      ))}
    </div>
  )
}

/** A pane in its own window. */
function PaneWindow({ chatId, pane: id }: { chatId: string; pane: string }): ReactNode {
  const meta = useMeta(chatId)
  const [kind, ...arg] = id.split(':') as [PaneKind, ...string[]]
  const pane = makePane(KINDS[kind] ? kind : 'changes', arg.join(':') || undefined)
  const { icon: Icon } = KINDS[pane.kind]
  useEffect(() => void loadChat(chatId), [chatId])
  useEffect(() => void (document.title = `${paneName(pane)} · ${meta?.title ?? 'MultiCode'}`), [meta?.title])
  return (
    <div className="pane-window">
      <Bar first={false} last>
        <Icon size={15} /><b>{paneName(pane)}</b><span className="muted cut">{meta?.title}</span><span className="grow drag" />
        <Button size="small" icon={ArrowLeftToLine} onClick={() => void attempt(call('window.dockPane', { sessionId: chatId, pane: id }))}>Back to the chat</Button>
      </Bar>
      <div className="pane-body"><ChatContext value={chatId}><div className="pane"><Safe name="Pane" as="pane"><PaneContent chatId={chatId} pane={pane} active /></Safe></div></ChatContext></div>
    </div>
  )
}

const REPLY_FONTS: Record<Settings['replyFont'], string> = { sans: 'var(--ui-font)', serif: 'var(--serif)', mono: 'var(--code-font)' }

/** Puts the appearance settings on the page. */
function useLook(): void {
  const settings = useApp((s) => s.settings)
  const systemDark = useApp((s) => s.dark)
  const dark = settings.theme === 'system' ? systemDark : settings.theme === 'dark'
  useEffect(() => {
    const { dataset: d, style } = document.documentElement
    d['theme'] = dark ? 'dark' : 'light'
    d['font'] = settings.uiFont
    d['width'] = settings.transcriptWidth
    d['motion'] = settings.motion
    d['contrast'] = settings.contrast
    d['code'] = settings.codeTheme
    style.setProperty('--code-font', settings.codeFont || 'Cascadia Mono, Consolas, monospace')
    style.setProperty('--reply-font', REPLY_FONTS[settings.replyFont])
    const now = getComputedStyle(document.documentElement)
    void call('app.theme', { bar: now.getPropertyValue('--main').trim(), symbol: now.getPropertyValue('--text-2').trim() }).catch(() => {})
  }, [settings, dark])
}

function useMainEvents(): void {
  const view = useApp((s) => s.view)
  const mode = useApp((s) => s.mode)
  const side = useSideChats()
  const ids = view.page === 'chats' ? view.ids.flatMap((id) => [id, ...(side[id] ? [side[id]] : [])]) : []
  const focused = view.page === 'chats' ? view.ids[view.focus] : undefined
  const key = JSON.stringify([ids, focused])
  useEffect(() => {
    const report = (): void => void call('window.viewing', { ids, ...(focused ? { focused } : {}) }).catch(() => {})
    report()
    // Chats nobody looks at are loaded again when they open; that keeps memory small.
    const shown = new Set(ids)
    for (const id of Object.keys(useChats.getState().chats)) if (!shown.has(id)) forgetChat(id)
    if (!mode.pane) document.title = 'MultiCode'
    addEventListener('focus', report)
    return () => removeEventListener('focus', report)
  }, [key])
  useEffect(() => {
    const stops = [
      on('show', ({ sessionId, how, pane }) => {
        openChat(sessionId, how === 'split' ? 'split' : 'here')
        // After a rewind the same chat has another history.
        if (useChats.getState().chats[sessionId]) void loadChat(sessionId)
        if (pane) {
          const [kind, ...arg] = pane.split(':') as [PaneKind, ...string[]]
          showPane(sessionId, kind, arg.join(':') || undefined)
        }
      }),
      on('pane', ({ sessionId, pane, open }) => (open ? showPane(sessionId, pane as PaneKind, undefined, undefined, true) : closePane(sessionId, pane))),
      on('picked', ({ sessionId, attachment }) => (attach(sessionId, [attachment]), focusBox(sessionId)))
    ]
    return () => stops.forEach((stop) => stop())
  }, [])
}

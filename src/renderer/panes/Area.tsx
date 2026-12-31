// A chat with its panes: columns, tabs, dragging, resizing and small floating copies.
import { AppWindow, ArrowLeftToLine, ArrowRightToLine, Maximize2, MessageSquare, Minimize2, Plus, X } from 'lucide-react'
import { Fragment, useRef, useState, type ReactNode } from 'react'
import { ChatView, railFits } from '../chat/ChatView.tsx'
import { ChatContext } from '../chat/Markdown.tsx'
import { call } from '../lib/api.ts'
import { attempt, cover } from '../state/app.ts'
import { activate, changeMini, minimise, movePane, openPane, resizeColumns, resizeStacks, type Column, type Corner, type Edge, type Layout, type Pane, type Stack } from '../state/layout.ts'
import { changeLayout, closePane, focusPane, useLayout, useLayouts } from '../state/layouts.ts'
import { Bar } from '../shell/Bar.tsx'
import { IconButton } from '../ui/basics.tsx'
import { menuAt, openMenu, type MenuItem } from '../ui/menu.tsx'
import { cx, drag, useSize } from '../lib/util.ts'
import { Safe } from '../ui/Safe.tsx'
import { KINDS, PaneContent, paneMenu, paneName } from './kinds.tsx'

const DRAG = 'application/x-switchboard-pane'
/** The pane on its way; drop targets need it before the drop. */
let moving: { chatId: string; pane: string } | undefined

/** Shares below 1 in total would leave a gap, so they are drawn as large numbers. */
const grow = (share: number): React.CSSProperties => ({ flexGrow: share * 1000 })

export function ChatArea({ id, focused, first, last, alone, onFocus }: { id: string; focused: boolean; first: boolean; last: boolean; alone: boolean; onFocus(): void }): ReactNode {
  const layout = useLayout(id)
  const railOn = useLayouts((s) => s.rail)
  const root = useRef<HTMLDivElement>(null)
  const { width } = useSize(root)
  const left = layout.hidden ? [] : layout.left
  const right = layout.hidden ? [] : layout.right
  const keys = [...left.map((c) => c.id), 'chat', ...right.map((c) => c.id)]
  const resize = (at: number) => (e: React.PointerEvent): void => {
    const [a, b] = [keys[at]!, keys[at + 1]!]
    const box = (key: string): DOMRect => root.current!.querySelector(`:scope > [data-column="${key}"]`)!.getBoundingClientRect()
    const [from, to] = [box(a), box(b)]
    const uncover = cover()
    drag(e, (dx) => changeLayout(id, (l) => resizeColumns(l, a, b, (from.width + dx) / (from.width + to.width))), uncover)
  }
  // On a narrow window the panes lie over the chat.
  const narrow = width > 0 && width < 640 && left.length + right.length > 0
  const column = (c: Column, isFirst: boolean, isLast: boolean): ReactNode => <ColumnView chatId={id} column={c} layout={layout} first={isFirst} last={isLast} narrow={narrow} />
  return (
    <div className={cx('area', narrow && 'narrow')} ref={root} onPointerDownCapture={onFocus}>
      {left.map((c, n) => <Fragment key={c.id}><div className="column" data-column={c.id} style={grow(c.size)}>{column(c, first && n === 0, false)}</div><div className="edge" onPointerDown={resize(n)} /></Fragment>)}
      <div className="column chat-holder" data-column="chat" style={grow(layout.chat)}>
        <ChatView id={id} focused={focused && !layout.focus} first={first && left.length === 0} last={last && right.length === 0} alone={alone} onFocus={onFocus} />
        <DropZones chatId={id} chat />
      </div>
      {right.map((c, n) => <Fragment key={c.id}><div className="edge" onPointerDown={resize(left.length + n)} /><div className="column" data-column={c.id} style={grow(c.size)}>{column(c, false, last && n === right.length - 1)}</div></Fragment>)}
      {!railFits(width, alone, left.length + right.length > 0, railOn) && <MiniPanes chatId={id} />}
    </div>
  )
}

function ColumnView({ chatId, column, layout, first, last, narrow }: { chatId: string; column: Column; layout: Layout; first: boolean; last: boolean; narrow: boolean }): ReactNode {
  const root = useRef<HTMLDivElement>(null)
  const resize = (at: number) => (e: React.PointerEvent): void => {
    const [a, b] = [column.stacks[at]!, column.stacks[at + 1]!]
    const height = (s: Stack): number => root.current!.querySelector(`[data-stack="${s.id}"]`)!.getBoundingClientRect().height
    const [from, to] = [height(a), height(b)]
    const uncover = cover()
    drag(e, (_, dy) => changeLayout(chatId, (l) => resizeStacks(l, a.id, b.id, (from + dy) / (from + to))), uncover)
  }
  return (
    <div className="stacks" ref={root}>
      {column.stacks.map((s, n) => (
        <Fragment key={s.id}>
          {n > 0 && <div className="edge flat" onPointerDown={resize(n - 1)} />}
          <StackView chatId={chatId} stack={s} focus={layout.focus} top={n === 0} first={first && n === 0} last={last && n === 0} narrow={narrow} />
        </Fragment>
      ))}
    </div>
  )
}

function tabMenu(chatId: string, pane: Pane): MenuItem[] {
  return [
    { label: 'Minimise', icon: Minimize2, disabled: pane.kind === 'empty', onPick: () => changeLayout(chatId, (l) => minimise(l, pane.id)) },
    { label: 'Open in its own window', icon: AppWindow, disabled: pane.kind === 'empty' || pane.kind === 'side', onPick: () => popOut(chatId, pane) },
    { label: 'Move to the left of the chat', icon: ArrowLeftToLine, onPick: () => changeLayout(chatId, (l) => movePane(l, pane.id, { chat: 'left' })) },
    { label: 'Move to the right of the chat', icon: ArrowRightToLine, onPick: () => changeLayout(chatId, (l) => movePane(l, pane.id, { chat: 'right' })) },
    'line',
    { label: 'Close', icon: X, hint: 'Ctrl+\\', onPick: () => closePane(chatId, pane.id) }
  ]
}
const popOut = (chatId: string, pane: Pane): void => {
  closePane(chatId, pane.id)
  void attempt(call('window.open', { sessionId: chatId, pane: pane.id }))
}

function StackView({ chatId, stack, focus, top, first, last, narrow }: { chatId: string; stack: Stack; focus: string | undefined; top: boolean; first: boolean; last: boolean; narrow: boolean }): ReactNode {
  const [before, setBefore] = useState<string>()
  const focused = stack.panes.some((p) => p.id === focus)
  return (
    <section className={cx('stack', focused && 'focused')} data-stack={stack.id} style={grow(stack.size)} onPointerDownCapture={(e) => !(e.target as Element).closest('.pane-tab, .icon-button') && focusPane(chatId, stack.active)}>
      <Bar first={first} last={last} className={cx('pane-bar', !top && 'low')}>
        <div className="tabs" role="tablist" onDragLeave={() => setBefore(undefined)}>
          {stack.panes.map((pane) => {
            const Icon = KINDS[pane.kind].icon
            const on = pane.id === stack.active
            return pane.kind === 'empty' ? null : (
              <div
                key={pane.id} role="tab" tabIndex={0} aria-selected={on} className={cx('pane-tab', on && 'on', before === pane.id && 'before')} draggable data-pane={pane.id} title={paneName(pane)}
                onClick={() => changeLayout(chatId, (l) => activate(l, pane.id))} onAuxClick={(e) => e.button === 1 && closePane(chatId, pane.id)} onKeyDown={(e) => e.key === 'Enter' && changeLayout(chatId, (l) => activate(l, pane.id))} onContextMenu={(e) => menuAt(e, tabMenu(chatId, pane))}
                onDragStart={(e) => {
                  moving = { chatId, pane: pane.id }
                  e.dataTransfer.setData(DRAG, pane.id)
                  e.dataTransfer.effectAllowed = 'move'
                  // The drop zones appear after the browser has made its picture of the tab.
                  setTimeout(() => document.body.classList.add('moving-pane'), 0)
                  uncoverDrag = cover()
                }}
                onDragEnd={endDrag} onDragOver={(e) => moving?.chatId === chatId && (e.preventDefault(), setBefore(pane.id))}
                onDrop={(e) => {
                  if (moving?.chatId !== chatId) return
                  e.preventDefault()
                  const { pane: from } = moving
                  setBefore(undefined)
                  endDrag()
                  if (from !== pane.id) changeLayout(chatId, (l) => movePane(l, from, { stack: stack.id, edge: 'center', before: pane.id }))
                }}
              >
                <Icon size={14} /><span>{paneName(pane)}</span>
                <button type="button" aria-label={`Close ${paneName(pane)}`} onClick={(e) => (e.stopPropagation(), closePane(chatId, pane.id))}><X size={12} /></button>
              </div>
            )
          })}
        </div>
        <IconButton icon={Plus} label="Open a pane" onClick={(e) => openMenu(e.currentTarget, paneMenu(chatId), { align: 'end', width: 250 })} />
        <span className="grow drag" />
        {narrow && top && <IconButton icon={MessageSquare} label="Back to the chat" onClick={() => changeLayout(chatId, (l) => ({ ...l, hidden: true }))} />}
        {stack.panes.length === 1 && stack.panes[0]!.kind === 'empty' && <IconButton icon={X} label="Close panel" onClick={() => closePane(chatId, stack.panes[0]!.id)} />}
      </Bar>
      <div className="pane-body">
        {stack.panes.map((pane) => (
          // Terminals and pages keep running while another tab is in front.
          <div key={pane.id} className="pane" hidden={pane.id !== stack.active} role="tabpanel" aria-label={paneName(pane)} data-pane-body={pane.id}>
            {(pane.id === stack.active || pane.kind === 'terminal' || pane.kind === 'browser' || pane.kind === 'files' || pane.kind === 'changes') && <ChatContext value={chatId}><Safe name="Pane" as="pane"><PaneContent chatId={chatId} pane={pane} active={pane.id === stack.active} /></Safe></ChatContext>}
          </div>
        ))}
        <DropZones chatId={chatId} stack={stack.id} />
      </div>
    </section>
  )
}

let uncoverDrag: (() => void) | undefined
const endDrag = (): void => {
  moving = undefined
  document.body.classList.remove('moving-pane')
  uncoverDrag?.()
  uncoverDrag = undefined
}

/** Shown while a tab is dragged; the edge under the pointer says where it will go. */
function DropZones({ chatId, stack, chat }: { chatId: string; stack?: string; chat?: boolean }): ReactNode {
  const [edge, setEdge] = useState<Edge>()
  const edgeAt = (e: React.DragEvent): Edge => {
    const box = e.currentTarget.getBoundingClientRect()
    const x = (e.clientX - box.left) / box.width
    const y = (e.clientY - box.top) / box.height
    if (chat) return x < 0.5 ? 'left' : 'right'
    if (x > 0.28 && x < 0.72 && y > 0.28 && y < 0.72) return 'center'
    const near: [number, Edge][] = [[x, 'left'], [1 - x, 'right'], [y, 'top'], [1 - y, 'bottom']]
    return near.sort((a, b) => a[0] - b[0])[0]![1]
  }
  return (
    <div
      className="drop-zones" onDragLeave={() => setEdge(undefined)}
      onDragOver={(e) => {
        if (moving?.chatId !== chatId) return
        e.preventDefault()
        setEdge(edgeAt(e))
      }}
      onDrop={(e) => {
        if (moving?.chatId !== chatId) return
        e.preventDefault()
        const { pane } = moving
        const at = edgeAt(e)
        setEdge(undefined)
        endDrag()
        changeLayout(chatId, (l) => movePane(l, pane, chat ? { chat: at === 'left' ? 'left' : 'right' } : { stack: stack!, edge: at }))
      }}
    >
      {edge && <i className={edge} />}
    </div>
  )
}

// ---------------------------------------------------------------- minimised panes

const place: Record<Corner, React.CSSProperties> = { 'top-left': { left: 14, top: 56 }, 'top-right': { right: 14, top: 56 }, 'bottom-left': { left: 14, bottom: 14 }, 'bottom-right': { right: 14, bottom: 14 } }

export function MiniPanes({ chatId, docked }: { chatId: string; docked?: boolean }): ReactNode {
  const layout = useLayout(chatId)
  const root = useRef<HTMLDivElement>(null)
  if (!layout.mini.length) return null
  // With the details beside the chat, small panes sit below them.
  return (
    <div ref={root} className={cx('minis', docked && 'docked')}>
      {layout.mini.map(({ pane, corner, width, height }) => {
        const Icon = KINDS[pane.kind].icon
        const start = (e: React.PointerEvent): void => {
          if ((e.target as Element).closest('button')) return
          const card = (e.currentTarget as HTMLElement).parentElement!
          drag(e, (dx, dy) => (card.style.transform = `translate(${dx}px, ${dy}px)`), (moved, up) => {
            card.style.transform = ''
            const box = root.current?.parentElement?.getBoundingClientRect()
            if (!moved || !box) return
            const next = `${up.clientY < box.top + box.height / 2 ? 'top' : 'bottom'}-${up.clientX < box.left + box.width / 2 ? 'left' : 'right'}` as Corner
            changeLayout(chatId, (l) => changeMini(l, pane.id, { corner: next }))
          })
        }
        const grow = (e: React.PointerEvent): void => {
          const sx = corner.endsWith('right') ? -1 : 1
          const sy = corner.startsWith('bottom') ? -1 : 1
          drag(e, (dx, dy) => changeLayout(chatId, (l) => changeMini(l, pane.id, { width: Math.min(720, Math.max(220, width + dx * sx)), height: Math.min(560, Math.max(120, height + dy * sy)) })))
        }
        return (
          <div key={pane.id} className={cx('mini', corner)} style={docked ? { height } : { ...place[corner], width, height }} data-mini={pane.id}>
            <div className="mini-head" onPointerDown={docked ? undefined : start}>
              <Icon size={13} /><span className="cut">{paneName(pane)}</span><span className="grow" />
              <IconButton icon={Maximize2} size={13} className="small" label="Expand" onClick={() => changeLayout(chatId, (l) => openPane(l, pane))} />
              <IconButton icon={X} size={13} className="small" label="Close" onClick={() => closePane(chatId, pane.id)} />
            </div>
            <div className="mini-body"><ChatContext value={chatId}><Safe name="Pane" as="pane"><PaneContent chatId={chatId} pane={pane} active /></Safe></ChatContext></div>
            {!docked && <i className="mini-grip" onPointerDown={grow} />}
          </div>
        )
      })}
    </div>
  )
}

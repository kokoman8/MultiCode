// Quoting: text I mark in a chat can go into the message box with one click.
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { Copy, Quote, X } from 'lucide-react'
import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { copy } from '../lib/open.ts'
import { draftOf, focusBox, setDraft, type QuoteReply } from '../state/chats.ts'
import { IconButton } from '../ui/basics.tsx'
import { menuAt } from '../ui/menu.tsx'

interface Spot { rect: DOMRect; text: string; left: number; top: number }

/** The marked text, when all of it lies in this part of the window. */
function marked(area: HTMLElement): { text: string; range: Range } | undefined {
  const selection = getSelection()
  if (!selection || selection.isCollapsed || !selection.rangeCount) return undefined
  const range = selection.getRangeAt(0)
  const text = selection.toString().trim()
  // A triple click ends at the start of whatever comes next, which may be outside.
  const inside = area.contains(selection.anchorNode) && (area.contains(selection.focusNode) || selection.focusOffset === 0)
  return text && inside ? { text, range } : undefined
}

/** Right click on marked text; anything else keeps the menu it has. */
export function quoteMenu(e: MouseEvent<HTMLElement>, chatId: string): void {
  const found = marked(e.currentTarget)
  const rect = found?.range.getBoundingClientRect()
  if (found && rect) menuAt(e, [{ label: 'Quote', icon: Quote, onPick: () => beginQuote(chatId, found.text, rect) }, { label: 'Copy', icon: Copy, onPick: () => copy(found.text) }])
}

export function QuoteBar({ chatId, area }: { chatId: string; area: RefObject<HTMLElement | null> }): ReactNode {
  const [spot, setSpot] = useState<Spot>()
  const down = useRef(false)
  useEffect(() => {
    const look = (): void => {
      const box = area.current
      const found = box && !down.current ? marked(box) : undefined
      if (!box || !found) return setSpot(undefined)
      const rects = [...found.range.getClientRects()].filter((r) => r.width > 0)
      const [first, frame] = [rects[0], box.getBoundingClientRect()]
      const last = rects.at(-1)
      if (!first || !last || last.bottom < frame.top || first.top > frame.bottom) return setSpot(undefined)
      // Above the first line; below the last one when there is no room.
      const above = first.top - 38 >= frame.top
      setSpot({ rect: found.range.getBoundingClientRect(), text: found.text, left: Math.min(Math.max(first.left, frame.left + 8), frame.right - 130) - frame.left, top: (above ? first.top - 38 : Math.min(last.bottom + 6, frame.bottom - 38)) - frame.top })
    }
    const press = (e: PointerEvent): void => {
      if ((e.target as Element | null)?.closest?.('.quote-bar')) return
      down.current = true
      setSpot(undefined)
    }
    // The selection is settled only after the button is up.
    const release = (): void => {
      down.current = false
      setTimeout(look, 0)
    }
    const box = area.current
    addEventListener('pointerdown', press, true)
    addEventListener('pointerup', release, true)
    addEventListener('pointercancel', release, true)
    document.addEventListener('selectionchange', look)
    box?.addEventListener('scroll', look, { passive: true })
    return () => {
      removeEventListener('pointerdown', press, true)
      removeEventListener('pointerup', release, true)
      removeEventListener('pointercancel', release, true)
      document.removeEventListener('selectionchange', look)
      box?.removeEventListener('scroll', look)
    }
  }, [area])
  useEffect(() => () => {
    if (useEditor.getState().active?.chatId === chatId) useEditor.setState({ active: undefined })
  }, [chatId])
  const editor = useEditor(s => s.active)
  if (editor?.chatId === chatId) return <Reply key={editor.id} item={editor} />
  if (!spot) return null
  const done = (): void => (getSelection()?.removeAllRanges(), setSpot(undefined))
  return (
    // A press must not take the selection away before the click arrives.
    <div className="quote-bar" role="toolbar" aria-label="Marked text" style={{ left: spot.left, top: spot.top }} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
      <button type="button" onClick={() => (beginQuote(chatId, spot.text, spot.rect), done())}><Quote size={14} /> Quote</button>
      <IconButton icon={Copy} size={14} className="small" label="Copy" onClick={() => (copy(spot.text), done())} />
    </div>
  )
}

type Editor = QuoteReply & { chatId: string; rect: DOMRect }
const useEditor = create<{ active?: Editor }>(() => ({}))

function beginQuote(chatId: string, source: string, rect: DOMRect): void {
  useEditor.setState({ active: { chatId, rect, source, reply: '', id: crypto.randomUUID() } })
}

function Reply({ item }: { item: Editor }): ReactNode {
  const { chatId, id, rect, source } = item
  const [reply, setReply] = useState(item.reply)
  const panel = useRef<HTMLDivElement>(null)
  const editing = draftOf(chatId).quotes?.some(q => q.id === id)
  const close = () => {
    useEditor.setState({ active: undefined })
    focusBox(chatId)
  }
  const add = () => {
    if (!reply.trim()) return
    const quotes = draftOf(chatId).quotes ?? []
    const card = { id, source, reply: reply.trim() }
    setDraft(chatId, { quotes: editing ? quotes.map(q => q.id === id ? card : q) : [...quotes, card] })
    close()
  }
  useEffect(() => {
    const box = panel.current!
    const place = () => {
      const w = box.offsetWidth, h = box.offsetHeight
      const right = rect.right + w + 16 <= innerWidth
      const left = rect.left >= w + 16
      const x = right ? rect.right + 8 : left ? rect.left - w - 8 : rect.left
      const y = right || left ? rect.top : rect.bottom + h + 16 <= innerHeight ? rect.bottom + 8 : rect.top - h - 8
      box.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px'
      box.style.top = Math.max(8, Math.min(y, innerHeight - h - 8)) + 'px'
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(box)
    window.addEventListener('resize', place)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', place)
    }
  }, [rect])
  return createPortal(
    <div className="quote-editor" role="dialog" aria-label="Reply to quote" ref={panel} onKeyDown={e => {
      e.stopPropagation()
      if (e.nativeEvent.isComposing) return
      if (e.key === 'Escape') close()
    }}>
      <header><Quote size={15} /> Reply to quote<span className="grow" /><IconButton icon={X} label="Cancel quote" onClick={close} /></header>
      <blockquote>{source}</blockquote>
      <textarea autoFocus aria-label="Quote reply" placeholder="Write a reply..." rows={3} value={reply}
        onChange={e => setReply(e.target.value)}
        onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !e.nativeEvent.isComposing) {
            e.preventDefault()
            add()
          }
        }} />
      <footer><small>Shift+Enter for a new line</small><span className="grow" />
        <button type="button" disabled={!reply.trim()} onClick={add}>{editing ? 'Save reply' : 'Add to draft'}</button>
      </footer>
    </div>, document.body)
}

export function QuoteCards({ chatId, quotes }: { chatId: string; quotes: QuoteReply[] }): ReactNode {
  return <div className="quote-cards">{quotes.map(q => <div key={q.id}>
    <Quote size={15} />
    <button type="button" aria-label="Edit quote" title={q.source + '\n\n' + q.reply}
      onClick={e => useEditor.setState({ active: { ...q, chatId, rect: e.currentTarget.getBoundingClientRect() } })}>
      <small className="cut">{q.source}</small><span className="cut">{q.reply}</span>
    </button>
    <IconButton icon={X} size={14} label="Remove quote" onClick={() => setDraft(chatId, { quotes: quotes.filter(other => other.id !== q.id) })} />
  </div>)}</div>
}

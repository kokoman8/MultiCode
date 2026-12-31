// Quoting: text I mark in a chat can go into the message box with one click.
import { Copy, Quote } from 'lucide-react'
import { useEffect, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { copy } from '../lib/open.ts'
import { quoteText } from '../state/chats.ts'
import { IconButton } from '../ui/basics.tsx'
import { menuAt } from '../ui/menu.tsx'

interface Spot { text: string; left: number; top: number }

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
  if (found) menuAt(e, [{ label: 'Quote', icon: Quote, onPick: () => quoteText(chatId, found.text) }, { label: 'Copy', icon: Copy, onPick: () => copy(found.text) }])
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
      setSpot({ text: found.text, left: Math.min(Math.max(first.left, frame.left + 8), frame.right - 130) - frame.left, top: (above ? first.top - 38 : Math.min(last.bottom + 6, frame.bottom - 38)) - frame.top })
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
  if (!spot) return null
  const done = (): void => (getSelection()?.removeAllRanges(), setSpot(undefined))
  return (
    // A press must not take the selection away before the click arrives.
    <div className="quote-bar" role="toolbar" aria-label="Marked text" style={{ left: spot.left, top: spot.top }} onPointerDown={(e) => e.preventDefault()} onMouseDown={(e) => e.preventDefault()}>
      <button type="button" onClick={() => (quoteText(chatId, spot.text), done())}><Quote size={14} /> Quote</button>
      <IconButton icon={Copy} size={14} className="small" label="Copy" onClick={() => (copy(spot.text), done())} />
    </div>
  )
}

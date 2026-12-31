// Menus and popovers. One menu is open at a time; it can have submenus.
import { Check, ChevronRight, Search, type LucideIcon } from 'lucide-react'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { create } from 'zustand'
import { cover } from '../state/app.ts'
import { cx, digitOf, fuzzy, useLatest } from '../lib/util.ts'

export type MenuItem =
  | 'line'
  | { heading: string; right?: ReactNode }
  | { custom: ReactNode }
  | {
      label: string
      icon?: LucideIcon
      note?: ReactNode
      detail?: string
      hint?: string
      checked?: boolean
      disabled?: boolean | string
      danger?: boolean
      items?: MenuItem[]
      /** Stays open after a click, for switches. */
      stay?: boolean
      onPick?(): void
      /** Small button at the end of the row. */
      extra?: { icon: LucideIcon; label: string; onPick(): void }
    }

type Anchor = Element | { x: number; y: number }
export interface MenuOptions {
  side?: 'top' | 'bottom' | 'right'
  align?: 'start' | 'end'
  search?: string
  width?: number
  label?: string
  /** Numbers 1 to 9 pick an item and are shown beside it. */
  numbers?: boolean
  /** Tells an open menu that its items changed, for lists that arrive later. */
  watch?(changed: () => void): () => void
}
interface OpenMenu extends MenuOptions {
  anchor: Anchor
  items: MenuItem[] | (() => MenuItem[])
}

const useMenu = create<{ menu?: OpenMenu }>()(() => ({}))
export const closeMenu = (): void => useMenu.setState({ menu: undefined })
export function openMenu(anchor: Anchor, items: MenuItem[] | (() => MenuItem[]), options: MenuOptions = {}): void {
  // A second click on the button closes its menu.
  if (anchor instanceof Element && useMenu.getState().menu?.anchor === anchor) return closeMenu()
  useMenu.setState({ menu: { anchor, items, ...options } })
}
export const menuAt = (event: { clientX: number; clientY: number; preventDefault(): void; stopPropagation(): void }, items: MenuItem[] | (() => MenuItem[])): void => {
  event.preventDefault()
  event.stopPropagation()
  openMenu({ x: event.clientX, y: event.clientY }, items, { side: 'bottom', align: 'start' })
}

interface Box {
  left: number
  top: number
  right: number
  bottom: number
}
const boxOf = (anchor: Anchor): Box => (anchor instanceof Element ? anchor.getBoundingClientRect() : { left: anchor.x, right: anchor.x, top: anchor.y, bottom: anchor.y })

/** Finds a place on screen next to the anchor. */
export function placeBeside(box: Box, size: { width: number; height: number }, side: 'top' | 'bottom' | 'right', align: 'start' | 'end', gap = 6): { left: number; top: number; maxHeight: number } {
  const { innerWidth: w, innerHeight: h } = window
  const edge = 8
  const fit = (value: number, length: number, limit: number): number => Math.max(edge, Math.min(value, limit - length - edge))
  if (side === 'right') {
    const right = box.right + gap + size.width <= w - edge
    const left = right ? box.right + gap : box.left - gap - size.width
    return { left: fit(left, size.width, w), top: fit(align === 'end' ? box.bottom - size.height : box.top, Math.min(size.height, h - 2 * edge), h), maxHeight: h - 2 * edge }
  }
  const above = box.top - gap - edge
  const below = h - box.bottom - gap - edge
  const up = side === 'top' ? above >= Math.min(size.height, 200) || above > below : below < Math.min(size.height, 200) && above > below
  const room = up ? above : below
  const height = Math.min(size.height, room)
  return { left: fit(align === 'end' ? box.right - size.width : box.left, size.width, w), top: up ? box.top - gap - height : box.bottom + gap, maxHeight: room }
}

function usePlace(anchor: Anchor | Box, side: 'top' | 'bottom' | 'right', align: 'start' | 'end', deps: unknown[]): { ref: React.RefObject<HTMLDivElement | null>; style: React.CSSProperties } {
  const ref = useRef<HTMLDivElement>(null)
  const [style, setStyle] = useState<React.CSSProperties>({ opacity: 0, left: 0, top: 0 })
  useLayoutEffect(() => {
    const element = ref.current
    if (!element) return
    const place = (): void => {
      const box = 'left' in anchor ? anchor : boxOf(anchor)
      const { width } = element.getBoundingClientRect()
      const { left, top, maxHeight } = placeBeside(box, { width, height: element.scrollHeight + 2 }, side, align)
      setStyle({ left, top, maxHeight })
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(element)
    return () => observer.disconnect()
  }, deps)
  return { ref, style }
}

/** Any content in a floating card; closes on a click outside and on Esc. */
export function Popover({ anchor, side = 'top', align = 'start', onClose, className, children, label }: { anchor: Anchor; side?: 'top' | 'bottom' | 'right'; align?: 'start' | 'end'; onClose(): void; className?: string; children: ReactNode; label: string }): ReactNode {
  const { ref, style } = usePlace(anchor, side, align, [anchor, side, align])
  const close = useLatest(onClose)
  useEffect(() => {
    const uncover = cover()
    const back = document.activeElement
    ref.current?.focus()
    const down = (e: PointerEvent): void => {
      const target = e.target as Element
      if (ref.current?.contains(target) || (anchor instanceof Element && anchor.contains(target)) || target.closest?.('.menu, .dialog-layer')) return
      close.current()
    }
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || useMenu.getState().menu) return
      e.preventDefault()
      e.stopPropagation()
      close.current()
    }
    addEventListener('pointerdown', down, true)
    addEventListener('keydown', key, true)
    return () => {
      uncover()
      removeEventListener('pointerdown', down, true)
      removeEventListener('keydown', key, true)
      if (back instanceof HTMLElement && ref.current?.contains(document.activeElement)) back.focus()
    }
  }, [])
  return createPortal(
    <div ref={ref} tabIndex={-1} role="dialog" aria-label={label} className={cx('popover', className)} style={style}>
      {children}
    </div>,
    document.body
  )
}

export function MenuHost(): ReactNode {
  const menu = useMenu((s) => s.menu)
  return menu ? createPortal(<OpenedMenu key={String(performance.now())} menu={menu} />, document.body) : null
}

function OpenedMenu({ menu }: { menu: OpenMenu }): ReactNode {
  const root = useRef<HTMLDivElement>(null)
  // Asked while drawing: when the effects run, the panel already has the focus.
  const [back] = useState(() => document.activeElement)
  useEffect(() => {
    const uncover = cover()
    const down = (e: PointerEvent): void => {
      const target = e.target as Element
      if (target.closest?.('.menu') || (menu.anchor instanceof Element && menu.anchor.contains(target))) return
      closeMenu()
    }
    const away = (): void => closeMenu()
    addEventListener('pointerdown', down, true)
    addEventListener('blur', away)
    addEventListener('resize', away)
    return () => {
      uncover()
      removeEventListener('pointerdown', down, true)
      removeEventListener('blur', away)
      removeEventListener('resize', away)
      if (back instanceof HTMLElement && back.isConnected && (document.activeElement === document.body || document.activeElement?.closest('.menu'))) back.focus()
    }
  }, [])
  return (
    <div ref={root}>
      <Panel items={menu.items} anchor={menu.anchor} side={menu.side ?? 'bottom'} align={menu.align ?? 'start'} search={menu.search} width={menu.width} numbers={menu.numbers} watch={menu.watch} label={menu.label ?? 'Menu'} onBack={closeMenu} />
    </div>
  )
}

type Pickable = Extract<MenuItem, { label: string }>
const isPickable = (item: MenuItem): item is Pickable => typeof item === 'object' && 'label' in item

function Panel({ items: source, anchor, side, align, search, width, numbers, watch, label, onBack }: { items: OpenMenu['items']; anchor: Anchor | Box; side: 'top' | 'bottom' | 'right'; align: 'start' | 'end'; search?: string | undefined; width?: number | undefined; numbers?: boolean | undefined; watch?: MenuOptions['watch'] | undefined; label: string; onBack(): void }): ReactNode {
  const [, redraw] = useState(0)
  const all = typeof source === 'function' ? source() : source
  const [query, setQuery] = useState('')
  const items = useMemo(() => (query ? all.filter(isPickable).flatMap((item) => { const score = fuzzy(`${item.label} ${item.detail ?? ''}`, query); return score === undefined ? [] : [{ item, score }] }).sort((a, b) => b.score - a.score).map((m) => m.item) : all), [query, all])
  const pickable = items.filter(isPickable)
  const [at, setAt] = useState(() => Math.max(-1, search ? 0 : pickable.findIndex((i) => i.checked)))
  const [sub, setSub] = useState<{ item: Pickable; box: Box }>()
  const { ref, style } = usePlace(anchor, side, align, [anchor, items.length, query])
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined)
  const rows = useRef(new Map<Pickable, HTMLElement>())
  // Every draw may make new items, so what happens later has to look at the newest.
  const newest = useRef(pickable)
  newest.current = pickable

  useEffect(() => {
    if (!search) ref.current?.focus()
    const stop = watch?.(() => redraw((n) => n + 1))
    return () => (clearTimeout(timer.current), stop?.())
  }, [])
  // The items arrived after the menu was opened.
  const empty = pickable.length === 0
  useEffect(() => {
    if (!empty && at < 0 && watch) setAt(pickable.findIndex((i) => i.checked))
  }, [empty])
  useEffect(() => void rows.current.get(pickable[at]!)?.scrollIntoView({ block: 'nearest' }), [at])

  const openSub = (item: Pickable): void => {
    const row = rows.current.get(item)
    if (row) setSub({ item, box: row.getBoundingClientRect() })
  }
  const pick = (item: Pickable | undefined): void => {
    if (!item || item.disabled) return
    if (item.items) return openSub(item)
    if (item.stay) {
      item.onPick?.()
      return redraw((n) => n + 1)
    }
    closeMenu()
    item.onPick?.()
  }
  const move = (by: number): void => {
    if (!pickable.length) return
    let next = at
    for (let n = 0; n < pickable.length; n++) {
      next = (next + by + pickable.length) % pickable.length
      if (!pickable[next]!.disabled) break
    }
    setSub(undefined)
    setAt(next)
  }
  const onKey = (e: React.KeyboardEvent): void => {
    e.stopPropagation()
    if (sub && document.activeElement?.closest('.menu') !== ref.current) return
    if (e.key === 'ArrowDown') move(1)
    else if (e.key === 'ArrowUp') move(at < 0 ? 0 : -1)
    else if (e.key === 'Home' && !search) setAt(0)
    else if (e.key === 'End' && !search) setAt(pickable.length - 1)
    else if (e.key === 'Enter' || (e.key === ' ' && !search)) pick(pickable[at])
    else if (e.key === 'ArrowRight' && pickable[at]?.items && !query) openSub(pickable[at]!)
    else if (e.key === 'ArrowLeft' && side === 'right' && !query) onBack()
    else if (e.key === 'Escape' || e.key === 'Tab') onBack()
    else if (digitOf(e) && !search && !e.ctrlKey && !e.altKey) pick(pickable.filter((i) => !i.disabled)[digitOf(e) - 1])
    else return
    e.preventDefault()
  }

  let number = 0
  return (
    <>
      <div ref={ref} tabIndex={-1} role="menu" aria-label={label} className="menu" style={{ ...style, ...(width ? { width } : {}) }} onKeyDown={onKey}>
        {search && (
          <label className="menu-search">
            <Search size={14} />
            <input autoFocus value={query} placeholder={search} spellCheck={false} onChange={(e) => (setQuery(e.target.value), setAt(0))} />
          </label>
        )}
        {items.map((item, n) => {
          if (item === 'line') return <hr key={n} />
          if ('heading' in item) return <div key={n} className="menu-heading">{item.heading}{item.right}</div>
          if ('custom' in item) return <div key={n} className="menu-custom">{item.custom}</div>
          const index = pickable.indexOf(item)
          const digit = item.disabled ? 0 : ++number
          const Icon = item.icon
          const why = typeof item.disabled === 'string' ? item.disabled : undefined
          return (
            <div
              key={n} ref={(el) => void (el ? rows.current.set(item, el) : rows.current.delete(item))}
              role={item.checked === undefined ? 'menuitem' : 'menuitemradio'} aria-checked={item.checked} aria-disabled={Boolean(item.disabled)} aria-haspopup={item.items ? 'menu' : undefined}
              className={cx('menu-item', index === at && 'at', item.danger && 'danger', sub?.item.label === item.label && 'at')}
              onPointerMove={() => {
                if (at !== index) setAt(index)
                clearTimeout(timer.current)
                timer.current = setTimeout(() => {
                  const now = newest.current[index]
                  if (now?.items && !now.disabled) openSub(now)
                  else setSub(undefined)
                }, 120)
              }}
              onClick={(e) => (e.stopPropagation(), pick(item))}
            >
              {Icon && <Icon size={16} className="menu-icon" />}
              <span className="menu-text">
                <span className="menu-label">{item.label}{item.note}</span>
                {(why ?? item.detail) && <span className="menu-detail">{why ?? item.detail}</span>}
              </span>
              {item.hint && <span className="menu-hint">{item.hint}</span>}
              {item.extra && <button type="button" className="menu-extra" aria-label={item.extra.label} data-tip={item.extra.label} onClick={(e) => (e.stopPropagation(), closeMenu(), item.extra!.onPick())}><item.extra.icon size={14} /></button>}
              {item.checked ? <Check size={16} className="menu-check" /> : numbers && !item.items && digit > 0 && digit < 10 ? <span className="menu-hint">{digit}</span> : null}
              {item.items && <ChevronRight size={14} className="menu-more" />}
            </div>
          )
        })}
        {items.length === 0 && <div className="menu-none">Nothing found</div>}
      </div>
      {sub?.item.items && (
        <Panel
          key={sub.item.label} items={() => (pickable.find((i) => i.label === sub.item.label) ?? sub.item).items ?? []} anchor={sub.box} side="right" align={sub.box.top > innerHeight / 2 ? 'end' : 'start'} numbers={numbers} label={sub.item.label}
          onBack={() => {
            setSub(undefined)
            ref.current?.focus()
          }}
        />
      )}
    </>
  )
}

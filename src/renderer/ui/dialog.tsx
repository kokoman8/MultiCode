// Windows inside the window, and the small labels that explain buttons.
import { X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { cover } from '../state/app.ts'
import { cx, useLatest } from '../lib/util.ts'
import { IconButton, Keys } from './basics.tsx'

const layers: symbol[] = []

export function DialogFrame({ title, onClose, children, className, footer, bare }: { title: string; onClose(): void; children: ReactNode; className?: string; footer?: ReactNode; bare?: boolean }): ReactNode {
  const ref = useRef<HTMLDivElement>(null)
  const close = useLatest(onClose)
  useEffect(() => {
    const me = Symbol(title)
    layers.push(me)
    const uncover = cover()
    const back = document.activeElement
    if (!ref.current?.contains(document.activeElement)) (ref.current?.querySelector<HTMLElement>('[autofocus], [data-first]') ?? ref.current)?.focus()
    const key = (e: KeyboardEvent): void => {
      if (layers.at(-1) !== me || document.querySelector('.menu')) return
      if (e.key === 'Escape') {
        e.preventDefault()
        e.stopPropagation()
        close.current()
      }
      if (e.key !== 'Tab' || !ref.current) return
      const all = [...ref.current.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), textarea:not(:disabled), [tabindex="0"], a[href]')].filter((el) => el.offsetParent)
      const [first, last] = [all[0], all.at(-1)]
      if (!first || !last) return
      if (e.shiftKey ? document.activeElement === first || document.activeElement === ref.current : document.activeElement === last) {
        e.preventDefault()
        ;(e.shiftKey ? last : first).focus()
      }
    }
    addEventListener('keydown', key, true)
    return () => {
      uncover()
      layers.splice(layers.indexOf(me), 1)
      removeEventListener('keydown', key, true)
      if (back instanceof HTMLElement && back.isConnected) back.focus()
    }
  }, [])
  return createPortal(
    <div className="dialog-layer" onPointerDown={(e) => e.target === e.currentTarget && close.current()}>
      <div ref={ref} role="dialog" aria-modal aria-label={title} tabIndex={-1} className={cx('dialog', className)}>
        {!bare && (
          <header>
            <h2>{title}</h2>
            <IconButton icon={X} label="Close" size={18} onClick={() => close.current()} />
          </header>
        )}
        <div className="dialog-body">{children}</div>
        {footer && <footer>{footer}</footer>}
      </div>
    </div>,
    document.body
  )
}

/** Shows `data-tip` of whatever the pointer rests on. */
export function Tips(): ReactNode {
  const [tip, setTip] = useState<{ text: string; keys?: string; x: number; y: number; up: boolean }>()
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    let on: Element | null = null
    let warm = 0
    const hide = (): void => {
      clearTimeout(timer)
      on = null
      setTip((t) => {
        if (t) warm = Date.now()
        return undefined
      })
    }
    const over = (e: PointerEvent): void => {
      const target = (e.target as Element).closest?.('[data-tip]') ?? null
      if (target === on) return
      hide()
      on = target
      if (!target) return
      timer = setTimeout(() => {
        const box = target.getBoundingClientRect()
        const up = box.bottom > innerHeight - 60
        const keys = target.getAttribute('data-keys')
        setTip({ text: target.getAttribute('data-tip')!, ...(keys ? { keys } : {}), x: Math.min(innerWidth - 60, Math.max(60, box.left + box.width / 2)), y: up ? box.top - 6 : box.bottom + 6, up })
      }, Date.now() - warm < 400 ? 60 : 550)
    }
    addEventListener('pointerover', over)
    addEventListener('pointerdown', hide, true)
    addEventListener('keydown', hide, true)
    addEventListener('wheel', hide, { passive: true })
    return () => {
      clearTimeout(timer)
      removeEventListener('pointerover', over)
      removeEventListener('pointerdown', hide, true)
      removeEventListener('keydown', hide, true)
      removeEventListener('wheel', hide)
    }
  }, [])
  if (!tip) return null
  return createPortal(<div className={cx('tip', tip.up && 'up')} style={{ left: tip.x, top: tip.y }}>{tip.text}{tip.keys && <Keys keys={tip.keys} />}</div>, document.body)
}

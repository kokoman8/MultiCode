// Small helpers without state.
import { useEffect, useRef, useState } from 'react'

export const cx = (...parts: (string | false | null | undefined)[]): string => parts.filter(Boolean).join(' ')

export const plural = (n: number, one: string, many = `${one}s`): string => `${n.toLocaleString('en')} ${n === 1 ? one : many}`

/** 322_700 → "322.7K". */
export function tokens(n: number): string {
  if (n < 1000) return String(n)
  const [value, unit] = n < 999_950 ? [n / 1000, 'K'] : [n / 1_000_000, 'M']
  return `${value >= 100 && value % 1 < 0.05 ? Math.round(value) : Number(value.toFixed(1))}${unit}`
}

export function bytes(n: number): string {
  if (n < 1024) return `${n} B`
  const units = ['KB', 'MB', 'GB']
  let value = n / 1024
  let unit = 0
  while (value >= 1024 && unit < 2) {
    value /= 1024
    unit++
  }
  return `${value >= 100 ? Math.round(value) : Number(value.toFixed(1))} ${units[unit]}`
}

/** 72_000 → "1m 12s". */
export function seconds(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  return m < 60 ? `${m}m ${s % 60}s` : `${Math.floor(m / 60)}h ${m % 60}m`
}

const sameDay = (a: Date, b: Date): boolean => a.toDateString() === b.toDateString()
export function when(at: number, now = Date.now()): string {
  const date = new Date(at)
  const today = new Date(now)
  if (sameDay(date, today)) return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  const yesterday = new Date(now - 86_400_000)
  if (sameDay(date, yesterday)) return 'Yesterday'
  if (now - at < 6.5 * 86_400_000) return date.toLocaleDateString(undefined, { weekday: 'long' })
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', ...(date.getFullYear() === today.getFullYear() ? {} : { year: 'numeric' }) })
}
export const fullTime = (at: number): string => new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })

// ---------------------------------------------------------------- paths

export const slashes = (path: string): string => path.replaceAll('\\', '/')
export const baseName = (path: string): string => slashes(path).replace(/\/+$/, '').split('/').pop() || path
export const dirName = (path: string): string => slashes(path).replace(/\/+$/, '').split('/').slice(0, -1).join('/')
/** Path inside a folder, or the whole path when it is elsewhere. */
export function relative(path: string, folder: string): string {
  const p = slashes(path)
  const f = slashes(folder).replace(/\/+$/, '')
  return f && p.toLowerCase().startsWith(`${f.toLowerCase()}/`) ? p.slice(f.length + 1) : p
}
export const isAbsolute = (path: string): boolean => /^([a-zA-Z]:[\\/]|[\\/]{2}|\/)/.test(path)

/** Letters in order, with a bonus for starts of words; undefined when it does not match. */
export function fuzzy(text: string, query: string): number | undefined {
  const t = text.toLowerCase()
  const q = query.toLowerCase()
  if (!q) return 0
  const direct = t.indexOf(q)
  if (direct >= 0) return 1000 - direct - t.length / 100 + (direct === 0 || /[^a-z0-9]/.test(t[direct - 1]!) ? 200 : 0)
  let score = 0
  let at = -1
  for (const c of q) {
    const next = t.indexOf(c, at + 1)
    if (next < 0) return undefined
    score += next === at + 1 ? 4 : /[^a-z0-9]/.test(t[next - 1] ?? ' ') ? 3 : 0
    at = next
  }
  return score - t.length / 100
}

// ---------------------------------------------------------------- hooks

/** The time, renewed every `ms`. */
export function useNow(ms: number): number {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(timer)
  }, [ms])
  return now
}

export function useLatest<T>(value: T): { readonly current: T } {
  const ref = useRef(value)
  ref.current = value
  return ref
}

export function useDebounced<T>(value: T, ms: number): T {
  const [late, setLate] = useState(value)
  useEffect(() => {
    const timer = setTimeout(() => setLate(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return late
}

/** Loads something and loads it again when the key changes. */
export function useLoad<T>(load: () => Promise<T>, key: unknown): { value: T | undefined; error: string | undefined; loading: boolean; reload(): void; set(value: T): void } {
  const [state, setState] = useState<{ value?: T; error?: string; loading: boolean }>({ loading: true })
  const [turn, setTurn] = useState(0)
  const latest = useLatest(load)
  useEffect(() => {
    let alive = true
    setState((s) => ({ ...s, loading: true }))
    latest.current().then(
      (value) => alive && setState({ value, loading: false }),
      (error: unknown) => alive && setState((s) => ({ ...s, loading: false, error: error instanceof Error ? error.message : String(error) }))
    )
    return () => {
      alive = false
    }
  }, [key, turn])
  return { value: state.value, error: state.error, loading: state.loading, reload: () => setTurn((t) => t + 1), set: (value) => setState({ value, loading: false }) }
}

export function useSize(ref: { current: HTMLElement | null }): { width: number; height: number } {
  const [size, setSize] = useState({ width: 0, height: 0 })
  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => entry && setSize({ width: entry.contentRect.width, height: entry.contentRect.height }))
    observer.observe(element)
    return () => observer.disconnect()
  }, [ref])
  return size
}

// ---------------------------------------------------------------- remembered in this window

export function recall<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}
export function keep(key: string, value: unknown): void {
  try {
    if (value === undefined || value === null || value === '') localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Storage is full or off; nothing depends on it.
  }
}

/** Starts a drag that follows the pointer until the button is released. */
/** 1 to 9 for the digit row, also on layouts such as Czech where it writes other signs; 0 for any other key. */
export function digitOf(e: { key: string; code: string; shiftKey: boolean }): number {
  if (/^[1-9]$/.test(e.key)) return Number(e.key)
  return e.shiftKey ? 0 : Number(/^Digit([1-9])$/.exec(e.code)?.[1] ?? 0)
}

export function drag(event: { clientX: number; clientY: number; preventDefault(): void }, move: (dx: number, dy: number, e: PointerEvent) => void, end?: (moved: boolean, e: PointerEvent) => void): void {
  event.preventDefault()
  const { clientX, clientY } = event
  let moved = false
  const onMove = (e: PointerEvent): void => {
    if (!moved && Math.hypot(e.clientX - clientX, e.clientY - clientY) < 4) return
    moved = true
    move(e.clientX - clientX, e.clientY - clientY, e)
  }
  const onUp = (e: PointerEvent): void => {
    removeEventListener('pointermove', onMove)
    removeEventListener('pointerup', onUp)
    document.body.classList.remove('dragging')
    end?.(moved, e)
  }
  document.body.classList.add('dragging')
  addEventListener('pointermove', onMove)
  addEventListener('pointerup', onUp)
}

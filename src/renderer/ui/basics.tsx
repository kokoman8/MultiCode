// Buttons, switches and other small controls.
import { Check, ChevronDown, type LucideIcon } from 'lucide-react'
import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react'
import { cx } from '../lib/util.ts'
import { openMenu, type MenuItem } from './menu.tsx'

type ButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & { tone?: 'primary' | 'plain' | 'ghost' | 'danger' | 'link'; size?: 'small' | 'normal'; keys?: string; icon?: LucideIcon; busy?: boolean }

export function Button({ tone = 'plain', size = 'normal', keys, icon: Icon, busy, className, children, disabled, ...rest }: ButtonProps): ReactNode {
  return (
    <button type="button" className={cx('button', tone, size === 'small' && 'small', className)} disabled={disabled || busy} aria-busy={busy || undefined} {...rest}>
      {busy ? <Spinner size={14} /> : Icon && <Icon size={15} />}
      {children}
      {keys && <Keys keys={keys} />}
    </button>
  )
}

export function IconButton({ icon: Icon, label, keys, size = 16, active, className, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> & { icon: LucideIcon; label: string; keys?: string; size?: number; active?: boolean }): ReactNode {
  return (
    <button type="button" className={cx('icon-button', active && 'active', className)} aria-label={label} data-tip={label} data-keys={keys} aria-pressed={active} {...rest}>
      <Icon size={size} />
    </button>
  )
}

export function Keys({ keys }: { keys: string }): ReactNode {
  return (
    <span className="keys" aria-hidden>
      {keys.split(/(?<=.)\+/).map((k) => (
        <kbd key={k}>{k === 'Enter' ? '⏎' : k}</kbd>
      ))}
    </span>
  )
}

export function Toggle({ on, onChange, label, disabled }: { on: boolean; onChange(on: boolean): void; label: string; disabled?: boolean }): ReactNode {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} disabled={disabled} className={cx('toggle', on && 'on')} onClick={() => onChange(!on)}>
      <i />
    </button>
  )
}

export function CheckBox({ on, onChange, label, some, disabled }: { on: boolean; some?: boolean; onChange(on: boolean): void; label: string; disabled?: boolean }): ReactNode {
  return (
    <button type="button" role="checkbox" aria-checked={some ? 'mixed' : on} aria-label={label} disabled={disabled} className={cx('checkbox', (on || some) && 'on')} onClick={(e) => (e.stopPropagation(), onChange(!on))}>
      {some ? <i /> : on && <Check size={12} strokeWidth={3} />}
    </button>
  )
}

export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: { id: T; label: string; icon?: LucideIcon }[]; onChange(value: NoInfer<T>): void; label: string }): ReactNode {
  return (
    <div className="segmented" role="radiogroup" aria-label={label}>
      {options.map(({ id, label: name, icon: Icon }) => (
        <button key={id} type="button" role="radio" aria-checked={id === value} aria-label={name} data-tip={Icon ? name : undefined} className={cx(id === value && 'on')} onClick={() => onChange(id)}>
          {Icon ? <Icon size={16} /> : name}
        </button>
      ))}
    </div>
  )
}

/** Shows the current choice and opens a menu with the others. */
export function Select<T extends string>({ value, options, onChange, label, className, disabled }: { value: T; options: { id: T; label: string; detail?: string }[]; onChange(value: NoInfer<T>): void; label: string; className?: string; disabled?: boolean }): ReactNode {
  const current = options.find((o) => o.id === value)
  return (
    <button
      type="button" className={cx('select', className)} aria-label={`${label}: ${current?.label ?? value}`} aria-haspopup="menu" disabled={disabled}
      onClick={(e) => openMenu(e.currentTarget, options.map((o): MenuItem => ({ label: o.label, ...(o.detail ? { detail: o.detail } : {}), checked: o.id === value, onPick: () => onChange(o.id) })), { align: 'end', side: 'bottom' })}
    >
      <span>{current?.label ?? value}</span>
      <ChevronDown size={14} />
    </button>
  )
}

export function Spinner({ size = 14 }: { size?: number }): ReactNode {
  return <span className="spinner" style={{ width: size, height: size }} role="progressbar" aria-label="Working" />
}

export const TextInput = ({ className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { ref?: React.Ref<HTMLInputElement> }): ReactNode => <input type="text" spellCheck={false} className={cx('text-input', className)} {...rest} />

/** Grows with its text up to a limit. */
export function GrowingText({ value, max = 320, className, ref, ...rest }: Omit<TextareaHTMLAttributes<HTMLTextAreaElement>, 'value'> & { value: string; max?: number; ref?: React.RefObject<HTMLTextAreaElement | null> }): ReactNode {
  const own = useRef<HTMLTextAreaElement>(null)
  const box = ref ?? own
  useEffect(() => {
    const area = box.current
    if (!area) return
    const fit = (): void => {
      area.style.height = '0'
      area.style.height = `${Math.min(area.scrollHeight, max)}px`
      area.style.overflowY = area.scrollHeight > max ? 'auto' : 'hidden'
    }
    fit()
    // Another width breaks the lines differently.
    let width = area.clientWidth
    const observer = new ResizeObserver(() => {
      if (area.clientWidth === width) return
      width = area.clientWidth
      fit()
    })
    observer.observe(area)
    return () => observer.disconnect()
  }, [value, max])
  return <textarea ref={box} rows={1} value={value} className={cx('growing', className)} {...rest} />
}

export function Empty({ icon: Icon, title, children, action }: { icon?: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }): ReactNode {
  return (
    <div className="empty">
      {Icon && <Icon size={24} strokeWidth={1.5} />}
      <b>{title}</b>
      {children && <p>{children}</p>}
      {action}
    </div>
  )
}

export function Loading({ label = 'Loading' }: { label?: string }): ReactNode {
  // Short waits stay quiet.
  const [late, setLate] = useState(false)
  useEffect(() => {
    const timer = setTimeout(() => setLate(true), 250)
    return () => clearTimeout(timer)
  }, [])
  return <div className="loading">{late && (<><Spinner /> {label}…</>)}</div>
}

export function Chip({ children, tone, icon: Icon, title, style }: { children: ReactNode; tone?: 'amber' | 'blue' | 'green' | 'red'; icon?: LucideIcon; title?: string; style?: CSSProperties }): ReactNode {
  return (
    <span className={cx('chip', tone)} title={title} style={style}>
      {Icon && <Icon size={11} />}
      {children}
    </span>
  )
}

/** Label and help on the left, a control on the right. */
export function Row({ label, help, children, stacked }: { label: ReactNode; help?: ReactNode; children?: ReactNode; stacked?: boolean }): ReactNode {
  return (
    <div className={cx('row', stacked && 'stacked')}>
      <div className="row-text">
        <div className="row-label">{label}</div>
        {help && <div className="row-help">{help}</div>}
      </div>
      {children && <div className="row-control">{children}</div>}
    </div>
  )
}

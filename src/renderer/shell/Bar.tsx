// The strip at the top of everything. Together these strips are the title bar.
import { ChevronLeft, ChevronRight, Menu, PanelLeft } from 'lucide-react'
import type { ReactNode } from 'react'
import { call } from '../lib/api.ts'
import { newChat, openDialog, setSidebar, go, step, useApp } from '../state/app.ts'
import { IconButton } from '../ui/basics.tsx'
import { openMenu } from '../ui/menu.tsx'
import { cx } from '../lib/util.ts'

export function Bar({ first, last, className, children }: { first: boolean; last: boolean; className?: string; children?: ReactNode }): ReactNode {
  const sidebar = useApp((s) => s.sidebar.open && !s.mode.chat)
  const extra = useApp((s) => s.mode.chat !== undefined)
  const back = useApp((s) => s.back.length > 0)
  return (
    <header className={cx('bar', last && 'last', className)}>
      {first && !sidebar && !extra && <WindowButtons />}
      {first && extra && back && <IconButton icon={ChevronLeft} size={18} label="Back" keys="Alt+Left" onClick={() => step('back')} />}
      {children}
    </header>
  )
}

export function WindowButtons(): ReactNode {
  const open = useApp((s) => s.sidebar.open)
  const back = useApp((s) => s.back.length > 0)
  const forward = useApp((s) => s.forward.length > 0)
  return (
    <div className="window-buttons">
      <IconButton
        icon={Menu} label="Menu"
        onClick={(e) => openMenu(e.currentTarget, [
          { label: 'New session', hint: 'Ctrl+N', onPick: () => newChat() },
          { label: 'Search', hint: 'Ctrl+K', onPick: () => openDialog({ kind: 'palette' }) },
          'line',
          { label: 'Settings', hint: 'Ctrl+,', onPick: () => openDialog({ kind: 'settings' }) },
          { label: 'Import from Claude', onPick: () => go({ page: 'import' }) },
          { label: 'Keyboard shortcuts', hint: 'Ctrl+/', onPick: () => openDialog({ kind: 'shortcuts' }) },
          { label: 'About this app', onPick: () => openDialog({ kind: 'status' }) },
          'line',
          { label: 'Quit MultiCode', onPick: () => void call('app.quit') }
        ], { width: 240 })}
      />
      <IconButton icon={PanelLeft} label={open ? 'Hide sidebar' : 'Show sidebar'} keys="Ctrl+B" onClick={() => setSidebar({ open: !open })} />
      <IconButton icon={ChevronLeft} size={18} label="Back" keys="Alt+Left" disabled={!back} onClick={() => step('back')} />
      <IconButton icon={ChevronRight} size={18} label="Forward" keys="Alt+Right" disabled={!forward} onClick={() => step('forward')} />
    </div>
  )
}

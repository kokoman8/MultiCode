// Short messages in the corner.
import { CircleAlert, CircleCheck, Info, SquareTerminal, TriangleAlert, X } from 'lucide-react'
import type { ReactNode } from 'react'
import { offerTerminal } from '../lib/commands.ts'
import { runInTerminal } from '../lib/open.ts'
import { dismiss, openChat, useApp } from '../state/app.ts'
import { Button, IconButton } from '../ui/basics.tsx'
import { cx } from '../lib/util.ts'

const ICONS = { info: Info, success: CircleCheck, warning: TriangleAlert, error: CircleAlert }

export function Notices(): ReactNode {
  const notices = useApp((s) => s.notices)
  return (
    <div className="notices" aria-live="polite">
      {notices.map((n) => {
        const Icon = ICONS[n.tone]
        const terminal = offerTerminal.get(n.id)
        return (
          <div key={n.id} className={cx('notice', n.tone)} role={n.tone === 'error' ? 'alert' : 'status'}>
            <Icon size={16} />
            <div>
              <div className="notice-text">{n.text}</div>
              {n.detail && <div className="muted">{n.detail}</div>}
              {(n.sessionId || terminal) && (
                <div className="notice-actions">
                  {n.sessionId && <Button size="small" onClick={() => (dismiss(n.id), openChat(n.sessionId!))}>Open chat</Button>}
                  {terminal && <Button size="small" icon={SquareTerminal} onClick={() => (dismiss(n.id), runInTerminal(terminal.chatId, terminal.command))}>Open terminal</Button>}
                </div>
              )}
            </div>
            <IconButton icon={X} size={14} label="Close" onClick={() => dismiss(n.id)} />
          </div>
        )
      })}
    </div>
  )
}

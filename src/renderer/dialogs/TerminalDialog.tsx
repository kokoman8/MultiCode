// A terminal for one command, such as a login that belongs to another program.
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { TerminalInfo } from '../../shared/types.ts'
import { call } from '../lib/api.ts'
import { Screen } from '../panes/Terminal.tsx'
import { attempt, closeDialog, type Dialog } from '../state/app.ts'
import { Button, Loading } from '../ui/basics.tsx'
import { DialogFrame } from '../ui/dialog.tsx'

export function TerminalDialog({ dialog: d }: { dialog: Extract<Dialog, { kind: 'terminal' }> }): ReactNode {
  const [term, setTerm] = useState<TerminalInfo>()
  const opened = useRef<string>(undefined)
  useEffect(() => {
    let alive = true
    void attempt(call('term.open', { sessionId: 'window', cols: 100, rows: 18 }), 'The terminal could not start').then((t) => {
      if (!t) return
      if (!alive) return void call('term.close', { id: t.id })
      opened.current = t.id
      setTerm(t)
      // The shell needs a moment before it takes text.
      setTimeout(() => void call('term.write', { id: t.id, data: d.command }).catch(() => {}), 900)
    })
    return () => {
      alive = false
      if (opened.current) void call('term.close', { id: opened.current }).catch(() => {})
      d.done?.()
    }
  }, [])
  return (
    <DialogFrame title={d.title} className="wide terminal-dialog" onClose={() => closeDialog(d)} footer={<Button onClick={() => closeDialog(d)}>Close</Button>}>
      <p className="muted">{d.text}</p>
      <div className="terminal-box">{term ? <Screen info={term} shown /> : <Loading label="Starting the terminal" />}</div>
    </DialogFrame>
  )
}

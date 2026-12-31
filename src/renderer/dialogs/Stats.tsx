// What one chat has used so far.
import { useEffect, type ReactNode } from 'react'
import { call } from '../lib/api.ts'
import { useLoad } from '../lib/util.ts'
import { closeDialog, openDialog, type Dialog } from '../state/app.ts'
import { useChat, useMeta } from '../state/chats.ts'
import { Button, Loading } from '../ui/basics.tsx'
import { DialogFrame } from '../ui/dialog.tsx'
import { TokenTable } from '../ui/tokens.tsx'

export function StatsDialog({ dialog: d }: { dialog: Extract<Dialog, { kind: 'stats' }> }): ReactNode {
  const meta = useMeta(d.id)
  const status = useChat(d.id)?.state.status
  const stats = useLoad(() => call('stats.chat', { id: d.id }), `${d.id}${status}`)
  const running = status === 'running'
  useEffect(() => {
    if (!running) return
    const timer = setInterval(stats.reload, 5000)
    return () => clearInterval(timer)
  }, [running])
  return (
    <DialogFrame title="Tokens and cost" className="medium" onClose={() => closeDialog(d)} footer={<><Button onClick={() => (closeDialog(d), openDialog({ kind: 'settings', page: 'usage' }))}>All chats</Button><span className="grow" /><Button tone="primary" data-first onClick={() => closeDialog(d)}>Close</Button></>}>
      <p className="muted cut">{meta?.title}</p>
      {stats.value ? <TokenTable stats={stats.value} /> : stats.error ? <div className="notice-row error">{stats.error}</div> : <Loading label="Counting tokens" />}
    </DialogFrame>
  )
}

import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Connection, TerminalInfo } from '../../shared/types.ts'
import { call, messageOf, on } from '../lib/api.ts'
import { Screen } from '../panes/Terminal.tsx'
import { closeDialog, type Dialog } from '../state/app.ts'
import { Button, Segmented } from '../ui/basics.tsx'
import { DialogFrame } from '../ui/dialog.tsx'

export default function ConnectionDialog({ dialog: d }: { dialog: Extract<Dialog, { kind: 'connection' }> }): ReactNode {
  const remote = d.mode === 'remote'
  const ssh = d.mode === 'ssh'
  const title = remote ? 'Claude Remote Control' : ssh ? 'SSH session' : 'WSL session'
  const [destination, setDestination] = useState(remote ? d.folder ?? '' : '')
  const [provider, setProvider] = useState(d.provider)
  const [term, setTerm] = useState<TerminalInfo>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const opened = useRef<string>(undefined)
  const alive = useRef(false)
  useEffect(() => {
    alive.current = true
    const off = on('terminals', ({ sessionId, list }) => {
      if (sessionId === 'connection' && opened.current) setTerm(list.find(t => t.id === opened.current))
    })
    return () => {
      alive.current = false
      off()
      if (opened.current) void call('term.close', { id: opened.current }).catch(() => {})
    }
  }, [])
  const start = async (): Promise<void> => {
    setBusy(true)
    setError('')
    try {
      if (opened.current) await call('term.close', { id: opened.current })
      const connection: Connection = d.mode === 'remote' ? { kind: 'remote', folder: destination } : { kind: d.mode, destination, provider }
      const result = await call('term.open', { sessionId: 'connection', cols: 100, rows: 22, connection })
      if (!alive.current) return void call('term.close', { id: result.id })
      opened.current = result.id
      setTerm(result)
      const list = await call('term.list', { sessionId: 'connection' })
      setTerm(list.find(t => t.id === result.id))
    } catch (e) {
      setError(messageOf(e))
    } finally {
      setBusy(false)
    }
  }
  const close = (): void => closeDialog(d)
  const running = term && term.exited === undefined
  return (
    <DialogFrame title={title} className={term ? 'wide terminal-dialog' : ''} onClose={close} footer={<>
      <Button onClick={close}>{running ? 'Disconnect' : 'Close'}</Button>
      {!running && <Button tone="primary" busy={busy} disabled={busy || (d.mode !== 'wsl' && !destination.trim())} onClick={() => void start()}>{term ? 'Reconnect' : remote ? 'Continue' : 'Connect'}</Button>}
    </>}>
      {term ? <>
        <p className="muted">{destination || 'Default distribution'} · {running ? 'Closing this window ends the connection.' : 'Session ended with code ' + term.exited}</p>
        <div className="terminal-box"><Screen key={term.id} info={term} shown /></div>
      </> : remote ? <>
        <p>Start a separate session in a trusted project. Use the link from Claude on your other device. Closing this window stops the connection.</p>
        <p className="mono">{destination || 'No folder selected'}</p>
        <Button onClick={() => void call('files.pickFolder', { title: 'Choose a project' }).then(path => path && setDestination(path)).catch(e => setError(messageOf(e)))}>Choose folder</Button>
      </> : <>
        <p>Run a CLI in the destination’s home folder. It uses the login and history there. Closing this window disconnects the session.</p>
        <Segmented label="CLI" value={provider} onChange={setProvider} options={[{ id: 'claude', label: 'Claude Code' }, { id: 'codex', label: 'Codex' }]} />
        <p><label>{ssh ? 'SSH host or alias' : 'WSL distribution (optional)'}
          <input className="text-input" data-first style={{ width: '100%' }} placeholder={ssh ? 'user@host' : 'Default distribution'} value={destination} onChange={e => setDestination(e.target.value)} />
        </label></p>
        <p className="muted">{ssh ? 'Check the host fingerprint before accepting a new host key.' : 'The selected CLI must be installed on the Linux PATH.'}</p>
      </>}
      {error && <p role="alert" className="amber">{error}</p>}
    </DialogFrame>
  )
}

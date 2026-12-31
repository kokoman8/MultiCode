import { useEffect, useRef, useState } from 'react'
import { agents, type Agent, type AgentEvent } from '../../shared/acp.ts'
import { call, on, messageOf } from '../lib/api.ts'
import { closeDialog } from '../state/app.ts'
import { DialogFrame } from '../ui/dialog.tsx'
import { Button } from '../ui/basics.tsx'

export default function AcpDialog({ cwd }: { cwd: string }) {
  const [agent, select] = useState<Agent>('agy')
  const [status, set] = useState<'offline' | 'connecting' | 'ready' | 'working'>('offline')
  const [log, write] = useState('')
  const [text, edit] = useState('')
  const [requests, queue] = useState<Extract<AgentEvent, { kind: 'permission' }>[]>([])
  const bottom = useRef<HTMLDivElement>(null)
  const request = requests[0]
  const stop = () => {
    void call('acp.stop')
    set('offline')
    queue([])
  }
  const fail = (error: unknown) => {
    write(s => s + '\n' + messageOf(error))
    stop()
  }
  useEffect(() => {
    const off = on('acp', e => {
      switch (e.kind) {
        case 'permission': queue(old => [...old, e]); break
        case 'ready': set('ready'); break
        case 'done':
          queue([])
          set('ready')
          if (e.text !== 'end_turn') write(s => s + '\n[' + e.text + ']')
          break
        case 'error': fail(e.text); break
        default: write(s => s + (e.kind === 'tool' ? '\n[' + e.text + ']\n' : e.text))
      }
    })
    return () => { off(); void call('acp.stop') }
  }, [])
  useEffect(() => { bottom.current?.scrollIntoView({ block: 'nearest' }) }, [log])
  const answer = (allow: boolean) => {
    if (!request) return
    queue(old => old.slice(1))
    void call('acp.answer', { key: request.key, allow }).catch(fail)
  }
  const send = () => {
    if (!text.trim() || status !== 'ready') return
    set('working')
    write(s => s + '\n\nYou\n' + text + '\n\n' + agents[agent].name + '\n')
    edit('')
    void call('acp.prompt', { prompt: text }).catch(fail)
  }
  return <DialogFrame title="ACP preview" onClose={() => closeDialog()} className="wide">
    <div style={{ display: 'grid', gap: 12, overflowWrap: 'anywhere' }}>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
        {(Object.keys(agents) as Agent[]).map(id => <Button key={id} disabled={status !== 'offline'} onClick={() => select(id)}>{id === agent ? '✓ ' : ''}{agents[id].name}</Button>)}
        <span className="grow" /><span className="muted">{status}</span>
        {status === 'offline' ? <Button onClick={() => {
          write('')
          set('connecting')
          void call('acp.start', { agent, cwd }).catch(fail)
        }}>Connect</Button> : <Button onClick={stop}>Stop session</Button>}
      </div>
      <b>{cwd}</b>
      <div className="muted">Use a trusted folder. The CLI runs with your permissions and its own approval settings. Sign in first in a terminal. Closing ends this temporary chat. Reconnecting clears it.</div>
      <div style={{ whiteSpace: 'pre-wrap', height: '32vh', overflow: 'auto', padding: 14, background: '#80808012', borderRadius: 8 }} aria-live="polite">
        {log || (status === 'offline' ? 'Start a session with ' + [agent, ...agents[agent].args].join(' ') : status === 'ready' ? 'Ready for your first message.' : 'Connecting...')}
        <div ref={bottom} />
      </div>
      {request && <div>
        <b>Permission requested</b>
        <pre style={{ maxHeight: '16vh', overflow: 'auto', whiteSpace: 'pre-wrap' }}>{request.text}</pre>
        <Button onClick={() => answer(false)}>Deny</Button>
        {request.allow && <Button onClick={() => answer(true)}>Allow once</Button>}
      </div>}
      <textarea aria-label="Agent message" rows={3} maxLength={100000} style={{ color: 'inherit', background: 'transparent', border: '1px solid #8888', borderRadius: 8, padding: 10 }}
        placeholder="Ask about this project" value={text} onChange={e => edit(e.target.value)}
        onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send() } }} />
      <Button disabled={!text.trim() || status !== 'ready'} onClick={send}>Send</Button>
    </div>
  </DialogFrame>
}

import { Mic, Square, Volume2 } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { call, messageOf } from '../lib/api.ts'
import { spokenText, voiceReply } from './voiceReply.ts'
import { closeDialog, notify, type Dialog } from '../state/app.ts'
import { insertText, useChat } from '../state/chats.ts'
import { Button, IconButton } from '../ui/basics.tsx'
import { DialogFrame } from '../ui/dialog.tsx'

export function VoiceDialog({ dialog }: { dialog: Extract<Dialog, { kind: 'voice' }> }): ReactNode {
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [listening, setListening] = useState(false)
  const pending = useRef(false)
  const close = (): void => closeDialog(dialog)
  useEffect(() => () => {
    if (pending.current) void call('voice.cancel').catch(() => {})
  }, [])
  const record = async (): Promise<void> => {
    if (pending.current) return
    pending.current = true
    setListening(true)
    setError('')
    try {
      const phrase = await call('voice.listen')
      setText(previous => [previous.trim(), phrase].filter(Boolean).join(' '))
    } catch (e) {
      setError(messageOf(e))
    } finally {
      pending.current = false
      setListening(false)
    }
  }
  return (
    <DialogFrame title="Dictate a message" onClose={close} footer={<>
      <Button onClick={close}>{listening ? 'Cancel recording' : 'Cancel'}</Button>
      <Button icon={Mic} busy={listening} disabled={listening} onClick={() => void record()}>{listening ? 'Listening…' : text ? 'Add a phrase' : 'Start listening'}</Button>
      <Button tone="primary" disabled={listening || !text.trim()} onClick={() => { close(); insertText(dialog.draftKey, text.trim()) }}>Add to draft</Button>
    </>}>
      <p>Windows listens locally for one phrase at a time. Pause to finish. Review the text before adding it to your message.</p>
      <textarea className="text-input" style={{ width: '100%', height: 130 }} aria-label="Dictated text" value={text} onChange={e => setText(e.target.value)} />
      {error && <p role="alert" className="amber">{error}</p>}
    </DialogFrame>
  )
}

function useSpeech() {
  const [playing, setPlaying] = useState(false)
  const active = useRef(false)
  const stop = (): void => {
    if (active.current) void call('voice.cancel').catch(() => {})
  }
  useEffect(() => () => stop(), [])
  const play = async (text: string): Promise<void> => {
    if (active.current) return
    active.current = true
    setPlaying(true)
    try {
      await call('voice.speak', { text: spokenText(text) || 'There is only code in this answer.' })
    } catch (e) {
      notify({ tone: 'warning', text: messageOf(e) })
    } finally {
      active.current = false
      setPlaying(false)
    }
  }
  return { playing, play, stop }
}

export function ReadAloud({ text }: { text: string }): ReactNode {
  const { playing, play, stop } = useSpeech()
  return <IconButton icon={playing ? Square : Volume2} size={14} className="small" label={playing ? 'Stop reading' : 'Read answer aloud'} onClick={() => playing ? stop() : void play(text)} />
}

export function Conversation({ id, end }: { id: string; end(): void }): ReactNode {
  const chat = useChat(id)
  const spoken = useRef(chat?.timeline.items.findLast(i => i.type === 'user')?.id)
  const listening = useRef(false)
  const [recording, setRecording] = useState(false)
  const { playing, play, stop } = useSpeech()
  useEffect(() => {
    const cancel = (): void => {
      stop()
      if (listening.current) {
        listening.current = false
        void call('voice.cancel').catch(() => {})
      }
    }
    const leave = (): void => { cancel(); end() }
    window.addEventListener('blur', leave)
    return () => {
      window.removeEventListener('blur', leave)
      cancel()
    }
  }, [])
  useEffect(() => {
    if (!chat || chat.state.status !== 'idle' || recording || playing) return
    const reply = voiceReply(chat.timeline.items, spoken.current)
    if (reply) {
      spoken.current = reply.user
      void play(reply.text)
    }
  }, [chat, recording, playing])
  const listen = async (): Promise<void> => {
    if (listening.current) return
    listening.current = true
    setRecording(true)
    try {
      const words = await call('voice.listen')
      if (listening.current) insertText(id, words)
    } catch (e) {
      if (listening.current) notify({ tone: 'warning', text: messageOf(e) })
    } finally {
      listening.current = false
      setRecording(false)
    }
  }
  return <div className="row">
    <span className="row-text" role="status">{recording ? 'Listening… Pause to finish.' : playing ? 'Reading the reply…' : 'Voice mode · Review and send each draft. Replies play aloud.'}</span>
    {playing ? <Button size="small" onClick={stop}>Stop reading</Button> : <Button size="small" icon={Mic} disabled={recording || chat?.state.status !== 'idle'} onClick={() => void listen()}>Speak</Button>}
    <Button size="small" onClick={end}>End voice mode</Button>
  </div>
}

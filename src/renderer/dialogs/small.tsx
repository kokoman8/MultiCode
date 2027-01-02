// Short questions and viewers.
import { ChevronLeft, ChevronRight, GitBranch, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import type { Provider } from '../../shared/types.ts'
import { CopyButton } from '../chat/Markdown.tsx'
import { call } from '../lib/api.ts'
import { deleteChat } from '../shell/session-menu.tsx'
import { attempt, closeDialog, createChat, type Dialog } from '../state/app.ts'
import { metaOf, sendMessage } from '../state/chats.ts'
import { Button, CheckBox, GrowingText, IconButton, Loading, TextInput } from '../ui/basics.tsx'
import { DialogFrame } from '../ui/dialog.tsx'
import { baseName, bytes, cx, plural, useLoad } from '../lib/util.ts'

type Of<K extends Dialog['kind']> = { dialog: Extract<Dialog, { kind: K }> }

export function ChooseDialog({ dialog: d }: Of<'choose'>): ReactNode {
  const answer = (id?: string): void => {
    closeDialog(d)
    d.done(id)
  }
  return (
    <DialogFrame title={d.title} className="small" onClose={() => answer()} footer={d.options.map((o, n) => <Button key={o.id} tone={o.tone ?? 'plain'} {...(n === d.options.length - 1 ? { 'data-first': true } : {})} onClick={() => answer(o.id)}>{o.label}</Button>)}>
      {d.text && <p>{d.text}</p>}
    </DialogFrame>
  )
}

export function NameDialog({ dialog: d }: Of<'name'>): ReactNode {
  const [text, setText] = useState(d.value ?? '')
  const finish = (name?: string): void => {
    closeDialog(d)
    d.done(name)
  }
  return (
    <DialogFrame title={d.title} className="small" onClose={() => finish()} footer={<><Button onClick={() => finish()}>Cancel</Button><Button tone="primary" disabled={!text.trim()} onClick={() => finish(text.trim())}>Save</Button></>}>
      <label className="field"><span>{d.label}</span><TextInput autoFocus value={text} maxLength={200} onChange={(e) => setText(e.target.value)} onFocus={(e) => e.target.select()} onKeyDown={(e) => e.key === 'Enter' && text.trim() && finish(text.trim())} /></label>
    </DialogFrame>
  )
}

export function RenameDialog({ dialog: d }: Of<'rename'>): ReactNode {
  return <NameDialog dialog={{ kind: 'name', title: 'Rename chat', label: 'Name', value: metaOf(d.id)?.title ?? '', done: (title) => (closeDialog(d), title && void attempt(call('sessions.rename', { id: d.id, title }))) }} />
}

export function TextDialog({ dialog: d }: Of<'text'>): ReactNode {
  return (
    <DialogFrame title={d.title} className="wide" onClose={() => closeDialog(d)} footer={<><CopyButton text={d.text} label="Copy all" /><span className="grow" /><Button onClick={() => closeDialog(d)}>Close</Button></>}>
      <pre className={cx('long-text', d.mono && 'mono')} tabIndex={0}>{d.text}</pre>
    </DialogFrame>
  )
}

export function ImageDialog({ dialog: d }: Of<'image'>): ReactNode {
  const [at, setAt] = useState(d.at)
  const stage = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState<{ width: number; height: number; x: number; y: number }>()
  useLayoutEffect(() => {
    const box = stage.current
    if (!box) return
    box.scrollLeft = zoom ? zoom.x - box.clientWidth / 2 : 0
    box.scrollTop = zoom ? zoom.y - box.clientHeight / 2 : 0
  }, [zoom])
  const image = d.images[at]
  const step = (by: number): void => (setZoom(undefined), setAt((n) => (n + by + d.images.length) % d.images.length))
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') step(e.key === 'ArrowRight' ? 1 : -1)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [])
  return (
    <DialogFrame title={image?.name ?? 'Image'} bare className="image-dialog" onClose={() => closeDialog(d)}>
      <div ref={stage} className={cx('image-stage', zoom && 'full')} onClick={(e) => e.target === e.currentTarget && closeDialog(d)}>
        {image && <img src={image.src} alt={image.name ?? 'Image'} draggable={false}
          style={zoom && { width: zoom.width, height: zoom.height }}
          onClick={e => {
            if (zoom) return setZoom(undefined)
            const img = e.currentTarget
            const rect = img.getBoundingClientRect()
            if (!img.naturalWidth || !rect.width || !rect.height) return
            const width = img.clientWidth * 2
            const height = img.clientHeight * 2
            setZoom({ width, height, x: (e.clientX - rect.left) / rect.width * width, y: (e.clientY - rect.top) / rect.height * height })
          }} />}
      </div>
      <div className="image-bar"><span className="cut">{image?.name}</span>{d.images.length > 1 && <span className="muted">{at + 1} of {d.images.length}</span>}</div>
      <IconButton icon={X} size={18} label="Close" className="image-close" onClick={() => closeDialog(d)} />
      {d.images.length > 1 && <><IconButton icon={ChevronLeft} size={22} label="Previous image" className="image-step left" onClick={() => step(-1)} /><IconButton icon={ChevronRight} size={22} label="Next image" className="image-step right" onClick={() => step(1)} /></>}
    </DialogFrame>
  )
}

/** A follow-up Claude suggested, opened to read and change before it starts. */
export function TaskDialog({ dialog: d }: Of<'task'>): ReactNode {
  const [prompt, setPrompt] = useState(d.prompt)
  const from = metaOf(d.from)
  const provider: Provider = from?.provider ?? 'claude'
  const start = async (): Promise<void> => {
    closeDialog(d)
    await createChat({ provider, text: prompt, title: d.title, parentId: d.from, ...(from && !from.scratch ? { cwd: from.project || from.cwd } : from ? { cwd: from.cwd } : {}), ...(from?.mode ? { mode: from.mode } : {}) })
  }
  return (
    <DialogFrame
      title={d.title} className="wide" onClose={() => closeDialog(d)}
      footer={<><Button onClick={() => closeDialog(d)}>Cancel</Button><span className="grow" /><Button disabled={!prompt.trim()} onClick={() => (closeDialog(d), void sendMessage(d.from, prompt, [], 'button'))}>Do it here</Button><Button tone="primary" disabled={!prompt.trim()} onClick={() => void start()}>New session</Button></>}
    >
      <p className="muted">This is the message the new chat starts with{from ? ` in ${baseName(from.cwd)}` : ''}.</p>
      <GrowingText data-first className="boxed" aria-label="Message" value={prompt} max={420} onChange={(e) => setPrompt(e.target.value)} />
    </DialogFrame>
  )
}

/** Before a worktree goes away with work that exists nowhere else. */
export function WorktreeDialog({ dialog: d }: Of<'worktree'>): ReactNode {
  const { state } = d
  const answered = useRef(false)
  const answer = (choice?: 'keep' | 'discard'): void => {
    if (answered.current) return
    answered.current = true
    closeDialog(d)
    d.done(choice)
  }
  const verb = d.verb[0]!.toUpperCase() + d.verb.slice(1)
  return (
    <DialogFrame title="This worktree still holds work" className="medium" onClose={() => answer()} footer={<><Button onClick={() => answer()}>Cancel</Button><span className="grow" /><Button tone="danger" onClick={() => answer('discard')}>{verb} and discard the work</Button><Button tone="primary" onClick={() => answer('keep')}>{verb}, keep the folder</Button></>}>
      <p><GitBranch size={14} /> <b>{state.branch}</b> in <span className="mono">{state.path}</span></p>
      {state.changes.length > 0 && <><p>{plural(state.changes.length, 'file')} with changes that are not committed:</p><ul className="plain-list mono">{state.changes.slice(0, 12).map((c) => <li key={c}>{c}</li>)}{state.changes.length > 12 && <li className="muted">and {state.changes.length - 12} more</li>}</ul></>}
      {state.commits > 0 && <p>{plural(state.commits, 'commit')} that {state.commits === 1 ? 'is' : 'are'} on no other branch.</p>}
      <p className="muted">Discarding deletes the folder and its branch. That cannot be undone.</p>
    </DialogFrame>
  )
}

export function DeleteDialog({ dialog: d }: Of<'delete'>): ReactNode {
  const meta = metaOf(d.id)
  const info = useLoad(() => call('sessions.deleteInfo', { id: d.id }), d.id).value
  const [transcript, setTranscript] = useState(true)
  const only = info?.shared || info?.open
  return (
    <DialogFrame title="Delete this chat?" className="medium" onClose={() => closeDialog(d)} footer={<><Button data-first onClick={() => closeDialog(d)}>Cancel</Button><Button tone="danger" disabled={!info} onClick={() => (closeDialog(d), void deleteChat(d.id, !only && transcript))}>Delete</Button></>}>
      <p><b>{meta?.title}</b></p>
      {!info ? <Loading /> : info.shared ? (
        <p>This chat also belongs to the Claude app. It leaves MultiCode’s list, and the Claude app keeps it unchanged.</p>
      ) : info.open ? (
        <p>This chat is open in another program, so only its place in MultiCode’s list is removed.</p>
      ) : (
        <>
          <label className="check-line"><CheckBox on={transcript} onChange={setTranscript} label="Also delete the transcript" /><span>Also delete the transcript{info.bytes > 0 && <span className="muted"> ({bytes(info.bytes)})</span>}</span></label>
          <p className="muted">{transcript ? 'It goes to the Recycle Bin, so you can get it back from there. Claude Code in a terminal will not find it either.' : 'The transcript stays, and claude --resume in a terminal still finds it.'}</p>
        </>
      )}
      {info?.scratch && <p className="muted">Files in its scratch folder stay: {info.scratch}</p>}
    </DialogFrame>
  )
}

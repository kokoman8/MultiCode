// Back to an earlier message: the chat, the files, or both.
import { useEffect, useState, type ReactNode } from 'react'
import type { RewindInfo } from '../../shared/ipc.ts'
import { call } from '../lib/api.ts'
import { attempt, closeDialog, notify, type Dialog } from '../state/app.ts'
import { chatOf, loadChat, metaOf, setDraft } from '../state/chats.ts'
import { Button, CheckBox, Empty, Loading } from '../ui/basics.tsx'
import { Counts } from '../chat/Diff.tsx'
import { DialogFrame } from '../ui/dialog.tsx'
import { baseName, cx, plural, useLoad, when } from '../lib/util.ts'

export function RewindDialog({ dialog: d }: { dialog: Extract<Dialog, { kind: 'rewind' }> }): ReactNode {
  const prompts = useLoad(() => call('sessions.prompts', { id: d.id }), d.id)
  const [picked, setPicked] = useState(d.uuid)
  const [preview, setPreview] = useState<RewindInfo>()
  const [files, setFiles] = useState(true)
  const [chat, setChat] = useState(true)
  const [busy, setBusy] = useState(false)
  const codex = (metaOf(d.id)?.provider ?? 'claude') === 'codex'
  useEffect(() => {
    setPreview(undefined)
    if (!picked || codex) return
    let alive = true
    call('sessions.rewind', { id: d.id, uuid: picked, files: true, chat: false, dryRun: true }).then((r) => alive && setPreview(r), (e: Error) => alive && setPreview({ possible: false, files: [], error: e.message }))
    return () => {
      alive = false
    }
  }, [picked])
  const list = [...(prompts.value ?? [])].reverse()
  const canFiles = preview?.possible === true && preview.files.length > 0
  const go = async (): Promise<void> => {
    const prompt = prompts.value?.find((p) => p.uuid === picked)
    if (!picked || !prompt) return
    setBusy(true)
    const done = await attempt(call('sessions.rewind', { id: d.id, uuid: picked, files: files && canFiles, chat }), 'It could not go back')
    setBusy(false)
    if (!done) return
    if (!done.possible) return notify({ tone: 'error', text: 'It could not go back', detail: done.error ?? '' })
    closeDialog(d)
    if (chat) {
      // The message comes back into the box, ready to be changed.
      const whole = chatOf(d.id)?.timeline.items.find((i) => i.type === 'user' && i.uuid === picked)
      setDraft(d.id, { text: whole?.type === 'user' ? whole.text : prompt.text })
      await loadChat(d.id)
    }
    notify({ tone: 'success', text: chat ? 'Back to before this message' : 'Files restored', detail: files && canFiles ? `${plural(preview.files.length, 'file')} restored` : '' })
  }
  return (
    <DialogFrame title="Rewind" className="medium" onClose={() => closeDialog(d)} footer={<><Button onClick={() => closeDialog(d)}>Cancel</Button><Button tone="primary" busy={busy} disabled={!picked || (!chat && !(files && canFiles))} onClick={() => void go()}>Go back</Button></>}>
      <p className="muted">Pick the message to go back to. Everything after it leaves the chat, and the message returns to the box.</p>
      {prompts.loading && !prompts.value ? <Loading /> : list.length === 0 ? <Empty title="There is nothing to go back to">{prompts.error}</Empty> : (
        <div className="pick-list" role="listbox" aria-label="Messages">
          {list.map((p) => <button key={p.uuid} type="button" role="option" aria-selected={p.uuid === picked} className={cx(p.uuid === picked && 'on')} onClick={() => setPicked(p.uuid)}><span className="cut">{p.text}</span><span className="muted">{when(p.at)}</span></button>)}
        </div>
      )}
      {picked && (
        <div className="rewind-what">
          <label className="check-line"><CheckBox on={chat} onChange={setChat} label="The chat" /><span>The chat</span></label>
          <label className="check-line">
            <CheckBox on={files && canFiles} disabled={!canFiles} onChange={setFiles} label="The files" />
            <span>The files {codex ? <span className="muted">ChatGPT chats keep no file copies to go back to</span> : !preview ? <span className="muted">Looking</span> : canFiles ? <><span className="muted">{preview.files.slice(0, 4).map(baseName).join(', ')}{preview.files.length > 4 && ` and ${preview.files.length - 4} more`}</span> <Counts added={preview.insertions ?? 0} removed={preview.deletions ?? 0} /></> : <span className="muted">{preview.error ?? 'Nothing changed since then'}</span>}</span>
          </label>
          <p className="muted">Only edits made by Claude can be undone, not what commands changed.</p>
        </div>
      )}
    </DialogFrame>
  )
}

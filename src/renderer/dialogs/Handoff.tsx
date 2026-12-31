// Moving a chat between Claude and ChatGPT. Nothing goes out before I have read it.
import { ArrowRight, TriangleAlert } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { ModelPicker, modelOf, PROVIDERS, useCapabilities, type Choice } from '../chat/pickers.tsx'
import { Markdown } from '../chat/Markdown.tsx'
import { call } from '../lib/api.ts'
import { attempt, closeDialog, useApp, type Dialog } from '../state/app.ts'
import { useMeta } from '../state/chats.ts'
import { Button, Chip, GrowingText, Loading, Segmented } from '../ui/basics.tsx'
import { DialogFrame } from '../ui/dialog.tsx'
import { LimitRow } from '../ui/usage.tsx'
import { plural, useLoad } from '../lib/util.ts'

const COMPANY = { claude: 'Anthropic', codex: 'OpenAI' }

export function HandoffDialog({ dialog: d }: { dialog: Extract<Dialog, { kind: 'handoff' }> }): ReactNode {
  const meta = useMeta(d.id)
  const codex = useApp((s) => s.codex)
  const accounts = useApp((s) => s.accounts)
  const settings = useApp((s) => s.settings)
  const draft = useLoad(() => call('handoff.preview', { id: d.id, to: d.to }), d.id)
  const [text, setText] = useState('')
  const [show, setShow] = useState<'read' | 'edit'>('read')
  const [busy, setBusy] = useState(false)
  const [choice, setChoice] = useState<Choice>(() => ({ provider: d.to, ...(d.to === 'codex' ? { ...(settings.codexModel ? { model: settings.codexModel } : {}), ...(settings.codexEffort ? { effort: settings.codexEffort } : {}) } : { ...(settings.defaultModel ? { model: settings.defaultModel } : {}), ...(settings.defaultEffort ? { effort: settings.defaultEffort } : {}) }), ...(d.model ? { model: d.model } : {}), ...(d.effort ? { effort: d.effort } : {}) }))
  const caps = useCapabilities('claude', meta?.cwd)
  useEffect(() => {
    if (draft.value) setText(draft.value.text)
  }, [draft.value])
  const from = meta?.provider ?? 'claude'
  const to = PROVIDERS[d.to]
  const limits = d.to === 'codex' ? codex.limits : (accounts.accounts.find((a) => a.active)?.limits ?? [])
  const missing = d.to === 'codex' && codex.status !== 'ok' ? { missing: 'Codex is not installed. Install it, sign in once with “codex login” in a terminal, then try again.', 'signed-out': 'Codex is not signed in. Run “codex login” in a terminal, then try again.', loading: '', ok: '', error: codex.message ?? 'Codex did not answer.' }[codex.status] : ''
  const used = limits.some((l) => (l.pct ?? 0) >= 100)
  const model = modelOf(d.to === 'codex' ? codex.models : (caps?.models ?? []), choice.model)
  const send = async (): Promise<void> => {
    setBusy(true)
    const done = await attempt(call('handoff.send', { id: d.id, to: d.to, text, ...(model ? { model: model.id } : {}), ...(choice.effort ? { effort: choice.effort } : {}) }).then(() => true), `The chat could not go on with ${to}`)
    setBusy(false)
    if (done) closeDialog(d)
  }
  return (
    <DialogFrame
      title={`Go on with ${to}`} className="wide handoff" onClose={() => closeDialog(d)}
      footer={<><Button onClick={() => closeDialog(d)}>Stay with {PROVIDERS[from]}</Button><span className="grow" /><ModelPicker choice={choice} {...(meta ? { cwd: meta.cwd } : {})} onChange={(c) => setChoice((old) => ({ ...old, ...c }))} chevron /><Button tone="primary" icon={ArrowRight} busy={busy} disabled={!text.trim() || Boolean(missing)} onClick={() => void send()}>Send to {COMPANY[d.to]}</Button></>}
    >
      <p>{to} does not know this chat. It gets the message below, and nothing else from here. <b>It goes to {COMPANY[d.to]}</b>, so take out what should not leave. {draft.value?.resumes && `${to} took part earlier and still knows its own part.`}</p>
      {missing && <div className="notice-row warning"><TriangleAlert size={15} />{missing}</div>}
      {used && <div className="notice-row warning"><TriangleAlert size={15} />{to} has no usage left right now.</div>}
      {limits.length > 0 && <div className="handoff-limits">{limits.slice(0, 2).map((l) => <LimitRow key={l.key} limit={l} />)}</div>}
      {!draft.value ? draft.error ? <div className="notice-row error">{draft.error}</div> : <Loading label="Writing the handoff" /> : (
        <>
          <div className="dialog-tools">
            <Segmented label="How to show the message" value={show} options={[{ id: 'read', label: 'Read' }, { id: 'edit', label: 'Edit' }]} onChange={setShow} />
            <span className="muted">{plural(text.split(/\s+/).filter(Boolean).length, 'word')}{draft.value.files.length > 0 && ` · names ${plural(draft.value.files.length, 'file')}`}</span>
            <span className="grow" />
            {text !== draft.value.text && <Chip tone="blue">Changed by you</Chip>}
          </div>
          {show === 'edit' ? <GrowingText autoFocus className="boxed mono" aria-label="Handoff message" value={text} max={440} onChange={(e) => setText(e.target.value)} /> : <div className="boxed handoff-text"><Markdown text={text} /></div>}
        </>
      )}
      <p className="muted">{d.to === 'codex' ? 'Not available with ChatGPT: side chats, going back with files, widgets and the Browser pane tools, Ultracode, stopping single background tasks.' : 'All tools of Claude Code work again after the change.'} You can change back at any time.</p>
    </DialogFrame>
  )
}

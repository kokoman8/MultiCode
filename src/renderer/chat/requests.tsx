// What waits for my answer: approvals, questions, plans and forms.
import { ArrowUp, Bot, Check, ChevronDown, ClipboardList, ExternalLink, FormInput, MessageCircleQuestion, PanelRightOpen, ShieldQuestion } from 'lucide-react'
import { structuredPatch } from 'diff'
import { useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { MODES } from '../../shared/defaults.ts'
import type { FormRequest, PatchHunk, PendingRequest, PermissionMode, PermissionRequest, PlanRequest, QuestionRequest } from '../../shared/types.ts'
import { highlight } from '../lib/highlight.ts'
import { openFile, openWeb } from '../lib/open.ts'
import { useApp } from '../state/app.ts'
import { decide, metaOf, useChat } from '../state/chats.ts'
import { showPane } from '../state/layouts.ts'
import { Button, CheckBox, Chip, GrowingText, IconButton, Select, TextInput, Toggle } from '../ui/basics.tsx'
import { openMenu } from '../ui/menu.tsx'
import { cx, digitOf, relative } from '../lib/util.ts'
import { Counts, countsOf, Diff } from './Diff.tsx'
import { ChatContext, Markdown } from './Markdown.tsx'
import { mcpName } from './describe.ts'

const str = (value: unknown): string => (typeof value === 'string' ? value : '')

export function Requests({ chatId, active }: { chatId: string; active: boolean }): ReactNode {
  const pending = useChat(chatId)?.state.pending ?? []
  const first = pending[0]
  if (!first) return null
  return (
    <div className="requests">
      {pending.length > 1 && <div className="requests-count">{pending.length} things wait for you</div>}
      <OneRequest key={first.id} chatId={chatId} request={first} active={active} />
    </div>
  )
}

function OneRequest({ chatId, request, active }: { chatId: string; request: PendingRequest; active: boolean }): ReactNode {
  switch (request.kind) {
    case 'permission': return <Permission chatId={chatId} request={request} active={active} />
    case 'question': return <Questions chatId={chatId} request={request} active={active} />
    case 'plan': return <Plan chatId={chatId} request={request} active={active} />
    case 'form': return <Form chatId={chatId} request={request} />
  }
}

/** Keys that work while this chat is in use and no text is being written. */
function useKeys(active: boolean, handle: (e: KeyboardEvent, typing: boolean) => void): void {
  const latest = useRef(handle)
  latest.current = handle
  useEffect(() => {
    if (!active) return
    const key = (e: KeyboardEvent): void => {
      if (e.defaultPrevented || document.querySelector('.menu, .dialog-layer')) return
      const at = document.activeElement
      const field = at instanceof HTMLTextAreaElement || at instanceof HTMLInputElement
      const typing = field ? (at as HTMLInputElement).value.trim() !== '' : at instanceof HTMLElement && (at.isContentEditable || at.closest('.xterm, .cm-editor') !== null)
      latest.current(e, typing)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [active])
}

// ---------------------------------------------------------------- permission

function patchFrom(request: PermissionRequest): PatchHunk[] | undefined {
  const { toolName, input } = request
  const known = request.patch ?? input['patch']
  if (Array.isArray(known)) return known as PatchHunk[]
  // Pieces of a file end anywhere, so a missing line break at their end says nothing.
  const patch = (before: string, after: string): PatchHunk[] => structuredPatch('a', 'b', before, after, '', '', { context: 2 }).hunks.map((h) => ({ ...h, lines: h.lines.filter((l) => !l.startsWith('\\')) }))
  if (toolName === 'Edit' && (input['old_string'] !== undefined || input['new_string'] !== undefined)) return patch(str(input['old_string']), str(input['new_string']))
  if (toolName === 'MultiEdit' && Array.isArray(input['edits'])) return (input['edits'] as { old_string: string; new_string: string }[]).flatMap((e) => patch(e.old_string, e.new_string))
  if (toolName === 'Write') return patch('', str(input['content']))
  return undefined
}

function Permission({ chatId, request, active }: { chatId: string; request: PermissionRequest; active: boolean }): ReactNode {
  const [denying, setDenying] = useState(false)
  const [text, setText] = useState('')
  const box = useRef<HTMLTextAreaElement>(null)
  const answer = (always?: number): void => void decide(chatId, request.id, { kind: 'allow', ...(always !== undefined ? { always } : {}) })
  const deny = (message?: string): void => void decide(chatId, request.id, { kind: 'deny', ...(message?.trim() ? { message: message.trim() } : {}) })
  useKeys(active && !denying, (e) => {
    if (e.key === 'Enter' && e.ctrlKey && !e.shiftKey) {
      e.preventDefault()
      answer()
    } else if (e.key === 'Enter' && e.ctrlKey && e.shiftKey && request.always.length) {
      e.preventDefault()
      answer(0)
    }
  })
  useEffect(() => {
    if (denying) box.current?.focus()
  }, [denying])
  const always = request.always
  return (
    <div className="request" role="group" aria-label={request.title}>
      <div className="request-head">
        <ShieldQuestion size={16} />
        <b>{request.title}</b>
        {request.agentId && <Chip icon={Bot}>subagent</Chip>}
      </div>
      {request.description && <div className="muted">{request.description}</div>}
      <PermissionBody request={request} chatId={chatId} />
      {request.reason && <div className="request-reason">{request.reason}</div>}
      {denying ? (
        <form className="request-reply" onSubmit={(e) => (e.preventDefault(), deny(text))}>
          <GrowingText
            ref={box} value={text} placeholder="Say what to do instead (optional)" aria-label="What to do instead" max={160} onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), deny(text))
              else if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), setDenying(false))
            }}
          />
          <Button size="small" onClick={() => setDenying(false)}>Back</Button>
          <Button size="small" tone="primary" onClick={() => deny(text)}>{text.trim() ? 'Deny and tell' : 'Deny'}</Button>
        </form>
      ) : (
        <div className="request-actions">
          <Button tone="primary" keys="Ctrl+Enter" onClick={() => answer()}>Allow once</Button>
          {always.length === 1 && <Button title={always[0]!.detail} onClick={() => answer(0)}>{always[0]!.label}</Button>}
          {always.length > 1 && <Button onClick={(e) => openMenu(e.currentTarget, always.map((a, n) => ({ label: a.label, ...(a.detail ? { detail: a.detail } : {}), onPick: () => answer(n) })), { side: 'top' })}>Always allow <ChevronDown size={14} /></Button>}
          <span className="grow" />
          <Button onClick={() => setDenying(true)}>Deny</Button>
        </div>
      )}
      {always.length === 1 && always[0]!.detail && !denying && <div className="request-note">{always[0]!.label}: {always[0]!.detail}</div>}
    </div>
  )
}

function PermissionBody({ request, chatId }: { request: PermissionRequest; chatId: string }): ReactNode {
  const { toolName, input } = request
  const cwd = metaOf(chatId)?.cwd ?? ''
  const patch = useMemo(() => patchFrom(request), [request])
  const command = str(input['command'])
  if (command && (toolName === 'Bash' || toolName === 'PowerShell' || toolName === 'Shell')) {
    const html = highlight(command, toolName === 'Bash' ? 'bash' : 'powershell')
    return <pre className="request-code">{html === undefined ? command : <code dangerouslySetInnerHTML={{ __html: html }} />}</pre>
  }
  const path = str(input['file_path']) || str(input['notebook_path']) || str(input['path'])
  const files = request.files ?? (patch ? [{ path, patch }] : [])
  if (files.length) return files.map((f) => (
    <div key={f.path} className="request-diff">
      <div className="request-file">
        <button type="button" className="file-link" onClick={() => void openFile(chatId, f.path, 'files')}>{relative(f.path, cwd)}</button>
        <Counts {...countsOf(f.patch)} />
      </div>
      <Diff hunks={f.patch} path={f.path} limit={300} />
    </div>
  ))
  if (path && Object.keys(input).length === 1) return <pre className="request-code">{relative(path, cwd)}</pre>
  const url = str(input['url'])
  if (url && !mcpName(toolName)) return <div className="request-code"><button type="button" className="link" onClick={() => void openWeb(chatId, url, true)}>{url}</button>{input['prompt'] ? <div className="muted">{str(input['prompt'])}</div> : null}</div>
  const args = Object.entries(input).filter(([, v]) => v !== undefined && v !== '')
  if (args.length === 0) return null
  return (
    <dl className="tool-args request-args">
      {args.map(([key, value]) => <div key={key}><dt>{key.replaceAll('_', ' ')}</dt><dd>{typeof value === 'string' ? value : JSON.stringify(value, null, 1)}</dd></div>)}
    </dl>
  )
}

// ---------------------------------------------------------------- questions

interface Answer {
  picks: string[]
  other: string
  otherOn: boolean
  note: string
}
const blank: Answer = { picks: [], other: '', otherOn: false, note: '' }
const answered = (a: Answer): boolean => a.picks.length > 0 || (a.otherOn && a.other.trim() !== '')

function Questions({ chatId, request, active }: { chatId: string; request: QuestionRequest; active: boolean }): ReactNode {
  const { questions } = request
  const [at, setAt] = useState(0)
  const [answers, setAnswers] = useState<Answer[]>(() => questions.map(() => blank))
  const [noting, setNoting] = useState(false)
  const singleKeys = useApp((s) => s.settings.singleKeys)
  const other = useRef<HTMLInputElement>(null)
  const q = questions[at]!
  const a = answers[at]!
  const change = (patch: Partial<Answer>): void => setAnswers((all) => all.map((x, n) => (n === at ? { ...x, ...patch } : x)))
  const send = (all: Answer[]): void => {
    const text = (x: Answer): string => [...x.picks, ...(x.otherOn && x.other.trim() ? [x.other.trim()] : [])].join(', ')
    const notes = Object.fromEntries(questions.flatMap((question, n) => (all[n]!.note.trim() ? [[question.question, all[n]!.note.trim()]] : [])))
    void decide(chatId, request.id, { kind: 'answers', answers: Object.fromEntries(questions.map((question, n) => [question.question, text(all[n]!)])), ...(Object.keys(notes).length ? { notes } : {}) })
  }
  const onward = (all: Answer[]): void => {
    const open = questions.findIndex((_, n) => n > at && !answered(all[n]!))
    if (open >= 0) setAt(open)
    else if (all.every(answered)) send(all)
    else setAt(all.findIndex((x) => !answered(x)))
  }
  const pick = (label: string): void => {
    if (q.multiSelect) return change({ picks: a.picks.includes(label) ? a.picks.filter((p) => p !== label) : [...a.picks, label] })
    const next = { ...a, picks: [label], otherOn: false }
    const all = answers.map((x, n) => (n === at ? next : x))
    setAnswers(all)
    // One simple question is answered by one click; a preview or a note needs a second look.
    if (!q.options.some((o) => o.preview) && !noting) onward(all)
  }
  useKeys(active, (e, typing) => {
    if (e.key === 'Enter' && e.ctrlKey && answered(a)) return e.preventDefault(), onward(answers)
    if (typing || !singleKeys || e.ctrlKey || e.altKey || e.metaKey || !digitOf(e)) return
    const n = digitOf(e) - 1
    if (n < q.options.length) (e.preventDefault(), pick(q.options[n]!.label))
    else if (n === q.options.length) (e.preventDefault(), change({ otherOn: true, ...(q.multiSelect ? {} : { picks: [] }) }), setTimeout(() => other.current?.focus(), 0))
  })
  const shown = q.options.find((o) => o.label === (a.picks.at(-1) ?? q.options.find((x) => x.preview)?.label))?.preview
  const last = answers.filter(answered).length >= questions.length - (answered(a) ? 0 : 1) && questions.every((_, n) => n === at || answered(answers[n]!))
  return (
    <div className="request question" role="group" aria-label="Question">
      {questions.length > 1 ? (
        <div className="question-tabs" role="tablist">
          {questions.map((x, n) => <button key={n} type="button" role="tab" aria-selected={n === at} className={cx(n === at && 'on')} onClick={() => setAt(n)}>{answered(answers[n]!) && <Check size={12} />}{x.header ?? `Question ${n + 1}`}</button>)}
        </div>
      ) : <div className="request-head"><MessageCircleQuestion size={16} />{q.header && <span className="muted">{q.header}</span>}</div>}
      <div className="question-text">{q.question}</div>
      <div className={cx('question-body', shown !== undefined && 'with-preview')}>
        <div className="options">
          {q.options.map((o, n) => (
            <button key={o.label} type="button" className={cx('option', a.picks.includes(o.label) && 'on')} aria-pressed={a.picks.includes(o.label)} onClick={() => pick(o.label)}>
              {q.multiSelect ? <CheckBox on={a.picks.includes(o.label)} label={o.label} onChange={() => pick(o.label)} /> : <kbd>{n + 1}</kbd>}
              <span><b>{o.label}</b>{o.description && <span className="muted">{o.description}</span>}</span>
            </button>
          ))}
          <div className={cx('option other', a.otherOn && 'on')} onClick={() => (change({ otherOn: true, ...(q.multiSelect ? {} : { picks: [] }) }), other.current?.focus())}>
            {q.multiSelect ? <CheckBox on={a.otherOn && a.other.trim() !== ''} label="Something else" onChange={() => change({ otherOn: !a.otherOn })} /> : <kbd>{q.options.length + 1}</kbd>}
            <input
              ref={other} value={a.other} placeholder="Something else" aria-label="Something else" spellCheck onChange={(e) => change({ other: e.target.value, otherOn: true, ...(q.multiSelect ? {} : { picks: [] }) })}
              onKeyDown={(e) => e.key === 'Enter' && a.other.trim() && (e.preventDefault(), onward(answers))}
            />
          </div>
        </div>
        {shown !== undefined && <div className="option-preview"><Markdown text={/^\s*(```|#|[-*] |\|)/.test(shown) ? shown : `\`\`\`\n${shown}\n\`\`\``} /></div>}
      </div>
      {noting && <GrowingText autoFocus value={a.note} placeholder="Add a note to your answer" aria-label="Note" className="question-note" onChange={(e) => change({ note: e.target.value })} />}
      <div className="request-actions">
        <Button tone="primary" disabled={!answered(a)} keys="Ctrl+Enter" onClick={() => onward(answers)}>{last ? 'Submit' : 'Next'}</Button>
        {!noting && <Button tone="ghost" onClick={() => setNoting(true)}>Add note</Button>}
        <span className="grow" />
        <Button onClick={() => void decide(chatId, request.id, { kind: 'deny', message: 'The user skipped the question. Go on with your best judgement, or ask differently.' })}>Skip</Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- plan

export function Plan({ chatId, request, active }: { chatId: string; request: PlanRequest; active: boolean }): ReactNode {
  const [text, setText] = useState('')
  const settings = useApp((s) => s.settings)
  const approve = (mode: PermissionMode): void => void decide(chatId, request.id, { kind: 'approve-plan', mode, ...(text.trim() ? { feedback: text.trim() } : {}) })
  const revise = (): void => void decide(chatId, request.id, { kind: 'revise-plan', message: text.trim() })
  useKeys(active, (e) => {
    if (e.key === 'Enter' && e.ctrlKey) {
      e.preventDefault()
      if (text.trim()) revise()
      else approve('acceptEdits')
    }
  })
  const modes = MODES.filter((m) => m.id !== 'plan' && (m.id !== 'bypassPermissions' || settings.allowBypass))
  return (
    <div className="request plan-request" role="group" aria-label="Plan">
      <div className="request-head">
        <ClipboardList size={16} />
        <b>Ready to start?</b>
        <span className="grow" />
        <Button size="small" tone="ghost" icon={PanelRightOpen} onClick={() => showPane(chatId, 'plan')}>Open in pane</Button>
      </div>
      {request.plan.trim() ? <div className="plan-scroll" tabIndex={0}><Markdown text={request.plan} /></div> : <div className="muted">Claude has finished planning and asks to start.</div>}
      <div className="request-reply">
        <GrowingText value={text} max={160} placeholder="What should change? Leave empty to approve" aria-label="Changes to the plan" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && text.trim() && (e.preventDefault(), revise())} />
        {text.trim() && <IconButton icon={ArrowUp} label="Send back" className="round" onClick={revise} />}
      </div>
      <div className="request-actions">
        <Button tone="primary" {...(text.trim() ? {} : { keys: 'Ctrl+Enter' })} onClick={() => approve('acceptEdits')}>Approve and accept edits</Button>
        <Button onClick={() => approve('default')}>Approve, ask before edits</Button>
        <Button aria-label="Approve in another mode" onClick={(e) => openMenu(e.currentTarget, modes.map((m) => ({ label: `Approve in ${m.name}`, detail: m.detail, onPick: () => approve(m.id) })), { side: 'top' })}><ChevronDown size={14} /></Button>
        <span className="grow" />
        <Button disabled={!text.trim()} onClick={revise}>Revise</Button>
      </div>
    </div>
  )
}

// ---------------------------------------------------------------- forms of MCP servers

function Form({ chatId, request }: { chatId: string; request: FormRequest }): ReactNode {
  const [values, setValues] = useState<Record<string, unknown>>(() => Object.fromEntries(request.fields.map((f) => [f.name, f.default ?? (f.type === 'boolean' ? false : '')])))
  const set = (name: string, value: unknown): void => setValues((v) => ({ ...v, [name]: value }))
  const missing = request.fields.some((f) => f.required && f.type !== 'boolean' && String(values[f.name] ?? '').trim() === '')
  const send = (): void => {
    const content = Object.fromEntries(request.fields.flatMap((f) => (values[f.name] === '' ? [] : [[f.name, f.type === 'number' ? Number(values[f.name]) : values[f.name]]])))
    void decide(chatId, request.id, { kind: 'form', action: 'accept', content })
  }
  return (
    <div className="request" role="group" aria-label="Form">
      <div className="request-head"><FormInput size={16} /><b>{request.server} asks for something</b></div>
      <div className="question-text">{request.message}</div>
      {request.url && <div className="request-code"><button type="button" className="link" onClick={() => void openWeb(chatId, request.url!, true)}>{request.url} <ExternalLink size={12} className="inline-icon" /></button></div>}
      {request.fields.map((f) => (
        <label key={f.name} className="form-field">
          <span>{f.title ?? f.name}{f.required && ' *'}</span>
          {f.type === 'boolean' ? <Toggle on={values[f.name] === true} label={f.title ?? f.name} onChange={(on) => set(f.name, on)} />
            : f.type === 'enum' ? <Select label={f.title ?? f.name} value={String(values[f.name] ?? '')} options={(f.options ?? []).map((o) => ({ id: o, label: o }))} onChange={(v) => set(f.name, v)} />
              : <TextInput inputMode={f.type === 'number' ? 'decimal' : 'text'} value={String(values[f.name] ?? '')} onChange={(e) => set(f.name, e.target.value)} />}
          {f.description && <span className="muted">{f.description}</span>}
        </label>
      ))}
      <div className="request-note">This goes to the MCP server “{request.server}”. Do not enter passwords or keys here.</div>
      <div className="request-actions">
        <Button tone="primary" disabled={missing} onClick={send}>{request.url ? 'Done' : 'Send'}</Button>
        <span className="grow" />
        <Button onClick={() => void decide(chatId, request.id, { kind: 'form', action: 'decline' })}>Decline</Button>
      </div>
    </div>
  )
}

export const useChatId = (): string | undefined => useContext(ChatContext)

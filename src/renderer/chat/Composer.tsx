import { QuoteCards } from './Quote.tsx'
// The message box: text, attachments, the / and @ lists, suggestions.
import { ArrowUp, Bot, File, Folder, Mic, Paperclip, Plus, Puzzle, Shield, Slash, Square } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { menuCommands, routeCommand, type MenuCommand } from '../../shared/commands.ts'
import { modeName } from '../../shared/defaults.ts'
import type { Attachment, PermissionMode } from '../../shared/types.ts'
import { call } from '../lib/api.ts'
import { runCommand, type Place } from '../lib/commands.ts'
import { attempt, go, notify, openDialog, useApp } from '../state/app.ts'
import { withQuotes, attach, chatOf, clearDraft, draftOf, registerBox, sendNow, setDraft, useDraft } from '../state/chats.ts'
import { IconButton } from '../ui/basics.tsx'
import { openMenu, type MenuItem } from '../ui/menu.tsx'
import { baseName, cx, dirName, fuzzy, useDebounced, useLatest } from '../lib/util.ts'
import { Conversation } from './Voice.tsx'
import { AttachmentChip } from './items.tsx'
import { modeMenu, useCapabilities } from './pickers.tsx'

export interface ComposerProps {
  draftKey: string
  place: Place
  placeholder: string
  running?: boolean
  suggestion?: string
  mode: PermissionMode
  onMode(mode: PermissionMode): void
  onSend(text: string, attachments: Attachment[]): void
  /** Interrupts the running step first. */
  onSendNow?(text: string, attachments: Attachment[]): void
  onStop?(): void
  tall?: boolean
  autoFocus?: boolean
  /** Reason why nothing can be sent now. */
  blocked?: string | undefined
}

/** Files dropped or pasted: those on disk by path, the others as a copy. */
export async function attachFiles(key: string, files: File[], sessionId?: string): Promise<void> {
  const paths: string[] = []
  const copies: Attachment[] = []
  for (const file of files) {
    const path = window.switchboard.pathOf(file)
    if (path) paths.push(path)
    else {
      const added = await attempt(async () => call('files.attach', { name: file.name || 'Pasted image.png', type: file.type, bytes: new Uint8Array(await file.arrayBuffer()) }), 'The file could not be attached')
      if (added) copies.push(added)
    }
  }
  const described = paths.length ? await attempt(call('files.describe', { paths, ...(sessionId && !sessionId.startsWith('side-') ? { sessionId } : {}) }), 'The file could not be attached') : []
  attach(key, [...(described ?? []), ...copies])
}

const SHOWN = 'application/x-switchboard-image'

/** Lets pictures be dragged out of a chat; without this only their address would arrive. */
export function startImageDrag(): void {
  addEventListener('dragstart', (e) => {
    const src = e.target instanceof HTMLImageElement ? e.target.src : ''
    if (src.startsWith('sb-media:')) e.dataTransfer?.setData(SHOWN, src)
  })
}

/** True when this drag brings something a message can carry. */
export const canAttach = (data: DataTransfer): boolean => data.types.includes('Files') || data.types.includes(SHOWN)

/** Attaches what was dropped. */
export async function attachDrop(key: string, data: DataTransfer, sessionId?: string): Promise<void> {
  const src = data.getData(SHOWN)
  if (!src) return attachFiles(key, [...data.files], sessionId)
  const added = await attempt(call('files.attachShown', { src }), 'The picture could not be attached')
  if (added) attach(key, [added])
}

interface Choice {
  id: string
  label: string
  detail?: string
  hint?: string
  group?: string
  icon: typeof File
  /** Text that replaces what was typed. */
  text: string
  /** Runs at once with Enter. */
  runs?: boolean
}

type Trigger = { kind: 'command' | 'mention'; query: string; from: number; to: number }

function triggerAt(text: string, caret: number): Trigger | undefined {
  const before = text.slice(0, caret)
  const command = /^\/([\w:.-]*)$/.exec(before)
  if (command) return { kind: 'command', query: command[1]!, from: 0, to: caret }
  const mention = /(?:^|\s)@("?)([^\s@"]*)$/.exec(before)
  if (mention) return { kind: 'mention', query: mention[2]!, from: caret - mention[2]!.length - mention[1]!.length - 1, to: caret }
  return undefined
}

export function Composer({ draftKey, place, placeholder, running, suggestion, mode, onMode, onSend, onSendNow, onStop, tall, autoFocus, blocked }: ComposerProps): ReactNode {
  const draft = useDraft(draftKey)
  const [voice, setVoice] = useState(false)
  const area = useRef<HTMLTextAreaElement>(null)
  const [caret, setCaret] = useState(0)
  const [closed, setClosed] = useState<string>()
  const [at, setAt] = useState(0)
  const past = useRef(-1)
  const suggestions = useApp((s) => s.settings.suggestions)
  const caps = useCapabilities(place.provider, place.cwd)
  const { text, attachments, quotes = [] } = draft
  const trigger = triggerAt(text, caret)
  const triggerKey = trigger ? `${trigger.kind}${trigger.from}` : undefined
  const open = trigger !== undefined && closed !== triggerKey
  const choices = useChoices(open ? trigger : undefined, place, caps)
  const ghost = suggestions && suggestion && !text && attachments.length === 0 && !quotes.length && !running ? suggestion : undefined

  useEffect(() => registerBox(draftKey, () => area.current?.focus()), [draftKey])
  useEffect(() => {
    if (autoFocus) area.current?.focus()
  }, [autoFocus, draftKey])
  useEffect(() => setAt(0), [trigger?.query, triggerKey])
  useEffect(() => {
    if (!trigger) setClosed(undefined)
  }, [trigger === undefined])

  const setText = (value: string, position = value.length): void => {
    setDraft(draftKey, { text: value })
    setCaret(position)
    requestAnimationFrame(() => {
      area.current?.setSelectionRange(position, position)
      area.current?.focus()
    })
  }

  const submit = (value = draftOf(draftKey).text, now_ = false): void => {
    const now = draftOf(draftKey)
    if (!value.trim() && now.attachments.length === 0 && !now.quotes?.length) return
    if (blocked) return notify({ tone: 'warning', text: blocked })
    clearDraft(draftKey)
    past.current = -1
    void runCommand(withQuotes(value, now.quotes), now.attachments, { ...place, draftKey }, now_ && running && onSendNow ? onSendNow : onSend)
  }

  const take = (choice: Choice, enter: boolean): void => {
    if (!trigger) return
    if (choice.runs && enter) return submit(choice.text.trim())
    const next = text.slice(0, trigger.from) + choice.text + text.slice(trigger.to).replace(/^ /, '')
    setText(next, trigger.from + choice.text.length)
  }

  const recallPrompt = (step: 1 | -1): boolean => {
    if (!place.chatId) return false
    const prompts = (chatOf(place.chatId)?.timeline.items ?? []).flatMap((i) => (i.type === 'user' && i.text.trim() && (!i.from || i.from.kind === 'button') ? [i.text] : [])).reverse()
    const next = past.current + step
    if (next >= prompts.length) return false
    past.current = Math.max(-1, next)
    setText(next < 0 ? '' : prompts[next]!)
    return true
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>): void => {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'Enter' && e.altKey && !e.ctrlKey) {
      // As in the terminal: a new line.
      e.preventDefault()
      const { selectionStart: from, selectionEnd: to } = e.currentTarget
      return setText(`${text.slice(0, from)}\n${text.slice(to)}`, from + 1)
    }
    if (e.key === 'Enter' && e.ctrlKey && !e.shiftKey && running && place.chatId) {
      if (text.trim() || attachments.length || quotes.length) return e.preventDefault(), submit(undefined, true)
      const waiting = chatOf(place.chatId)?.timeline.items.find((i) => i.type === 'user' && i.queued)
      if (waiting) return e.preventDefault(), void sendNow(place.chatId, waiting.id)
    }
    if (open && choices.length > 0) {
      const now = choices[Math.min(at, choices.length - 1)]!
      if (e.key === 'ArrowDown') return e.preventDefault(), setAt((at + 1) % choices.length)
      if (e.key === 'ArrowUp') return e.preventDefault(), setAt((at - 1 + choices.length) % choices.length)
      // A command typed in full runs at once, also when the list has something similar on top.
      const typed = e.key === 'Enter' && !e.shiftKey && at === 0 && trigger.kind === 'command' && trigger.to === text.trimEnd().length ? routeCommand(text, caps?.commands ?? [], place.provider) : undefined
      if (typed && typed.to !== 'unknown') return e.preventDefault(), submit()
      if ((e.key === 'Enter' && !e.shiftKey && !e.ctrlKey) || (e.key === 'Tab' && !e.shiftKey)) return e.preventDefault(), take(now, e.key === 'Enter')
    }
    if (open && e.key === 'Escape') return e.preventDefault(), e.stopPropagation(), setClosed(triggerKey)
    if (ghost && (e.key === 'Tab' || e.key === 'ArrowRight') && !e.shiftKey && !e.ctrlKey && !e.altKey) return e.preventDefault(), setText(ghost)
    if (e.key === 'Enter' && !e.shiftKey && !e.altKey && !(e.ctrlKey && !text.trim())) return e.preventDefault(), submit()
    if (e.key === 'ArrowUp' && !e.shiftKey && !e.ctrlKey && (text === '' || past.current >= 0) && area.current?.selectionStart === (text === '' ? 0 : text.length) && recallPrompt(1)) return e.preventDefault()
    if (e.key === 'ArrowDown' && !e.shiftKey && !e.ctrlKey && past.current >= 0 && recallPrompt(-1)) return e.preventDefault()
  }

  const onPaste = (e: React.ClipboardEvent): void => {
    const files = [...e.clipboardData.files]
    if (files.length === 0) return
    // Office programs put a picture next to copied text; the text is what was meant.
    if (e.clipboardData.getData('text/plain').trim()) return
    e.preventDefault()
    void attachFiles(draftKey, files, place.chatId)
  }

  const pickFiles = async (): Promise<void> => {
    const added = await attempt(call('files.pickFiles', place.cwd ? { from: place.cwd } : {}))
    if (added?.length) attach(draftKey, added)
    area.current?.focus()
  }

  const plus = (anchor: Element): void => {
    const commands = menuCommands(caps?.commands ?? [], place.provider)
    const insert = (c: MenuCommand): MenuItem => ({ label: `/${c.name}`, detail: c.description, onPick: () => setText(`/${c.name} ${draftOf(draftKey).text}`) })
    const skills = commands.filter((c) => c.group === 'Skills')
    const plugins = commands.filter((c) => c.group === 'Plugins')
    openMenu(anchor, [
      ...(place.chatId ? [{ label: voice ? 'End voice mode' : 'Start voice mode', icon: Mic, onPick: () => setVoice(!voice) }] : []),
      { label: 'Dictate a message', icon: Mic, onPick: () => openDialog({ kind: 'voice', draftKey }) },
      { label: 'Add photos and files', icon: Paperclip, onPick: () => void pickFiles() },
      { label: 'Add a folder or file with @', icon: Folder, onPick: () => setText(`${draftOf(draftKey).text}${/(^|\s)$/.test(draftOf(draftKey).text) ? '' : ' '}@`) },
      'line',
      { label: 'Commands', icon: Slash, items: commands.filter((c) => c.group !== 'Skills' && c.group !== 'Plugins').map(insert) },
      { label: 'Skills', icon: Puzzle, items: [...skills.map(insert), ...(skills.length ? (['line'] as const) : []), { label: 'Manage skills', onPick: () => go({ page: 'plugins', tab: 'skills', ...(place.cwd ? { folder: place.cwd } : {}) }) }] },
      { label: 'Plugins', icon: Puzzle, items: [...plugins.map(insert), ...(plugins.length ? (['line'] as const) : []), { label: 'Manage plugins', onPick: () => go({ page: 'plugins', tab: 'plugins', ...(place.cwd ? { folder: place.cwd } : {}) }) }] },
      'line',
      { label: 'Permission mode', icon: Shield, hint: modeName(mode), items: modeMenu({ mode, provider: place.provider, onChange: onMode, ...(place.cwd ? { cwd: place.cwd } : {}) }) }
    ], { side: 'top', align: 'start', label: 'Add', width: 280 })
  }

  const ready = (text.trim() !== '' || attachments.length > 0 || quotes.length > 0) && !blocked
  return (
    <div className="composer-wrap">
      {voice && place.chatId && <Conversation id={place.chatId} end={() => setVoice(false)} />}
      {open && choices.length > 0 && <ChoiceList choices={choices} at={Math.min(at, choices.length - 1)} onAt={setAt} onPick={(c) => take(c, true)} label={trigger.kind === 'command' ? 'Commands' : 'Files and subagents'} below={tall === true} />}
      <div className={cx('composer', tall && 'tall')} onPointerDown={(e) => e.target === e.currentTarget && (e.preventDefault(), area.current?.focus())}>
        {quotes.length > 0 && <QuoteCards chatId={draftKey} quotes={quotes} />}
        {attachments.length > 0 && (
          <div className="attachments">
            {attachments.map((a, n) => <AttachmentChip key={`${a.path ?? a.name}${n}`} item={a} onRemove={() => setDraft(draftKey, { attachments: attachments.filter((_, m) => m !== n) })} />)}
          </div>
        )}
        <div className="composer-line">
          {!tall && <IconButton icon={Plus} size={18} label="Add files, skills and more" data-picker="plus" onClick={(e) => plus(e.currentTarget)} />}
          <Area
            box={area} value={text} placeholder={ghost ?? placeholder} ghost={ghost !== undefined} label={place.chatId ? 'Message' : 'Describe a task'} expanded={open && choices.length > 0}
            onChange={(value, position) => {
              past.current = -1
              setDraft(draftKey, { text: value })
              setCaret(position)
            }}
            onCaret={setCaret} onKeyDown={onKeyDown} onPaste={onPaste}
          />
          {!tall && <SendButtons running={running} ready={ready} onSend={() => submit()} onStop={onStop} />}
        </div>
        {tall && (
          <div className="composer-foot">
            <IconButton icon={Plus} size={18} label="Add files, skills and more" data-picker="plus" onClick={(e) => plus(e.currentTarget)} />
            <span className="grow" />
            <SendButtons running={running} ready={ready} onSend={() => submit()} onStop={onStop} />
          </div>
        )}
      </div>
    </div>
  )
}

function SendButtons({ running, ready, onSend, onStop }: { running: boolean | undefined; ready: boolean; onSend(): void; onStop: (() => void) | undefined }): ReactNode {
  return (
    <>
      {running && onStop && <IconButton icon={Square} size={12} label="Stop" keys="Esc" className="stop" onClick={onStop} />}
      {(ready || !running) && <IconButton icon={ArrowUp} size={17} label={running ? 'Queue. Ctrl+Enter interrupts and sends now' : 'Send'} keys="Enter" className="send" disabled={!ready} onClick={onSend} />}
    </>
  )
}

function Area({ box, value, placeholder, ghost, label, expanded, onChange, onCaret, onKeyDown, onPaste }: { box: React.RefObject<HTMLTextAreaElement | null>; value: string; placeholder: string; ghost: boolean; label: string; expanded: boolean; onChange(value: string, caret: number): void; onCaret(caret: number): void; onKeyDown(e: React.KeyboardEvent<HTMLTextAreaElement>): void; onPaste(e: React.ClipboardEvent): void }): ReactNode {
  const fit = useCallback(() => {
    const area = box.current
    if (!area) return
    area.style.height = '0'
    const max = Math.max(120, window.innerHeight * 0.4)
    area.style.height = `${Math.min(area.scrollHeight, max)}px`
    area.style.overflowY = area.scrollHeight > max ? 'auto' : 'hidden'
  }, [])
  useEffect(fit, [value, placeholder])
  useEffect(() => {
    if (!box.current) return
    let width = 0
    const observer = new ResizeObserver(([entry]) => {
      if (!entry || entry.contentRect.width === width) return
      width = entry.contentRect.width
      fit()
    })
    observer.observe(box.current)
    return () => observer.disconnect()
  }, [])
  return (
    <textarea
      ref={box} rows={1} value={value} placeholder={placeholder} aria-label={label} role="combobox" aria-expanded={expanded} aria-autocomplete="list" className={cx('composer-text', ghost && 'ghost')} spellCheck
      onChange={(e) => onChange(e.target.value, e.target.selectionStart)} onSelect={(e) => onCaret(e.currentTarget.selectionStart)} onKeyDown={onKeyDown} onPaste={onPaste}
    />
  )
}

function useChoices(trigger: Trigger | undefined, place: Place, caps: ReturnType<typeof useCapabilities>): Choice[] {
  const [files, setFiles] = useState<{ query: string; list: { path: string; dir: boolean }[] }>({ query: '', list: [] })
  const query = trigger?.query ?? ''
  const late = useDebounced(query, 60)
  const mention = trigger?.kind === 'mention'
  const cwd = useLatest(place.cwd)
  useEffect(() => {
    if (!mention || !cwd.current) return
    let alive = true
    call('files.search', { cwd: cwd.current, query: late, limit: 30 }).then((list) => alive && setFiles({ query: late, list }), () => {})
    return () => {
      alive = false
    }
  }, [mention, late, place.cwd])
  return useMemo(() => {
    if (!trigger) return []
    if (trigger.kind === 'command') {
      const all = menuCommands(caps?.commands ?? [], place.provider)
      const scored = all.flatMap((c) => {
        const score = query ? fuzzy(c.name, query) : 0
        return score === undefined ? [] : [{ c, score }]
      })
      if (query) scored.sort((a, b) => b.score - a.score)
      return scored.map(({ c }): Choice => ({ id: c.name, label: `/${c.name}`, detail: c.description, icon: Slash, text: `/${c.name} `, runs: !c.hint, ...(c.hint ? { hint: c.hint } : {}), ...(query ? {} : { group: c.group }) }))
    }
    const agents = place.provider === 'claude' ? (caps?.agents ?? []).filter((a) => fuzzy(a.name, query) !== undefined) : []
    const found = files.list.map((f): Choice => ({ id: f.path, label: baseName(f.path), detail: dirName(f.path), icon: f.dir ? Folder : File, text: /\s/.test(f.path) ? `@"${f.path}" ` : `@${f.path} `, ...(query ? {} : { group: 'Files' }) }))
    const helpers = agents.slice(0, 8).map((a): Choice => ({ id: `agent-${a.name}`, label: a.name, detail: a.description, icon: Bot, text: `@agent-${a.name} `, ...(query ? {} : { group: 'Subagents' }) }))
    return [...found.slice(0, query ? 20 : 12), ...helpers]
  }, [trigger?.kind, query, files, caps, place.provider])
}

function ChoiceList({ choices, at, onAt, onPick, label, below }: { choices: Choice[]; at: number; onAt(n: number): void; onPick(choice: Choice): void; label: string; below: boolean }): ReactNode {
  const rows = useRef(new Map<number, HTMLElement>())
  useEffect(() => void rows.current.get(at)?.scrollIntoView({ block: 'nearest' }), [at])
  let group: string | undefined
  return (
    <div className={cx('choices', below && 'below')} role="listbox" aria-label={label}>
      {choices.map((c, n) => {
        const heading = c.group !== undefined && c.group !== group ? (group = c.group) : undefined
        return (
          <div key={c.id}>
            {heading && <div className="menu-heading">{heading}</div>}
            <div ref={(el) => void (el ? rows.current.set(n, el) : rows.current.delete(n))} role="option" aria-selected={n === at} className={cx('choice', n === at && 'at')} onPointerMove={() => n !== at && onAt(n)} onPointerDown={(e) => (e.preventDefault(), onPick(c))}>
              <c.icon size={15} />
              <span className="choice-label">{c.label}{c.hint && <span className="muted"> {c.hint}</span>}</span>
              {c.detail && <span className="choice-detail">{c.detail}</span>}
            </div>
          </div>
        )
      })}
    </div>
  )
}

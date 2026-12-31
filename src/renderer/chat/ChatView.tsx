// One chat: header, transcript, what waits for me, message box and its panes.
import { ArrowUpFromLine, Ellipsis, ListTree, PanelRight, TriangleAlert } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { PermissionMode, Provider } from '../../shared/types.ts'
import { call } from '../lib/api.ts'
import type { Place } from '../lib/commands.ts'
import { attempt, go, openDialog, useApp } from '../state/app.ts'
import { loadChat, sendMessage, stopChat, useChat, useMeta } from '../state/chats.ts'
import { focusPane, setRail, toggleSide, useLayout, useLayouts } from '../state/layouts.ts'
import { Button, IconButton, Loading, Empty } from '../ui/basics.tsx'
import { openMenu } from '../ui/menu.tsx'
import { Safe } from '../ui/Safe.tsx'
import { Bar } from '../shell/Bar.tsx'
import { sessionMenu, RenameField } from '../shell/session-menu.tsx'
import { cx, useSize } from '../lib/util.ts'
import { attachDrop, canAttach, Composer } from './Composer.tsx'
import { ChatContext } from './Markdown.tsx'
import { ContextMeter, EnvironmentChip, FolderChip, ModelPicker, ModePicker, ProviderPicker, type Choice } from './pickers.tsx'
import { Requests } from './requests.tsx'
import { Transcript } from './Transcript.tsx'
import { Rail } from '../panes/Rail.tsx'

const RAIL = 318
/** The details have room beside the chat; small panes then sit below them instead of floating. */
export const railFits = (width: number, alone: boolean, side: boolean, on = true): boolean => on && alone && !side && width > 980

export function ChatView({ id, focused, first, last, alone, onFocus }: { id: string; focused: boolean; first: boolean; last: boolean; alone: boolean; onFocus(): void }): ReactNode {
  const chat = useChat(id)
  const meta = useMeta(id)
  const layout = useLayout(id)
  const railOn = useLayouts((s) => s.rail)
  const root = useRef<HTMLDivElement>(null)
  const { width } = useSize(root)
  const side = !layout.hidden && layout.left.length + layout.right.length > 0
  const rail = railFits(width, alone, side, railOn)
  useEffect(() => {
    if (!chat || chat.status === 'error') void loadChat(id)
  }, [id])

  const [dropping, setDropping] = useState(false)
  const onDrop = (e: React.DragEvent): void => {
    if (!canAttach(e.dataTransfer)) return
    e.preventDefault()
    setDropping(false)
    void attachDrop(id, e.dataTransfer, id)
  }
  return (
    <ChatContext value={id}>
      <section
        ref={root} data-chat={id} className={cx('chat', !focused && !alone && 'dimmed')} aria-label={meta?.title ?? 'Chat'} onPointerDownCapture={() => (onFocus(), focusPane(id, undefined))} onFocusCapture={onFocus}
        onDragOver={(e) => canAttach(e.dataTransfer) && (e.preventDefault(), setDropping(true))} onDragLeave={(e) => !root.current?.contains(e.relatedTarget as Node) && setDropping(false)} onDrop={onDrop}
      >
        <ChatHeader id={id} first={first} last={last && !layout.right.length} side={side} rail={rail} canRail={railFits(width, alone, side)} />
        <div className="chat-main">
          <div className="chat-column">
            {!chat || chat.status === 'loading' ? <Loading label="Opening the chat" /> : chat.status === 'error' ? <Empty icon={TriangleAlert} title="This chat could not be opened" action={<Button onClick={() => void loadChat(id)}>Try again</Button>}>{chat.error}</Empty> : <ChatBody id={id} focused={focused} />}
          </div>
          {rail && meta && <Rail id={id} width={RAIL} />}
        </div>
        {dropping && <div className="drop-hint">Drop here to attach</div>}
      </section>
    </ChatContext>
  )
}

function ChatHeader({ id, first, last, side, rail, canRail }: { id: string; first: boolean; last: boolean; side: boolean; rail: boolean; canRail: boolean }): ReactNode {
  const meta = useMeta(id)
  const [renaming, setRenaming] = useState(false)
  return (
    <Bar first={first} last={last}>
      {renaming && meta ? <RenameField id={id} title={meta.title} className="chat-title" onDone={() => setRenaming(false)} /> : (
        <button type="button" className="chat-title" title={meta?.title} onClick={() => setRenaming(true)}>{meta?.title ?? 'Chat'}</button>
      )}
      <IconButton icon={Ellipsis} label="Chat menu" onClick={(e) => openMenu(e.currentTarget, sessionMenu(id, { onRename: () => setRenaming(true) }), { align: 'start' })} />
      <span className="grow drag" />
      <IconButton icon={ArrowUpFromLine} label="Export this chat" onClick={(e) => openMenu(e.currentTarget, (['markdown', 'text'] as const).map((format) => ({ label: format === 'markdown' ? 'Save as Markdown' : 'Save as text', onPick: () => void attempt(call('sessions.export', { id, format })) })), { align: 'end' })} />
      {canRail && <IconButton icon={ListTree} label="Session details" active={rail} onClick={() => setRail(!rail)} />}
      <IconButton icon={PanelRight} label="Side panel" active={side} onClick={() => toggleSide(id)} />
    </Bar>
  )
}

/** Transcript and message box, also used by the side chat. */
export function ChatBody({ id, focused, compact }: { id: string; focused: boolean; compact?: boolean }): ReactNode {
  const chat = useChat(id)!
  const meta = useMeta(id)
  const defaultView = useApp((s) => s.settings.viewMode)
  const root = useRef<HTMLDivElement>(null)
  const { state } = chat
  const running = state.status === 'running' || state.status === 'starting'
  const view = meta?.viewMode ?? defaultView
  const cwd = meta?.cwd
  const place = useMemo<Place>(() => ({ chatId: id, provider: state.provider, ...(cwd ? { cwd } : {}), get root() { return root.current } }), [id, state.provider, cwd])
  const set = (change: Partial<Choice> & { mode?: PermissionMode }): void => {
    const { provider: _, ...rest } = change
    void attempt(call('sessions.set', { id, ...rest }), 'The change was not made')
  }
  const changeProvider = (to: Provider): void => openDialog({ kind: 'handoff', id, to })
  const choice: Choice = { provider: state.provider, ...(state.model ? { model: state.model } : {}), ...(state.effort ? { effort: state.effort } : {}), ...(state.ultracode ? { ultracode: true } : {}) }

  // Esc stops the turn, unless something else is open that it closes first.
  useEffect(() => {
    if (!focused || !running) return
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || e.defaultPrevented || document.querySelector('.menu, .popover, .dialog-layer, .choices')) return
      if ((document.activeElement as HTMLElement | null)?.closest('.xterm, .cm-editor')) return
      e.preventDefault()
      void stopChat(id)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [id, focused, running])

  const empty = chat.timeline.items.length === 0 && !running
  return (
    <div className={cx('chat-body', compact && 'compact')} ref={root}>
      <Transcript chat={chat} view={view}>
        {empty && !compact && <div className="chat-empty muted">Nothing here yet</div>}
      </Transcript>
      <div className="chat-foot">
        {state.lockedBy && <LockedNote id={id} />}
        <Safe name="This question" as="line"><Requests chatId={id} active={focused} /></Safe>
        <Composer
          key={id} draftKey={id} place={place} placeholder={compact ? 'Ask a side question' : running ? 'Add a correction or queue a message' : 'Type / for commands'} running={running} mode={state.mode} autoFocus={focused}
          {...(state.suggestion ? { suggestion: state.suggestion } : {})}
          onMode={(mode) => set({ mode })} onSend={(text, attachments) => void sendMessage(id, text, attachments)} onStop={() => void stopChat(id)}
          onSendNow={(text, attachments) => void sendMessage(id, text, attachments, undefined, true)}
        />
        {!compact && (
          <div className="under">
            <FolderChip chatId={id} />
            <EnvironmentChip chatId={id} />
            <ModePicker mode={state.mode} provider={state.provider} {...(cwd ? { cwd } : {})} {...(state.model ? { model: state.model } : {})} onChange={(mode) => set({ mode })} />
            <span className="grow" />
            <ProviderPicker provider={state.provider} onChange={changeProvider} />
            <ModelPicker choice={choice} {...(cwd ? { cwd } : {})} onChange={set} />
            <ContextMeter chatId={id} />
          </div>
        )}
      </div>
    </div>
  )
}

function LockedNote({ id }: { id: string }): ReactNode {
  const by = useChat(id)?.state.lockedBy
  if (!by) return null
  return (
    <div className="locked" role="status">
      <TriangleAlert size={15} />
      <span>This chat is open in {by.app}. Two programs writing to it at once would damage it.</span>
      <span className="grow" />
      <Button size="small" onClick={() => void attempt(call('sessions.checkLock', { id }))}>Check again</Button>
      <Button size="small" onClick={() => void attempt(call('sessions.fork', { id })).then((made) => made && go({ page: 'chats', ids: [made.id], focus: 0, sizes: [1] }))}>Go on in a copy</Button>
    </div>
  )
}

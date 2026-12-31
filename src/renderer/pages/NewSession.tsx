// The screen a new chat starts from.
import { Check, ChevronDown, Folder, FolderPlus, GitBranch, Laptop, MessageCircleMore, SquarePen, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Attachment, Environment, PermissionMode, Provider } from '../../shared/types.ts'
import { attachDrop, canAttach, Composer } from '../chat/Composer.tsx'
import { ModePicker, ModelPicker, ProviderPicker, type Choice } from '../chat/pickers.tsx'
import { call } from '../lib/api.ts'
import type { Place } from '../lib/commands.ts'
import { attempt, createChat, go, notify, openChat, openDialog, useApp } from '../state/app.ts'
import { focusBox, setDraft } from '../state/chats.ts'
import { Bar } from '../shell/Bar.tsx'
import { Spinner } from '../ui/basics.tsx'
import { openMenu, type MenuItem } from '../ui/menu.tsx'
import { baseName, cx, keep, plural, recall, useLoad } from '../lib/util.ts'

type Stored = Partial<Record<Provider, { model?: string; effort?: string; ultracode?: boolean }>> & { provider?: Provider; folder?: string | null; environment?: string; worktree?: boolean }

const greeting = (name: string, waiting: number, hour: number, day: number): string => {
  const who = name ? `, ${name}` : ''
  if (waiting > 0) return waiting === 1 ? `One chat waits for you${who}` : `${plural(waiting, 'chat')} wait for you${who}`
  const part = hour < 5 ? 'Up late' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'
  return [`${part}${who}`, `What are we building${who}?`, `${part}${who}`, `What’s next${who}?`][day % 4]!
}

export function NewSession({ folder, environment, text }: { folder?: string; environment?: string; text?: string }): ReactNode {
  const settings = useApp((s) => s.settings)
  const info = useApp((s) => s.info)
  const environments = useApp((s) => s.environments)
  const rows = useApp((s) => s.rows)
  const [stored, setStored] = useState<Stored>(() => recall('new-session', {}))
  const [cwd, setCwd] = useState<string | undefined>(folder ?? (stored.folder || undefined))
  const [envId, setEnvId] = useState<string | undefined>(environment ?? stored.environment)
  const [extra, setExtra] = useState<string[]>([])
  const [base, setBase] = useState<string>()
  const [busy, setBusy] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const env = environments.find((e) => e.id === envId)
  const place = env?.folder || cwd
  const provider = stored.provider ?? 'claude'
  const own = stored[provider] ?? {}
  const model = own.model ?? (provider === 'claude' ? (env?.model ?? settings.defaultModel) : settings.codexModel)
  const effort = own.effort ?? (provider === 'claude' ? (env?.effort ?? settings.defaultEffort) : settings.codexEffort)
  const modes = recall<Record<string, PermissionMode>>('modes', {})
  const [modeOf, setModeOf] = useState<PermissionMode>()
  const remembered = modeOf ?? env?.mode ?? modes[(place ?? '').toLowerCase()] ?? 'default'
  const mode = remembered === 'bypassPermissions' && !settings.allowBypass ? 'default' : remembered
  const git = useLoad(() => (place ? call('git.info', { cwd: place }) : Promise.resolve(undefined)), place).value
  const worktree = git?.repo === true && (stored.worktree ?? env?.worktree ?? settings.worktreeByDefault)
  const recent = useLoad(() => call('files.recent'), 'recent')

  const change = (patch: Partial<Stored>): void => {
    const next = { ...stored, ...patch }
    setStored(next)
    keep('new-session', next)
  }
  const choice: Choice = { provider, ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(own.ultracode ? { ultracode: true } : {}) }
  const changeChoice = (c: Partial<Choice>): void => change({ [provider]: { ...own, ...(c.model !== undefined ? { model: c.model } : {}), ...(c.effort !== undefined ? { effort: c.effort } : {}), ...(c.ultracode !== undefined ? { ultracode: c.ultracode } : {}) } })
  const changeMode = (m: PermissionMode): void => {
    setModeOf(m)
    keep('modes', { ...modes, [(place ?? '').toLowerCase()]: m })
  }
  const useFolder = (path: string | undefined): void => {
    setCwd(path)
    setEnvId(undefined)
    setModeOf(undefined)
    setBase(undefined)
    change({ folder: path ?? null, environment: undefined as never })
    focusBox('new')
  }
  const useEnvironment = (e: Environment | undefined): void => {
    setEnvId(e?.id)
    setModeOf(undefined)
    if (e?.folder) setCwd(e.folder)
    change({ environment: e?.id as never, ...(e?.folder ? { folder: e.folder } : {}) })
  }
  const pickFolder = async (): Promise<void> => {
    const path = await attempt(call('files.pickFolder', { title: 'Choose a folder' }))
    if (path) useFolder(path)
  }

  useEffect(() => {
    if (text) setDraft('new', { text })
  }, [text])
  useEffect(() => {
    if (folder) useFolder(folder)
  }, [folder])

  // Alt+1 to 9 choose an environment, Alt+0 makes one.
  useEffect(() => {
    const key = (e: KeyboardEvent): void => {
      if (!e.altKey || e.ctrlKey || e.shiftKey || !/^Digit\d$/.test(e.code)) return
      const n = Number(e.code.slice(5))
      e.preventDefault()
      if (n === 0) return openDialog({ kind: 'environment', ...(place ? { folder: place } : {}) })
      if (n === 1) return useEnvironment(undefined)
      const picked = environments[n - 2]
      if (picked) useEnvironment(picked)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  })

  const send = async (message: string, attachments: Attachment[]): Promise<void> => {
    setBusy(true)
    const id = await createChat({
      provider, text: message, attachments, mode, ...(place ? { cwd: place } : {}), ...(model ? { model } : {}), ...(effort ? { effort } : {}), ...(own.ultracode ? { ultracode: true } : {}),
      ...(extra.length || env?.extraDirs.length ? { extraDirs: [...(env?.extraDirs ?? []), ...extra] } : {}), ...(env ? { environment: env.id } : {}), ...(worktree ? { worktree: base ? { base } : {} } : {})
    })
    setBusy(false)
    // Nothing I typed gets lost when the start fails.
    if (!id) setDraft('new', { text: message, attachments })
  }

  const folderMenu = (): MenuItem[] => [
    { label: 'Start from scratch', detail: 'A new empty folder', icon: SquarePen, checked: !place, onPick: () => useFolder(undefined) },
    { label: 'Choose folder', icon: FolderPlus, onPick: () => void pickFolder() },
    ...(place ? [{ label: 'Add another folder', detail: 'Claude can work in both', icon: FolderPlus, onPick: () => void call('files.pickFolder', { title: 'Add another folder' }).then((dir) => dir && setExtra((x) => [...new Set([...x, dir])])) }] : []),
    ...((recent.value ?? []).length ? (['line', { heading: 'Recent' }] as const) : []),
    ...(recent.value ?? []).slice(0, 14).map((f): MenuItem => ({ label: f.name, detail: f.path, icon: Folder, checked: place?.toLowerCase() === f.path.toLowerCase(), onPick: () => useFolder(f.path) }))
  ]
  const environmentMenu = (): MenuItem[] => [
    { label: 'Local', detail: 'This computer', icon: Laptop, hint: 'Alt+1', checked: !env, onPick: () => useEnvironment(undefined) },
    ...environments.map((e, n): MenuItem => ({ label: e.name, detail: e.folder || 'Any folder', icon: Laptop, ...(n < 8 ? { hint: `Alt+${n + 2}` } : {}), checked: e.id === envId, onPick: () => useEnvironment(e), extra: { icon: SquarePen, label: 'Edit', onPick: () => openDialog({ kind: 'environment', env: e }) } })),
    { label: 'New environment', icon: FolderPlus, hint: 'Alt+0', onPick: () => openDialog({ kind: 'environment', ...(place ? { folder: place } : {}) }) },
    'line',
    { label: 'SSH session', detail: 'Run the CLI on another host', onPick: () => openDialog({ kind: 'connection', mode: 'ssh', provider }) },
    { label: 'WSL session', detail: 'Run the CLI in Linux', onPick: () => openDialog({ kind: 'connection', mode: 'wsl', provider }) },
    { label: 'Claude Remote Control', detail: 'Connect from another device', onPick: () => openDialog({ kind: 'connection', mode: 'remote', provider: 'claude', ...(place ? { folder: place } : {}) }) },
    'line',
    { label: 'Work in a git worktree', detail: !place || git?.repo === false ? 'Needs a folder with a git repository' : 'A separate copy on its own branch', icon: GitBranch, checked: worktree, disabled: !place || git?.repo === false, onPick: () => change({ worktree: !worktree }) }
  ]
  const waiting = useMemo(() => rows.filter((r) => !r.archived && (r.status === 'waiting' || (r.unread && r.status === 'idle'))).slice(0, 5), [rows])
  const name = info?.user ?? ''
  const now = new Date()
  const claudeMissing = provider === 'claude' && info && !info.claudeFound
  const where = useMemo<Place>(() => ({ provider, ...(place ? { cwd: place } : {}), get root() { return root.current }, choose: ({ mode: m, ...c }) => (m ? changeMode(m) : changeChoice(c)) }), [provider, place, stored])

  return (
    <div
      className="new-session" ref={root} onDragOver={(e) => canAttach(e.dataTransfer) && e.preventDefault()}
      onDrop={(e) => canAttach(e.dataTransfer) && (e.preventDefault(), void attachDrop('new', e.dataTransfer))}
    >
      <Bar first last><span className="page-title muted">New session</span><span className="grow drag" /><button className="text-button" onClick={async () => {
        const cwd = place || await attempt(call('files.pickFolder', { title: 'Choose a trusted folder for the agent' }))
        if (cwd) openDialog({ kind: 'acp', cwd })
      }}>ACP preview</button></Bar>
      <div className="new-body">
        <div className="new-top"><h1 className="greeting">{greeting(name, waiting.filter((r) => r.status === 'waiting').length, now.getHours(), now.getDate())}</h1></div>
        <Composer
          draftKey="new" place={where} tall autoFocus placeholder="Describe a task or ask a question" mode={mode} onMode={changeMode} onSend={(t, a) => void send(t, a)}
          blocked={busy ? 'The chat is starting' : claudeMissing ? 'Claude Code was not found. Install it first.' : undefined}
        />
        <div className="under">
          <button type="button" className="pick" data-picker="folder" title={place} aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, folderMenu, { side: 'bottom', search: 'Find a folder', width: 330, label: 'Folder' })}>
            {place ? <Folder size={15} /> : <SquarePen size={15} />}<span>{place ? baseName(place) : 'Start from scratch'}</span>{extra.length > 0 && <span className="muted">+{extra.length}</span>}<ChevronDown size={14} />
          </button>
          <button type="button" className="pick" data-picker="environment" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, environmentMenu, { side: 'bottom', width: 310, label: 'Environment' })}>
            <Laptop size={15} /><span>{env?.name ?? 'Local'}</span><ChevronDown size={14} />
          </button>
          {worktree && git?.repo && (
            <button type="button" className="pick" data-tip="Branch the worktree starts from" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, [{ heading: 'Start the worktree from' }, ...git.branches.slice(0, 60).map((b): MenuItem => ({ label: b, checked: b === (base ?? git.defaultBranch ?? git.branch), onPick: () => setBase(b) }))], { side: 'bottom', search: 'Find a branch', width: 280 })}>
              <GitBranch size={15} /><span>{base ?? git.defaultBranch ?? git.branch ?? 'HEAD'}</span><ChevronDown size={14} />
            </button>
          )}
          <ModePicker mode={mode} provider={provider} {...(place ? { cwd: place } : {})} {...(model ? { model } : {})} onChange={changeMode} side="bottom" chevron />
          <span className="grow" />
          <ProviderPicker provider={provider} side="bottom" onChange={(p) => change({ provider: p })} />
          <ModelPicker choice={choice} {...(place ? { cwd: place } : {})} onChange={changeChoice} chevron side="bottom" />
        </div>
        {extra.length > 0 && <div className="extra-folders">{extra.map((dir) => <span key={dir} className="attachment" title={dir}><button type="button"><Folder size={14} /><span>{baseName(dir)}</span></button><button type="button" className="attachment-remove" aria-label={`Remove ${baseName(dir)}`} onClick={() => setExtra((x) => x.filter((d) => d !== dir))}><X size={11} /></button></span>)}</div>}
        {claudeMissing && <div className="notice-row error"><div>Claude Code was not found at {info.claudePath}. Use the native Windows installer from code.claude.com/docs/en/setup (Claude Code CLI), run <code>claude auth login</code> in a new terminal, then quit MultiCode from the tray and reopen it.</div></div>}
        {git?.repo && !worktree && git.dirty && <div className="muted under-note">This folder has changes that are not committed.</div>}
        <div className="waiting-list">
          {busy && <div className="muted"><Spinner size={13} /> Starting</div>}
          {waiting.map((r) => (
            <button key={r.id} type="button" className="waiting-row" onClick={() => openChat(r.id)}>
              {r.status === 'waiting' ? <MessageCircleMore size={16} /> : <Check size={16} />}<span className={cx(r.status === 'waiting' ? 'amber' : 'blue')}>{r.status === 'waiting' ? 'Waiting' : 'Finished'}</span><span className="muted cut">{r.title}</span>
            </button>
          ))}
        </div>
      </div>
    </div>
  )
}
export { go, notify }

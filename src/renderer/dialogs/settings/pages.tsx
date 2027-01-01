// The pages of the settings window.
import { Maintenance } from './Setup.tsx'
import { ExternalLink, FolderOpen, Monitor, Moon, Pencil, Plus, RefreshCw, Sun, X } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import { effortName, VIEW_MODES } from '../../../shared/defaults.ts'
import type { EditorInfo } from '../../../shared/ipc.ts'
import { useCapabilities } from '../../chat/pickers.tsx'
import { call, messageOf } from '../../lib/api.ts'
import { loadEditors, openIn } from '../../lib/open.ts'
import { attempt, choose, closeDialog, confirm, go, notify, openDialog, saveSettings, setAccounts, useApp } from '../../state/app.ts'
import { activeAccount } from '../../shell/AccountMenu.tsx'
import { Button, Chip, Empty, GrowingText, IconButton, Loading, Row, Segmented, Select, Spinner, TextInput, Toggle } from '../../ui/basics.tsx'
import { LimitRow, TogetherRow } from '../../ui/usage.tsx'
import { TokenTable } from '../../ui/tokens.tsx'
import { monthOf, planSize, together } from '../../../shared/month.ts'
import type { Account } from '../../../shared/types.ts'
import { cx, plural, useLoad, useNow, when } from '../../lib/util.ts'
import { age } from '../../../shared/pace.ts'

const Title = ({ children, help }: { children: ReactNode; help?: ReactNode }): ReactNode => <div className="page-head"><h3>{children}</h3>{help && <p className="muted">{help}</p>}</div>

/** A text setting that saves when I leave it. */
function TextSetting({ value, onSave, ...rest }: { value: string; onSave(value: string): void; placeholder?: string; 'aria-label': string; className?: string }): ReactNode {
  const [text, setText] = useState(value)
  useEffect(() => setText(value), [value])
  return <TextInput {...rest} value={text} onChange={(e) => setText(e.target.value)} onBlur={() => text !== value && onSave(text.trim())} onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()} />
}
function FolderSetting({ value, empty, title, onSave }: { value: string; empty: string; title: string; onSave(value: string): void }): ReactNode {
  return <div className="field-line"><button type="button" className="folder-field" title={value} onClick={() => void attempt(call('files.pickFolder', { title })).then((dir) => dir && onSave(dir))}><FolderOpen size={14} /><span className="cut">{value || empty}</span></button>{value && <IconButton icon={X} size={14} label="Back to the usual place" onClick={() => onSave('')} />}</div>
}

// ---------------------------------------------------------------- usage

const monthName = new Intl.DateTimeFormat('en-GB', { month: 'long' })
const dayMonth = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long' })

/** Both accounts as one, with an estimate for the month. */
function AllAccounts({ accounts }: { accounts: Account[] }): ReactNode {
  const now = useNow(20_000)
  const session = together(accounts, 'five_hour', now)
  const week = together(accounts, 'seven_day', now)
  const month = monthOf(accounts, now)
  const sizes = new Set(accounts.map((a) => planSize(a.plan))).size > 1
  const left = accounts.filter((a) => !a.limits.length).map((a) => a.label)
  const over = (month?.endPct ?? 0) > 100
  const days = month && Math.round((month.end - month.start) / 86_400_000)
  return (
    <>
      <div className="limits">
        {session && <TogetherRow title="Current sessions" use={session} now={now} />}
        {week && <TogetherRow title="This week, all models" use={week} now={now} />}
        {month && (
          <TogetherRow title={`${monthName.format(month.start)}, estimated`} use={month} now={now} amber={over} note={`Day ${new Date(now).getDate()} of ${days}`}>
            {month.endPct !== undefined && (over ? `At this rate you would need ${Math.round(month.endPct)}% of what your accounts allow by ${dayMonth.format(month.end - 1)}.` : `At this rate about ${Math.round(month.endPct)}% by ${dayMonth.format(month.end - 1)}.`)}
            {month.measured < 0.95 && <span className="muted"> Measured on {Math.round(month.measured * 100)}% of the days so far; the rest counts at the same rate. This gets better by itself.</span>}
          </TogetherRow>
        )}
      </div>
      {!session && !week && <p className="muted">There are no numbers yet.</p>}
      <p className="muted small-text">Claude has weekly limits, not monthly ones. The month counts as {days ? (days / 7).toFixed(1) : 'its'} weeks of every account{sizes ? ', and bigger plans count for more' : ''}. Unused percent of a week does not carry over.{left.length > 0 && ` Without numbers: ${left.join(', ')}.`}</p>
    </>
  )
}

/** Tokens of every chat on this computer. */
function AllTokens(): ReactNode {
  const stats = useLoad(() => call('stats.all'), 'all')
  const left = stats.value?.left ?? 0
  useEffect(() => {
    if (!left || stats.loading) return
    const timer = setTimeout(stats.reload, 1500)
    return () => clearTimeout(timer)
  }, [left, stats.loading])
  return (
    <section className="all-tokens" aria-label="Tokens and cost of all chats">
      <Title help={stats.value && !left ? `${plural(stats.value.chats, 'chat')} on this computer, over all accounts. For one chat, open its menu and choose Tokens and cost.` : undefined}>Tokens and cost, all chats</Title>
      {left > 0 && <p className="muted"><Spinner size={12} /> Counting for the first time, {left > 1e9 ? `${(left / 1e9).toFixed(1)} GB` : `${Math.ceil(left / 1e6)} MB`} left</p>}
      {stats.value ? <TokenTable stats={stats.value} /> : stats.error ? <div className="notice-row error">{stats.error}</div> : <Loading label="Counting tokens" />}
    </section>
  )
}

export function UsagePage(): ReactNode {
  const state = useApp((s) => s.accounts)
  const codex = useApp((s) => s.codex)
  const [picked, setPicked] = useState<number | 'all'>()
  const [busy, setBusy] = useState(false)
  const now = useNow(20_000)
  const all = picked === 'all'
  const account = all ? undefined : (state.accounts.find((a) => a.number === picked) ?? activeAccount(state.accounts))
  const refresh = async (): Promise<void> => {
    setBusy(true)
    const [accounts] = await Promise.all([attempt(call('accounts.refresh')), attempt(call('codex.get', { refresh: true }))])
    if (accounts) setAccounts(accounts)
    setBusy(false)
  }
  return (
    <>
      <div className="page-head"><h3>Your usage {account?.plan && <Chip>{account.plan}</Chip>}</h3><span className="grow" />{state.fetchedAt !== undefined && <span className="muted">Read {age(state.fetchedAt, now)}</span>}<IconButton icon={RefreshCw} size={14} label="Refresh" className={cx(busy && 'spinning')} disabled={busy} onClick={() => void refresh()} /></div>
      {state.accounts.length > 1 && <Segmented label="Account" value={all ? 'all' : String(account?.number ?? '')} options={[...state.accounts.map((a) => ({ id: String(a.number), label: a.label })), { id: 'all', label: 'All together' }]} onChange={(n) => setPicked(n === 'all' ? n : Number(n))} />}
      {state.status === 'loading' && <Loading label="Reading the limits" />}
      {state.status === 'missing' && <Empty title="No usage numbers">MultiCode reads them with cswap, which was not found. {state.message}</Empty>}
      {state.status === 'error' && <div className="notice-row error">{state.message}</div>}
      {all ? <AllAccounts accounts={state.accounts.filter((a) => !a.disabled)} /> : <div className="limits">{account?.limits.map((l) => <LimitRow key={l.key} limit={l} full title={l.key === 'five_hour' ? 'Current session' : l.key === 'seven_day' ? 'This week, all models' : l.label} />)}</div>}
      {account && account.limits.length === 0 && state.status === 'ok' && <p className="muted">{account.message ?? 'There are no numbers for this account yet.'}</p>}
      {account && !account.active && <p className="muted">This account is not in use now.</p>}
      <p className="muted small-text">The mark shows where you would be at an even pace. Left of it, you have room; right of it, you use more than an even share.</p>
      <Title>ChatGPT {codex.plan && <Chip>{codex.plan}</Chip>}</Title>
      {codex.status === 'error' && codex.limits.length > 0 && <>
        <p className="muted">Last known usage{codex.measuredAt ? ' (' + age(codex.measuredAt, Date.now()) + ')' : ''}</p>
        <div className="limits">{codex.limits.map(l => <LimitRow key={l.key} limit={l} full />)}</div>
      </>}
      {codex.status === 'ok' ? codex.limits.length ? <div className="limits">{codex.limits.map((l) => <LimitRow key={l.key} limit={l} full />)}</div> : <p className="muted">Codex reports no limits for this account.</p> : <p className="muted">{{ loading: 'Asking Codex', missing: 'Codex is not installed.', 'signed-out': 'Codex is not signed in. Run “codex login” in a terminal.', error: codex.message ?? 'Codex did not answer.' }[codex.status]}</p>}
      <AllTokens />
    </>
  )
}

// ---------------------------------------------------------------- appearance

export function AppearancePage(): ReactNode {
  const s = useApp((st) => st.settings)
  return (
    <>
      <Title>Appearance</Title>
      <Row label="Theme"><Segmented label="Theme" value={s.theme} options={[{ id: 'system', label: 'Like Windows', icon: Monitor }, { id: 'light', label: 'Light', icon: Sun }, { id: 'dark', label: 'Dark', icon: Moon }]} onChange={(theme) => void saveSettings({ theme })} /></Row>
      <Row label="Interface font"><Select label="Interface font" value={s.uiFont} options={[{ id: 'system', label: 'Default' }, { id: 'dyslexic', label: 'Easier to read', detail: 'Wider letters and spacing' }, { id: 'mono', label: 'Monospace' }]} onChange={(uiFont) => void saveSettings({ uiFont })} /></Row>
      <Row label="Font of answers"><Select label="Font of answers" value={s.replyFont} options={[{ id: 'sans', label: 'Like the interface' }, { id: 'serif', label: 'Serif' }, { id: 'mono', label: 'Monospace' }]} onChange={(replyFont) => void saveSettings({ replyFont })} /></Row>
      <Row label="Code font" help="Any font that is installed"><TextSetting aria-label="Code font" value={s.codeFont} onSave={(codeFont) => void saveSettings({ codeFont: codeFont || 'Cascadia Mono, Consolas, monospace' })} /></Row>
      <Row label="Colours of code"><Select label="Colours of code" value={s.codeTheme} options={[{ id: 'auto', label: 'Default' }, { id: 'github', label: 'Bright' }, { id: 'contrast', label: 'High contrast' }]} onChange={(codeTheme) => void saveSettings({ codeTheme })} /></Row>
      <Row label="Text size"><Select label="Text size" value={String(s.zoom)} options={[0.8, 0.9, 1, 1.1, 1.25, 1.5].map((z) => ({ id: String(z), label: `${Math.round(z * 100)}%` }))} onChange={(z) => void saveSettings({ zoom: Number(z) })} /></Row>
      <Row label="Width of the chat"><Segmented label="Width of the chat" value={s.transcriptWidth} options={[{ id: 'narrow', label: 'Narrow' }, { id: 'wide', label: 'Wide' }, { id: 'full', label: 'Full' }]} onChange={(transcriptWidth) => void saveSettings({ transcriptWidth })} /></Row>
      <Row label="Higher contrast"><Toggle label="Higher contrast" on={s.contrast === 'high'} onChange={(on) => void saveSettings({ contrast: on ? 'high' : 'normal' })} /></Row>
      <Row label="Animations"><Select label="Animations" value={s.motion} options={[{ id: 'system', label: 'Like Windows' }, { id: 'on', label: 'On' }, { id: 'off', label: 'Off' }]} onChange={(motion) => void saveSettings({ motion })} /></Row>
      <Title>Chat</Title>
      <Row label="View" help="How much of Claude’s work a new chat shows. Ctrl+O changes it for one chat."><Select label="View" value={s.viewMode} options={VIEW_MODES.map((v) => ({ id: v.id, label: v.name, detail: v.detail }))} onChange={(viewMode) => void saveSettings({ viewMode })} /></Row>
      <Row label="Scroll to my message when I send it"><Toggle label="Scroll to my message when I send it" on={s.scrollOnSend} onChange={(scrollOnSend) => void saveSettings({ scrollOnSend })} /></Row>
      <Row label="Pick with number keys" help="1 to 9 choose an answer on cards and in menus"><Toggle label="Pick with number keys" on={s.singleKeys} onChange={(singleKeys) => void saveSettings({ singleKeys })} /></Row>
    </>
  )
}

// ---------------------------------------------------------------- instructions

export function InstructionsPage(): ReactNode {
  const overview = useLoad(() => call('memory.overview', {}), 'user')
  const user = overview.value?.files.find((f) => f.scope === 'user')
  const [text, setText] = useState<string>()
  const [mtime, setMtime] = useState<number>()
  const [saved, setSaved] = useState('')
  useEffect(() => {
    if (!user) return
    if (!user.exists) return void (setText(''), setSaved(''))
    call('memory.read', { path: user.path }).then((r) => (setText(r.text), setSaved(r.text), setMtime(r.mtime)), (e) => notify({ tone: 'error', text: messageOf(e) }))
  }, [user?.path, user?.exists])
  const save = async (): Promise<void> => {
    if (!user || text === undefined) return
    const done = await attempt(call('memory.write', { path: user.path, text, ...(mtime !== undefined ? { mtime } : {}) }), 'The instructions were not saved')
    if (done) (setSaved(text), setMtime(done.mtime), notify({ tone: 'success', text: 'Instructions saved', detail: 'New chats use them; open ones after a restart.' }))
  }
  return (
    <>
      <Title help="Claude reads this in every chat and every folder. It is the file CLAUDE.md in your .claude folder, the same one the terminal uses.">Your instructions</Title>
      {text === undefined ? <Loading /> : <GrowingText className="boxed mono" aria-label="Your instructions" value={text} max={380} placeholder="How should Claude work with you?" onChange={(e) => setText(e.target.value)} />}
      <div className="field-line"><span className="muted cut mono">{user?.path}</span><span className="grow" /><Button size="small" disabled={text === saved} onClick={() => setText(saved)}>Discard</Button><Button size="small" tone="primary" disabled={text === undefined || text === saved} onClick={() => void save()}>Save</Button></div>
      <Title>Memory</Title>
      <Row label="Let Claude remember things between chats" help="Claude keeps notes per project in your .claude folder. You can read, change and delete them.">{overview.value ? <Toggle label="Let Claude remember things between chats" on={overview.value.autoEnabled} onChange={(enabled) => void attempt(call('memory.auto', { enabled })).then(() => overview.reload())} /> : <Spinner />}</Row>
      <Row label="Notes and instructions of a project"><Button onClick={() => (closeDialog(), go({ page: 'memory' }))}>Open memory</Button></Row>
    </>
  )
}

// ---------------------------------------------------------------- notifications and wellbeing

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function NotificationsPage(): ReactNode {
  const s = useApp((st) => st.settings)
  const n = s.notifications
  const set = (change: Partial<typeof n>): void => void saveSettings({ notifications: { ...n, ...change } })
  return (
    <>
      <Title help="They only come for chats you are not looking at.">Notifications</Title>
      <Row label="Claude needs me" help="An approval, a question or a plan waits"><Toggle label="Claude needs me" on={n.needsMe} onChange={(needsMe) => set({ needsMe })} /></Row>
      <Row label="A chat has finished"><Toggle label="A chat has finished" on={n.finished} onChange={(finished) => set({ finished })} /></Row>
      <Row label="Sound"><Toggle label="Sound" on={n.sound} onChange={(sound) => set({ sound })} /></Row>
      <p className="muted">Windows can hold them back too: Settings, System, Notifications.</p>
      <QuietHours />
    </>
  )
}

function QuietHours(): ReactNode {
  const q = useApp((s) => s.settings.quietHours)
  const set = (change: Partial<typeof q>): void => void saveSettings({ quietHours: { ...q, ...change } })
  return (
    <>
      <Row label="Quiet hours" help="No notifications during this time"><Toggle label="Quiet hours" on={q.on} onChange={(on) => set({ on })} /></Row>
      {q.on && (
        <Row label="From, to and on which days">
          <div className="quiet"><input type="time" className="text-input" aria-label="From" value={q.from} onChange={(e) => e.target.value && set({ from: e.target.value })} /><input type="time" className="text-input" aria-label="To" value={q.to} onChange={(e) => e.target.value && set({ to: e.target.value })} /><div className="days">{[1, 2, 3, 4, 5, 6, 0].map((d) => <button key={d} type="button" aria-pressed={q.days.includes(d)} className={cx(q.days.includes(d) && 'on')} onClick={() => set({ days: q.days.includes(d) ? q.days.filter((x) => x !== d) : [...q.days, d] })}>{DAYS[d]!.slice(0, 2)}</button>)}</div></div>
        </Row>
      )}
    </>
  )
}

export function WellbeingPage(): ReactNode {
  const b = useApp((s) => s.settings.breakReminder)
  return (
    <>
      <Title>Wellbeing</Title>
      <QuietHours />
      <Row label="Remind me to take a break" help="After you worked here for a while without a pause"><Toggle label="Remind me to take a break" on={b.on} onChange={(on) => void saveSettings({ breakReminder: { ...b, on } })} /></Row>
      {b.on && <Row label="After"><Select label="After" value={String(b.minutes)} options={[30, 45, 60, 90, 120].map((m) => ({ id: String(m), label: m < 60 ? `${m} minutes` : `${m / 60} ${m === 60 ? 'hour' : 'hours'}` }))} onChange={(m) => void saveSettings({ breakReminder: { ...b, minutes: Number(m) } })} /></Row>}
    </>
  )
}

// ---------------------------------------------------------------- code

export function CodePage(): ReactNode {
  const s = useApp((st) => st.settings)
  const caps = useCapabilities('claude')
  const [editors, setEditors] = useState<EditorInfo[]>([])
  const trees = useLoad(() => call('worktrees.list'), 'trees')
  useEffect(() => void loadEditors().then(setEditors), [])
  const models = (caps?.models ?? []).filter((m) => m.id !== 'default')
  const efforts = [...new Set(models.flatMap((m) => m.efforts.map((e) => e.id)))]
  const bypass = async (on: boolean): Promise<void> => {
    if (on && !(await confirm('Allow Bypass permissions mode?', 'Allow it', 'In that mode Claude runs commands and changes files without asking, also when a web page or a file talks it into something. Use it only where nothing important can break. It adds the mode to the list; it does not turn it on.'))) return
    void saveSettings({ allowBypass: on })
  }
  const removeTree = async (path: string): Promise<void> => {
    let answer = await attempt(call('worktrees.remove', { path, force: false }), 'The worktree was not removed')
    if (answer?.needsAnswer) {
      const w = answer.needsAnswer
      const pick = await choose('This worktree still holds work', [{ id: '', label: 'Cancel' }, { id: 'yes', label: 'Discard the work', tone: 'danger' }], `${w.branch}: ${[w.changes.length ? `${plural(w.changes.length, 'file')} not committed` : '', w.commits ? `${plural(w.commits, 'commit')} on no other branch` : ''].filter(Boolean).join(', ')}. Discarding cannot be undone.`)
      if (pick !== 'yes') return
      answer = await attempt(call('worktrees.remove', { path, force: true }), 'The worktree was not removed')
    }
    if (answer) trees.reload()
  }
  return (
    <>
      <Title>New chats</Title>
      <Row label="Model" help="What you pick for a chat is remembered for the next one"><Select label="Model" value={s.defaultModel ?? ''} options={[{ id: '', label: 'Default of Claude Code' }, ...models.map((m) => ({ id: m.id, label: m.name }))]} onChange={(id) => void saveSettings({ defaultModel: id })} /></Row>
      <Row label="Effort"><Select label="Effort" value={s.defaultEffort ?? ''} options={[{ id: '', label: 'Default of the model' }, ...efforts.map((e) => ({ id: e, label: effortName(e) }))]} onChange={(id) => void saveSettings({ defaultEffort: id })} /></Row>
      <Row label="Suggest what to write next" help="Grey text in an empty box. Tab takes it over; it is never sent by itself."><Toggle label="Suggest what to write next" on={s.suggestions} onChange={(suggestions) => void saveSettings({ suggestions })} /></Row>
      <Row label="Allow Bypass permissions mode" help="Off, the mode does not appear in the list"><Toggle label="Allow Bypass permissions mode" on={s.allowBypass} onChange={(on) => void bypass(on)} /></Row>
      <Row label="Folder for chats without a project"><FolderSetting value={s.scratchLocation} empty="In the data folder" title="Folder for scratch chats" onSave={(scratchLocation) => void saveSettings({ scratchLocation })} /></Row>
      <Title>Git worktrees</Title>
      <Row label="Start new chats in a worktree" help="A separate copy of the repository, so chats do not get in each other’s way"><Toggle label="Start new chats in a worktree" on={s.worktreeByDefault} onChange={(worktreeByDefault) => void saveSettings({ worktreeByDefault })} /></Row>
      <Row label="Branch prefix"><TextSetting aria-label="Branch prefix" placeholder="claude/" value={s.branchPrefix} onSave={(branchPrefix) => void saveSettings({ branchPrefix })} /></Row>
      <Row label="Where worktrees go"><FolderSetting value={s.worktreeLocation} empty=".claude/worktrees in the project" title="Folder for worktrees" onSave={(worktreeLocation) => void saveSettings({ worktreeLocation })} /></Row>
      <Row label="Archive a chat when its pull request is merged or closed"><Toggle label="Archive a chat when its pull request is merged or closed" on={s.autoArchive} onChange={(autoArchive) => void saveSettings({ autoArchive })} /></Row>
      {(trees.value?.length ?? 0) > 0 && (
        <div className="tree-list">
          {trees.value!.map((w) => <div key={w.path} className="field-line" title={w.path}><span className="cut"><b>{w.branch}</b> <span className="muted">{w.title}</span></span><span className="grow" />{w.changes.length > 0 && <Chip tone="amber">{plural(w.changes.length, 'change')}</Chip>}{w.commits > 0 && <Chip>{plural(w.commits, 'commit')}</Chip>}<IconButton icon={FolderOpen} size={14} label="Show in Explorer" onClick={() => void openIn(undefined, w.path, 'explorer')} /><IconButton icon={X} size={14} label="Remove worktree" onClick={() => void removeTree(w.path)} /></div>)}
        </div>
      )}
      <Title>Files</Title>
      <Row label="Preferred editor" help="Comes first in Open in"><Select label="Preferred editor" value={s.editor ?? ''} options={[{ id: '', label: 'None' }, ...editors.map((e) => ({ id: e.id, label: e.name }))]} onChange={(editor) => void saveSettings({ editor })} /></Row>
      <Row label="Save edits in the Files pane by themselves"><Toggle label="Save edits in the Files pane by themselves" on={s.autoSave} onChange={(autoSave) => void saveSettings({ autoSave })} /></Row>
      <Title>Rules</Title>
      <Row label="What Claude may do without asking"><Button onClick={() => (closeDialog(), go({ page: 'rules' }))}>Permission rules</Button></Row>
      <Row label="Commands that run by themselves"><Button onClick={() => openDialog({ kind: 'hooks' })}>Hooks</Button></Row>
    </>
  )
}

export function EnvironmentsPage(): ReactNode {
  const list = useApp((s) => s.environments)
  return (
    <>
      <div className="page-head"><h3>Environments</h3><span className="grow" /><Button size="small" icon={Plus} onClick={() => openDialog({ kind: 'environment' })}>New</Button></div>
      <p className="muted">A folder, its variables and the defaults for new chats, under one name.</p>
      {list.length === 0 ? <Empty title="None yet" /> : list.map((e) => (
        <div key={e.id} className="row"><div className="row-text"><div className="row-label">{e.name}</div><div className="row-help">{e.folder || 'Any folder'}{e.variables.length > 0 && ` · ${plural(e.variables.length, 'variable')}`}</div></div><div className="row-control"><IconButton icon={Pencil} size={14} label={`Edit ${e.name}`} onClick={() => openDialog({ kind: 'environment', env: e })} /></div></div>
      ))}
    </>
  )
}

export function BrowserPage(): ReactNode {
  const s = useApp((st) => st.settings)
  const sites = useLoad(() => call('browser.sites'), 'sites')
  return (
    <>
      <Title>Windows apps</Title>
      <Row label="Let Claude use desktop controls" help="New Claude sessions can ask to read a window’s visible controls, activate a button or replace a text field. Each action needs your approval. Turn this off to revoke access immediately."><Toggle label="Let Claude use desktop controls" on={s.desktopTools} onChange={(desktopTools) => void saveSettings({ desktopTools })} /></Row>
      <Title>Browser pane</Title>
      <Row label="Let Claude use the browser" help="Claude can look at pages, click and type in the Browser pane. It asks before it uses a new site."><Toggle label="Let Claude use the browser" on={s.browserTools} onChange={(browserTools) => void saveSettings({ browserTools })} /></Row>
      <Row label="Open links in"><Select label="Open links in" value={s.linksIn} options={[{ id: 'ask', label: 'Ask the first time' }, { id: 'pane', label: 'Browser pane' }, { id: 'external', label: 'Default browser' }]} onChange={(linksIn) => void saveSettings({ linksIn })} /></Row>
      <Row label="Keep cookies" help="Otherwise sign-ins in the pane end when MultiCode quits"><Toggle label="Keep cookies" on={s.keepCookies} onChange={(keepCookies) => void saveSettings({ keepCookies })} /></Row>
      <Row label="Data of the pane" help="It has its own profile, apart from your browser"><Button onClick={() => void confirm('Clear all data of the Browser pane?', 'Clear', 'Cookies, sign-ins and stored files of all sites in this pane are removed. Your own browser is not touched.').then((yes) => void (yes && attempt(call('browser.clear').then(() => notify({ tone: 'success', text: 'Browsing data cleared' })))))}>Clear</Button></Row>
      <Title help="Claude may use these without asking again.">Approved sites</Title>
      {sites.value?.length ? sites.value.map((x) => <div key={x.site} className="field-line"><span className="cut">{x.site}</span><span className="muted">{when(x.at)}</span><span className="grow" /><Button size="small" onClick={() => void attempt(call('browser.revoke', { site: x.site })).then((list) => list && sites.set(list))}>Remove</Button></div>) : <p className="muted">None yet</p>}
    </>
  )
}

export function ChatGptPage(): ReactNode {
  const s = useApp((st) => st.settings)
  const codex = useApp((st) => st.codex)
  const model = codex.models.find((m) => m.id === s.codexModel) ?? codex.models.find((m) => m.isDefault)
  return (
    <>
      <Title help="MultiCode runs the Codex CLI you have installed, with its own login. A chat only moves to ChatGPT when you do it, and you see first what is sent.">ChatGPT {codex.plan && <Chip>{codex.plan}</Chip>}</Title>
      {codex.status !== 'ok' && <div className="notice-row warning"><div>{{ loading: 'Asking Codex', missing: 'Codex was not found. Install it with npm install -g @openai/codex and sign in with codex login.', 'signed-out': 'Codex is not signed in. Run codex login in a terminal, then check again.', ok: '', error: codex.message ?? 'Codex did not answer.' }[codex.status]}</div><span className="grow" />{codex.status === 'signed-out' && <Button size="small" onClick={() => openDialog({ kind: 'terminal', title: 'Sign in to Codex', text: 'Press Enter to run the command. Codex opens the login page in your browser; MultiCode does not see it.', command: 'codex login', done: () => void call('codex.get', { refresh: true }).catch(() => {}) })}>Open terminal</Button>}<Button size="small" onClick={() => void attempt(call('codex.get', { refresh: true }))}>Check again</Button></div>}
      {codex.models.length > 0 && (
        <>
          <Row label="Model"><Select label="Model" value={s.codexModel ?? ''} options={[{ id: '', label: 'Default of Codex' }, ...codex.models.map((m) => ({ id: m.id, label: m.name, ...(m.description ? { detail: m.description } : {}) }))]} onChange={(codexModel) => void saveSettings({ codexModel })} /></Row>
          <Row label="Effort"><Select label="Effort" value={s.codexEffort ?? ''} options={[{ id: '', label: 'Default of the model' }, ...(model?.efforts ?? []).map((e) => ({ id: e.id, label: effortName(e.id) }))]} onChange={(codexEffort) => void saveSettings({ codexEffort })} /></Row>
        </>
      )}
      <div className="limits">{codex.limits.map((l) => <LimitRow key={l.key} limit={l} full />)}</div>
      {codex.version && <p className="muted">Codex {codex.version}</p>}
    </>
  )
}

export function AppPage(): ReactNode {
  const s = useApp((st) => st.settings)
  const info = useApp((st) => st.info)
  return (
    <>
      <Title>App</Title>
      <Row label="Keep running when I close the window" help="MultiCode stays in the notification area, and chats go on"><Toggle label="Keep running when I close the window" on={s.closeToTray} onChange={(closeToTray) => void saveSettings({ closeToTray })} /></Row>
      <Row label="Start with Windows"><Toggle label="Start with Windows" on={s.startWithWindows} onChange={(startWithWindows) => void saveSettings({ startWithWindows })} /></Row>
      <Row label="End the process of a quiet chat after" help="It starts again with your next message"><Select label="End the process of a quiet chat after" value={String(s.idleMinutes)} options={[5, 15, 30, 60, 0].map((m) => ({ id: String(m), label: m === 0 ? 'Never' : `${m} minutes` }))} onChange={(m) => void saveSettings({ idleMinutes: Number(m) })} /></Row>
      <Row label="Data folder" help={<span className="mono">{info?.dataFolder}</span>}><Button icon={ExternalLink} onClick={() => info && void openIn(undefined, info.dataFolder, 'explorer')}>Open</Button></Row>
      <Maintenance />
      <Row label="Versions"><Button onClick={() => openDialog({ kind: 'status' })}>Show</Button></Row>
    </>
  )
}

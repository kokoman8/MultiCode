// The small buttons under the message box: folder, environment, mode, provider, model, context.
import { Bot, ChevronDown, Copy, Folder, FolderOpen, FolderPlus, GitBranch, Laptop, SquareTerminal, TriangleAlert, X } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { effortName, MODES, modeName } from '../../shared/defaults.ts'
import { modelName } from '../../shared/models.ts'
import { paceOf } from '../../shared/pace.ts'
import type { ModelInfo, PermissionMode, Provider } from '../../shared/types.ts'
import { call } from '../lib/api.ts'
import { copy, loadEditors, openIn } from '../lib/open.ts'
import { attempt, capabilityKey, loadCapabilities, notify, openDialog, renewCapabilities, saveSettings, useApp } from '../state/app.ts'
import { useChat, useMeta } from '../state/chats.ts'
import { showPane } from '../state/layouts.ts'
import { Chip, Toggle } from '../ui/basics.tsx'
import { openMenu, Popover, type MenuItem } from '../ui/menu.tsx'
import { baseName, cx } from '../lib/util.ts'
import { ContextBreakdown } from './Context.tsx'

export const PROVIDERS: Record<Provider, string> = { claude: 'Claude', codex: 'ChatGPT' }

export const useCapabilities = (provider: Provider, cwd?: string): ReturnType<typeof useApp.getState>['capabilities'][string] | undefined => {
  const caps = useApp((s) => s.capabilities[capabilityKey(provider, cwd)])
  useEffect(() => loadCapabilities(provider, cwd), [provider, cwd])
  return caps
}

/** Finds a model by its ID, its full name, or the default when nothing was chosen. */
export function modelOf(models: ModelInfo[], id: string | undefined): ModelInfo | undefined {
  const real = models.filter((m) => m.id !== 'default')
  const wanted = id && id !== 'default' ? id : (models.find((m) => m.id === 'default')?.resolved ?? real.find((m) => m.isDefault)?.id)
  const plain = wanted?.replace(/\[1m\]$/, '')
  return real.find((m) => m.id === wanted) ?? real.find((m) => m.resolved === wanted) ?? real.find((m) => m.id === plain || m.resolved === plain)
}

export interface Choice {
  provider: Provider
  model?: string
  effort?: string
  ultracode?: boolean
}

const NOTES: Record<string, ReactNode> = { medium: <Chip>Recommended</Chip>, max: <Chip tone="amber" icon={TriangleAlert}>5× or more usage</Chip> }

export function modelMenu(choice: Choice, models: ModelInfo[], change: (c: Partial<Choice>) => void): MenuItem[] {
  const current = modelOf(models, choice.model)
  const entry = (m: ModelInfo): MenuItem => ({ label: m.name, ...(m.note ? { note: <Chip>{m.note}</Chip> } : {}), checked: m.id === current?.id, onPick: () => change({ model: m.id }) })
  const main = models.filter((m) => !m.more && m.id !== 'default')
  const more = models.filter((m) => m.more)
  const efforts = effortMenu(choice, current, change)
  return [
    ...main.map(entry),
    ...(efforts.length ? (['line', { label: 'Effort', hint: effortName(choice.effort ?? current?.defaultEffort), items: efforts }] satisfies MenuItem[]) : []),
    ...(more.length ? (['line', { label: 'More models', items: more.map(entry) }] satisfies MenuItem[]) : []),
    ...(main.length === 0 ? [{ custom: <span className="muted">The list of models is not here yet</span> }] : [])
  ]
}

export function effortMenu(choice: Choice, model: ModelInfo | undefined, change: (c: Partial<Choice>) => void): MenuItem[] {
  if (!model?.efforts.length) return []
  return [
    { custom: <span className="muted">Higher effort means more thorough responses, but takes longer and uses your limits faster.</span> },
    ...model.efforts.map((e): MenuItem => ({ label: effortName(e.id), ...(e.note ? { note: <Chip>{e.note}</Chip> } : choice.provider === 'claude' && NOTES[e.id] ? { note: NOTES[e.id] } : {}), checked: (choice.effort ?? model.defaultEffort) === e.id, onPick: () => change({ effort: e.id, ultracode: false }) })),
    ...(choice.provider === 'claude'
      ? ([
          'line',
          { custom: <div className="ultracode"><div><b>Ultracode</b><span className="muted">Big coding tasks. Claude plans and runs the workflow.</span></div><UltraToggle on={choice.ultracode === true} onChange={(on) => change({ ultracode: on })} /></div> }
        ] satisfies MenuItem[])
      : [])
  ]
}
function UltraToggle({ on, onChange }: { on: boolean; onChange(on: boolean): void }): ReactNode {
  const [now, setNow] = useState(on)
  return <Toggle on={now} label="Ultracode" onChange={(v) => (setNow(v), onChange(v))} />
}

export function ModelPicker({ choice, cwd, onChange, chevron, side = 'top' }: { choice: Choice; cwd?: string; onChange(c: Partial<Choice>): void; chevron?: boolean; side?: 'top' | 'bottom' }): ReactNode {
  const caps = useCapabilities(choice.provider, cwd)
  const codexModels = useApp((s) => s.codex.models)
  const models = choice.provider === 'codex' ? codexModels : (caps?.models ?? [])
  // An open menu shows a list that arrives after the click.
  const newest = (): ModelInfo[] => {
    const s = useApp.getState()
    return choice.provider === 'codex' ? s.codex.models : (s.capabilities[capabilityKey('claude', cwd)]?.models ?? [])
  }
  const current = modelOf(models, choice.model)
  const effort = choice.ultracode ? 'Ultracode' : choice.effort || current?.defaultEffort ? effortName(choice.effort ?? current?.defaultEffort) : current?.efforts.length ? '' : undefined
  return (
    <>
      <button type="button" className="pick" data-picker="model" data-tip="Model" data-keys="Ctrl+Shift+I" aria-haspopup="menu" onClick={(e) => (renewCapabilities(choice.provider, cwd), openMenu(e.currentTarget, () => modelMenu(choice, newest(), onChange), { watch: (changed) => useApp.subscribe((s, before) => (s.capabilities !== before.capabilities || s.codex !== before.codex) && changed()), side, align: 'end', numbers: true, label: 'Model', width: 274 }))}>
        <span>{current?.name ?? (choice.model ? modelName(choice.model) : 'Default model')}</span>
        {effort && <span className="muted">{effort}</span>}
        {chevron && <ChevronDown size={14} />}
      </button>
      <button type="button" className="hidden-picker" data-picker="effort" tabIndex={-1} aria-hidden onClick={(e) => openMenu((e.currentTarget.previousElementSibling ?? e.currentTarget) as Element, () => effortMenu(choice, current, onChange), { side, align: 'end', numbers: true, label: 'Effort', width: 320 })} />
    </>
  )
}

export function ModePicker({ mode, provider, cwd, model, onChange, side = 'top', chevron }: { mode: PermissionMode; provider: Provider; cwd?: string; model?: string; onChange(mode: PermissionMode): void; side?: 'top' | 'bottom'; chevron?: boolean }): ReactNode {
  return (
    <button type="button" className={cx('pick', mode === 'bypassPermissions' && 'red')} data-picker="mode" data-tip="Permission mode" data-keys="Ctrl+Shift+M" aria-haspopup="menu" onClick={(e) => openMenu(e.currentTarget, modeMenu({ mode, provider, onChange, ...(cwd ? { cwd } : {}), ...(model ? { model } : {}) }), { side, align: 'start', numbers: true, label: 'Permission mode', width: 340 })}>
      <span>{modeName(mode)}</span>
      {chevron && <ChevronDown size={14} />}
    </button>
  )
}

export function modeMenu({ mode, provider, cwd, model, onChange }: { mode: PermissionMode; provider: Provider; cwd?: string; model?: string; onChange(mode: PermissionMode): void }): MenuItem[] {
  const s = useApp.getState()
  const info = modelOf(s.capabilities[capabilityKey('claude', cwd)]?.models ?? [], model)
  const items = MODES.filter((m) => m.id !== 'bypassPermissions' || s.settings.allowBypass).map((m): MenuItem => ({
    label: m.name, detail: m.detail, checked: m.id === mode, onPick: () => onChange(m.id),
    ...(m.id === 'auto' && provider === 'claude' && info && info.auto === false ? { disabled: `${info.name} does not support Auto mode` } : {}),
    ...(m.id === 'bypassPermissions' ? { danger: true } : {})
  }))
  return s.settings.allowBypass ? items : [...items, 'line', { label: 'Bypass permissions is off', detail: 'It can be turned on in Settings, Code', onPick: () => openDialog({ kind: 'settings', page: 'code' }) }]
}

/** Claude or ChatGPT, with what is left of each. */
export function ProviderPicker({ provider, onChange, side = 'top' }: { provider: Provider; onChange(provider: Provider): void; side?: 'top' | 'bottom' }): ReactNode {
  const codex = useApp((s) => s.codex)
  const accounts = useApp((s) => s.accounts)
  const active = accounts.accounts.find((a) => a.active)
  const left = (limits: typeof codex.limits): string | undefined => {
    const now = Date.now()
    // A limit whose window is over counts as unused only after it was measured again.
    const used = limits.map((l) => paceOf(l, now)).flatMap((p) => (p.pct === undefined ? [] : [p.pct]))
    return used.length ? `${Math.max(0, Math.round(100 - Math.max(...used)))}% left` : undefined
  }
  const why = codex.status === 'missing' ? 'Codex is not installed' : codex.status === 'signed-out' ? 'Sign in with “codex login” first' : codex.status === 'error' ? (codex.message ?? 'Codex does not answer') : undefined
  const claudeLeft = active ? left(active.limits) : undefined
  const codexLeft = left(codex.limits)
  return (
    <button
      type="button" className="pick" data-picker="provider" data-tip="Provider" aria-haspopup="menu"
      onClick={(e) => openMenu(e.currentTarget, [
        { label: 'Claude', detail: active ? `${active.label}${active.plan ? ` · ${active.plan}` : ''}` : 'Your Claude Code login', ...(claudeLeft ? { hint: claudeLeft } : {}), checked: provider === 'claude', onPick: () => provider !== 'claude' && onChange('claude') },
        { label: 'ChatGPT', detail: `Through Codex${codex.plan ? ` · ${codex.plan}` : ''}`, ...(codexLeft ? { hint: codexLeft } : {}), checked: provider === 'codex', ...(why ? { disabled: why } : {}), onPick: () => provider !== 'codex' && onChange('codex') }
      ], { side, align: 'end', label: 'Provider', width: 290 })}
    >
      <span>{PROVIDERS[provider]}</span>
    </button>
  )
}

export function FolderChip({ chatId }: { chatId: string }): ReactNode {
  const meta = useMeta(chatId)
  const live = useChat(chatId)?.state.live
  useEffect(() => void loadEditors(), [])
  if (!meta) return null
  const folder = meta.worktree?.root ?? meta.cwd
  const open = (e: React.MouseEvent<HTMLElement>): void => {
    const anchor = e.currentTarget
    void loadEditors().then((editors) => {
      openMenu(anchor, [
        { heading: meta.cwd },
        { label: 'Show in Explorer', icon: FolderOpen, onPick: () => void openIn(chatId, meta.cwd, 'explorer') },
        ...(editors.length ? [{ label: 'Open in', icon: SquareTerminal, items: editors.map((x) => ({ label: x.name, onPick: () => void openIn(chatId, meta.cwd, x.id) })) }] : []),
        { label: 'Open terminal here', icon: SquareTerminal, onPick: () => showPane(chatId, 'terminal') },
        { label: 'Copy path', icon: Copy, onPick: () => copy(meta.cwd, 'Path copied') },
        'line',
        ...(meta.extraDirs ?? []).map((dir): MenuItem => ({ label: baseName(dir), detail: dir, icon: Folder, extra: { icon: X, label: 'Remove this folder', onPick: () => void attempt(call('sessions.removeDir', { id: chatId, dir })) } })),
        { label: 'Add a folder', icon: FolderPlus, onPick: () => void addFolder(chatId, live === true) }
      ], { side: 'top', align: 'start', width: 300 })
    })
  }
  return (
    <button type="button" className="pick" title={meta.cwd} aria-haspopup="menu" onClick={open}>
      <Folder size={15} />
      <span>{meta.scratch ? 'Scratch folder' : baseName(folder)}</span>
      {(meta.extraDirs?.length ?? 0) > 0 && <span className="muted">+{meta.extraDirs!.length}</span>}
    </button>
  )
}

export async function addFolder(chatId: string, live = false): Promise<void> {
  const dir = await call('files.pickFolder', { title: 'Add a folder to this chat' })
  if (!dir) return
  if (await attempt(call('sessions.addDir', { id: chatId, dir }).then(() => true))) notify({ tone: 'success', text: `${baseName(dir)} is part of this chat`, ...(live ? { detail: 'Claude sees it from the next message on.' } : {}) })
}

export function EnvironmentChip({ chatId }: { chatId: string }): ReactNode {
  const meta = useMeta(chatId)
  const environments = useApp((s) => s.environments)
  if (!meta) return null
  const env = environments.find((e) => e.id === meta.environment)
  const tree = meta.worktree
  return (
    <button type="button" className="pick" title={tree ? `Worktree ${tree.path}` : undefined} onClick={(e) => openMenu(e.currentTarget, [
      { custom: <div className="muted">{env ? `Environment “${env.name}”` : 'Runs on this computer'}{tree && <><br />Worktree on branch {tree.branch}</>}</div> },
      ...(tree ? [{ label: 'Copy branch name', icon: Copy, onPick: () => copy(tree.branch, 'Branch copied') }] : []),
      ...(env ? [{ label: 'Edit environment', icon: Laptop, onPick: () => openDialog({ kind: 'environment', env }) }] : [{ label: 'Save as environment', icon: Laptop, onPick: () => openDialog({ kind: 'environment', folder: meta.cwd }) }])
    ], { side: 'top', align: 'start', width: 280 })}>
      {tree ? <GitBranch size={15} /> : <Laptop size={15} />}
      <span>{tree ? tree.branch : (env?.name ?? 'Local')}</span>
    </button>
  )
}

/** The pill that fills up with the conversation. */
export function ContextMeter({ chatId }: { chatId: string }): ReactNode {
  const context = useChat(chatId)?.state.context
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  if (!context) return null
  const percent = Math.min(100, Math.max(0, context.percent))
  const tone = percent >= 90 ? 'red' : percent >= 70 ? 'amber' : 'blue'
  return (
    <>
      <button ref={button} type="button" className={cx('meter', tone)} data-picker="context" aria-label={`Context ${Math.round(percent)}% used`} data-tip={`Context: ${Math.round(percent)}% used`} onClick={() => setOpen(!open)}>
        <i style={{ width: `${Math.max(8, percent)}%` }} />
      </button>
      {open && button.current && (
        <Popover anchor={button.current} side="top" align="end" label="Context" className="context-popover" onClose={() => setOpen(false)}>
          <ContextBreakdown chatId={chatId} onDone={() => setOpen(false)} />
        </Popover>
      )}
    </>
  )
}

export const AgentIcon = Bot
export const setSuggestions = (on: boolean): void => void saveSettings({ suggestions: on })

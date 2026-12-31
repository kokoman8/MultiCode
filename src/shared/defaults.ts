import type { PermissionMode, Settings, ViewMode } from './types.ts'

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  uiFont: 'system',
  replyFont: 'sans',
  codeFont: 'Cascadia Mono, Consolas, monospace',
  codeTheme: 'auto',
  transcriptWidth: 'narrow',
  zoom: 1,
  motion: 'system',
  contrast: 'normal',
  scrollOnSend: true,
  singleKeys: true,
  viewMode: 'normal',
  suggestions: true,
  allowBypass: false,
  branchPrefix: '',
  worktreeLocation: '',
  worktreeByDefault: false,
  scratchLocation: '',
  linksIn: 'ask',
  desktopTools: false,
  browserTools: true,
  keepCookies: true,
  notifications: { finished: true, needsMe: true, sound: true },
  quietHours: { on: false, from: '22:00', to: '07:00', days: [0, 1, 2, 3, 4, 5, 6] },
  breakReminder: { on: false, minutes: 60 },
  closeToTray: true,
  startWithWindows: false,
  idleMinutes: 15,
  autoArchive: false,
  autoSave: true,
  autoSwitch: { on: false, threshold: 90 }
}

export const MODES: { id: PermissionMode; name: string; detail: string }[] = [
  { id: 'default', name: 'Manual', detail: 'Asks before it edits files or runs commands' },
  { id: 'acceptEdits', name: 'Accept edits', detail: 'Edits files on its own, asks before other commands' },
  { id: 'plan', name: 'Plan', detail: 'Explores and proposes a plan before it changes anything' },
  { id: 'auto', name: 'Auto', detail: 'Runs on its own; a safety check reviews risky actions' },
  { id: 'bypassPermissions', name: 'Bypass permissions', detail: 'Skips almost every check. Only for throw-away machines' }
]

export const modeName = (mode: PermissionMode): string => MODES.find((m) => m.id === mode)?.name ?? "Don't ask"

export const VIEW_MODES: { id: ViewMode; name: string; detail: string }[] = [
  { id: 'normal', name: 'Normal', detail: 'Tool calls folded into short summaries' },
  { id: 'focus', name: 'Focus', detail: 'Only my messages and the final answers' },
  { id: 'thinking', name: 'Thinking', detail: 'Also shows the reasoning' },
  { id: 'verbose', name: 'Verbose', detail: 'Every tool call and step' }
]

export const EFFORT_NAMES: Record<string, string> = {
  minimal: 'Minimal',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra',
  max: 'Max',
  ultra: 'Ultra',
  persistent: 'Persistent'
}

export const effortName = (id?: string): string => (id ? (EFFORT_NAMES[id] ?? id[0]!.toUpperCase() + id.slice(1)) : 'Default')

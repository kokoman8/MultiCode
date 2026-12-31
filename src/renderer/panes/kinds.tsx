// The kinds of panes: names, icons, shortcuts and what they draw.
import { ClipboardList, Bot, FileCode, FileDiff, Globe, ListChecks, MessageCircleQuestion, PanelRight, SquareTerminal, type LucideIcon } from 'lucide-react'
import { lazy, Suspense, type ReactNode } from 'react'
import type { Pane, PaneKind } from '../state/layout.ts'
import { openSide } from '../lib/commands.ts'
import { showPane } from '../state/layouts.ts'
import { Loading } from '../ui/basics.tsx'
import type { MenuItem } from '../ui/menu.tsx'
import { EmptyPane } from './Empty.tsx'
import { PlanPane } from './Plan.tsx'
import { SideChatPane } from './SideChat.tsx'
import { SubagentPane } from './Subagent.tsx'
import { TasksPane } from './Tasks.tsx'

const ChangesPane = lazy(() => import('./Changes.tsx').then((m) => ({ default: m.ChangesPane })))
const FilesPane = lazy(() => import('./Files.tsx').then((m) => ({ default: m.FilesPane })))
const TerminalPane = lazy(() => import('./Terminal.tsx').then((m) => ({ default: m.TerminalPane })))
const BrowserPane = lazy(() => import('./Browser.tsx').then((m) => ({ default: m.BrowserPane })))

export const KINDS: Record<PaneKind, { name: string; icon: LucideIcon; keys?: string }> = {
  changes: { name: 'Changes', icon: FileDiff, keys: 'Ctrl+Shift+D' },
  browser: { name: 'Browser', icon: Globe, keys: 'Ctrl+Shift+B' },
  files: { name: 'Files', icon: FileCode, keys: 'Ctrl+Shift+F' },
  terminal: { name: 'Terminal', icon: SquareTerminal, keys: 'Ctrl+`' },
  side: { name: 'Side chat', icon: MessageCircleQuestion, keys: 'Ctrl+;' },
  tasks: { name: 'Background tasks', icon: ListChecks },
  plan: { name: 'Plan', icon: ClipboardList },
  subagent: { name: 'Subagent', icon: Bot },
  empty: { name: 'Panes', icon: PanelRight }
}
/** Panes one can open from a list, in the order of the original. */
export const OPENABLE: PaneKind[] = ['changes', 'browser', 'files', 'terminal', 'side', 'tasks', 'plan']

export const paneName = (pane: Pane): string => pane.title ?? KINDS[pane.kind].name
export const openKind = (chatId: string, kind: PaneKind): void => (kind === 'side' ? void openSide(chatId) : showPane(chatId, kind))
export const paneMenu = (chatId: string): MenuItem[] => OPENABLE.map((kind) => ({ label: KINDS[kind].name, icon: KINDS[kind].icon, ...(KINDS[kind].keys ? { hint: KINDS[kind].keys } : {}), onPick: () => openKind(chatId, kind) }))

export function PaneContent({ chatId, pane, active }: { chatId: string; pane: Pane; active: boolean }): ReactNode {
  const inside = (): ReactNode => {
    switch (pane.kind) {
      case 'changes': return <ChangesPane chatId={chatId} active={active} />
      case 'files': return <FilesPane chatId={chatId} active={active} />
      case 'terminal': return <TerminalPane chatId={chatId} active={active} />
      case 'browser': return <BrowserPane chatId={chatId} active={active} />
      case 'plan': return <PlanPane chatId={chatId} />
      case 'tasks': return <TasksPane chatId={chatId} />
      case 'subagent': return <SubagentPane chatId={chatId} toolId={pane.arg ?? ''} />
      case 'side': return <SideChatPane chatId={chatId} />
      case 'empty': return <EmptyPane chatId={chatId} />
    }
  }
  return <Suspense fallback={<Loading />}>{inside()}</Suspense>
}

// Draws the open dialogs.
import { lazy, Suspense, type ReactNode } from 'react'
import { useApp, type Dialog } from '../state/app.ts'
import { VoiceDialog } from '../chat/Voice.tsx'
import { Palette } from '../shell/Palette.tsx'
import { ChooseDialog, DeleteDialog, ImageDialog, NameDialog, RenameDialog, TaskDialog, TextDialog, WorktreeDialog } from './small.tsx'
import { StatsDialog } from './Stats.tsx'
import { HooksDialog, ShortcutsDialog, StatusDialog } from './info.tsx'
import { EnvironmentDialog } from './Environment.tsx'
import { HandoffDialog } from './Handoff.tsx'
import { RewindDialog } from './Rewind.tsx'

const ConnectionDialog = lazy(() => import('./ConnectionDialog.tsx'))
const AcpDialog = lazy(() => import('./AcpDialog.tsx'))
const TerminalDialog = lazy(() => import('./TerminalDialog.tsx').then((m) => ({ default: m.TerminalDialog })))
const SettingsDialog = lazy(() => import('./settings/Settings.tsx').then((m) => ({ default: m.SettingsDialog })))

const draw = (d: Dialog): ReactNode => {
  switch (d.kind) {
    case 'settings': return <SettingsDialog dialog={d} />
    case 'palette': return <Palette dialog={d} />
    case 'shortcuts': return <ShortcutsDialog dialog={d} />
    case 'stats': return <StatsDialog dialog={d} />
    case 'status': return <StatusDialog dialog={d} />
    case 'hooks': return <HooksDialog dialog={d} />
    case 'environment': return <EnvironmentDialog dialog={d} />
    case 'handoff': return <HandoffDialog dialog={d} />
    case 'delete': return <DeleteDialog dialog={d} />
    case 'rename': return <RenameDialog dialog={d} />
    case 'name': return <NameDialog dialog={d} />
    case 'rewind': return <RewindDialog dialog={d} />
    case 'worktree': return <WorktreeDialog dialog={d} />
    case 'image': return <ImageDialog dialog={d} />
    case 'task': return <TaskDialog dialog={d} />
    case 'text': return <TextDialog dialog={d} />
    case 'voice': return <VoiceDialog dialog={d} />
    case 'connection': return <ConnectionDialog dialog={d} />
    case 'acp': return <AcpDialog cwd={d.cwd} />
    case 'terminal': return <TerminalDialog dialog={d} />
    case 'choose': return <ChooseDialog dialog={d} />
  }
}

export function DialogHost(): ReactNode {
  const dialogs = useApp((s) => s.dialogs)
  return <>{dialogs.map((d, n) => <Suspense key={`${d.kind}${d.kind === 'choose' ? n : ''}`} fallback={null}>{draw(d)}</Suspense>)}</>
}

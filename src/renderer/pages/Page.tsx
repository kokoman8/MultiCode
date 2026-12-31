// Frame of the pages beside the sidebar, and the choice of a project on them.
import { ChevronDown, Folder, FolderPlus, Globe } from 'lucide-react'
import type { ReactNode } from 'react'
import { call } from '../lib/api.ts'
import { Bar } from '../shell/Bar.tsx'
import { attempt } from '../state/app.ts'
import { openMenu } from '../ui/menu.tsx'
import { baseName, cx, useLoad } from '../lib/util.ts'

export function PageFrame({ title, help, tools, children, wide }: { title: string; help?: ReactNode; tools?: ReactNode; children: ReactNode; wide?: boolean }): ReactNode {
  return (
    <div className="page">
      <Bar first last><span className="page-title">{title}</span><span className="grow drag" /></Bar>
      <div className="page-scroll">
        <div className={cx('page-body', wide && 'wide')}>
          <div className="page-head big"><div><h1>{title}</h1>{help && <p className="muted">{help}</p>}</div><span className="grow" />{tools}</div>
          {children}
        </div>
      </div>
    </div>
  )
}

export function ProjectSelect({ folder, onChange, none = 'All projects' }: { folder: string | undefined; onChange(folder: string | undefined): void; none?: string }): ReactNode {
  const recent = useLoad(() => call('files.recent'), 'recent').value ?? []
  return (
    <button
      type="button" className="select" aria-haspopup="menu" title={folder}
      onClick={(e) => openMenu(e.currentTarget, [
        { label: none, icon: Globe, checked: !folder, onPick: () => onChange(undefined) },
        { label: 'Choose folder', icon: FolderPlus, onPick: () => void attempt(call('files.pickFolder', { title: 'Choose a project' })).then((dir) => dir && onChange(dir)) },
        ...(recent.length ? (['line'] as const) : []),
        ...recent.map((f) => ({ label: f.name, detail: f.path, icon: Folder, checked: f.path.toLowerCase() === folder?.toLowerCase(), onPick: () => onChange(f.path) }))
      ], { align: 'end', search: 'Find a project', width: 330 })}
    >
      {folder ? <Folder size={14} /> : <Globe size={14} />}<span>{folder ? baseName(folder) : none}</span><ChevronDown size={14} />
    </button>
  )
}

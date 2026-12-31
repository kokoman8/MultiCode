// What Claude reads at the start of a chat, and what it noted down by itself.
import { BookText, Brain, FolderOpen, Pencil, Plus, Trash2, WandSparkles } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { MemoryFile } from '../../shared/types.ts'
import { Markdown } from '../chat/Markdown.tsx'
import { call, messageOf } from '../lib/api.ts'
import { openIn } from '../lib/open.ts'
import { attempt, confirm, createChat, notify, openDialog } from '../state/app.ts'
import { Button, Chip, Empty, GrowingText, IconButton, Loading, Toggle } from '../ui/basics.tsx'
import { baseName, bytes, cx, plural, useLoad, when } from '../lib/util.ts'
import { PageFrame, ProjectSelect } from './Page.tsx'

const SCOPES: Record<MemoryFile['scope'], string> = { managed: 'This PC', user: 'All projects', project: 'Shared in the project', local: 'Only you', rules: 'Rule', agents: 'For all agents', auto: 'Note', import: 'Pulled in with @' }
const KINDS: Record<string, string> = { user: 'About you', feedback: 'How to work', project: 'Project', reference: 'Reference' }

export function Memory({ folder: start, section }: { folder?: string; section?: 'instructions' | 'memory' }): ReactNode {
  const [folder, setFolder] = useState(start)
  useEffect(() => setFolder(start), [start])
  const overview = useLoad(() => call('memory.overview', folder ? { cwd: folder } : {}), folder)
  const projects = useLoad(() => call('memory.projects'), 'projects').value ?? []
  const [open, setOpen] = useState<string>()
  const files = overview.value?.files ?? []
  const instructions = files.filter((f) => f.scope !== 'auto')
  const notes = files.filter((f) => f.scope === 'auto')
  const current = files.find((f) => f.path === open)
  useEffect(() => {
    setOpen(undefined)
  }, [folder])
  useEffect(() => {
    if (section && overview.value) document.getElementById(`memory-${section}`)?.scrollIntoView({ block: 'start' })
  }, [section, overview.value === undefined])
  const others = projects.filter((p) => !folder || p.folder.toLowerCase() !== folder.toLowerCase())
  const newNote = (): void => openDialog({ kind: 'name', title: 'New note', label: 'What should Claude remember?', done: async (text) => {
    if (!text || !overview.value?.autoFolder) return
    const slug = text.toLowerCase().normalize('NFKD').replace(/[^\w\s-]/g, '').trim().split(/\s+/).slice(0, 6).join('-') || `note-${Date.now()}`
    const path = `${overview.value.autoFolder}\\${slug}.md`
    const index = `${overview.value.autoFolder}\\MEMORY.md`
    const done = await attempt(async () => {
      if (files.some((f) => f.path.toLowerCase() === path.toLowerCase())) throw new Error('A note with this name exists already.')
      await call('memory.write', { path, text: `---\nname: ${slug}\ndescription: ${text.replace(/\s+/g, ' ').slice(0, 150)}\nmetadata:\n  type: user\n---\n\n${text}\n` })
      const old = await call('memory.read', { path: index })
      await call('memory.write', { path: index, text: `${old.text.trimEnd()}${old.text.trim() ? '\n' : ''}- [${text.split(/\s+/).slice(0, 6).join(' ')}](${slug}.md) — ${text.replace(/\s+/g, ' ').slice(0, 120)}\n`, ...(old.mtime ? { mtime: old.mtime } : {}) })
      return true
    }, 'The note was not saved')
    if (done) (overview.reload(), setOpen(path))
  } })
  return (
    <PageFrame
      title="Memory" wide help="Claude reads these files at the start of every chat. Notes are what it saved by itself while you worked together."
      tools={<ProjectSelect folder={folder} onChange={setFolder} />}
    >
      {!overview.value ? overview.error ? <Empty title="The memory could not be read">{overview.error}</Empty> : <Loading /> : (
        <div className="memory">
          <div className="memory-list">
            <h3 id="memory-instructions"><BookText size={15} /> Instructions</h3>
            {instructions.map((f) => <FileLine key={f.path} file={f} on={f.path === open} onOpen={() => setOpen(f.path)} />)}
            {folder && !instructions.some((f) => f.exists && f.scope === 'project' && f.path.toLowerCase().startsWith(`${folder.toLowerCase()}\\`)) && <Button size="small" icon={WandSparkles} onClick={() => void createChat({ provider: 'claude', cwd: folder, text: '/init' })}>Let Claude write the project instructions</Button>}
            <div className="page-head" id="memory-memory"><h3><Brain size={15} /> Notes{overview.value.autoEnabled ? '' : ' (off)'}</h3><span className="grow" />{overview.value.autoFolder && <IconButton icon={Plus} size={14} label="New note" onClick={newNote} />}<Toggle label="Let Claude remember things between chats" on={overview.value.autoEnabled} onChange={(enabled) => void attempt(call('memory.auto', { enabled })).then(() => overview.reload())} /></div>
            {!overview.value.autoEnabled && overview.value.autoSource && <p className="muted">Turned off in {overview.value.autoSource}</p>}
            {!folder ? <p className="muted">Notes belong to a project. Choose one at the top right{projects.length > 0 && ', or here'}.</p> : notes.length === 0 ? <p className="muted">None yet. Say “remember that …” in a chat, or add one with +.</p> : notes.map((f) => <FileLine key={f.path} file={f} on={f.path === open} onOpen={() => setOpen(f.path)} />)}
            {others.length > 0 && <><h3>Projects with notes</h3>{others.map((p) => <button key={p.slug} type="button" className="memory-file" disabled={!p.folder} title={p.folder || 'The folder of this project is not known here'} onClick={() => setFolder(p.folder)}><span className="cut">{p.name}</span><span className="muted">{plural(p.count, 'note')}</span></button>)}</>}
          </div>
          <div className="memory-open">{current ? <OpenMemory key={current.path} file={current} onChanged={(gone) => (overview.reload(), gone && setOpen(undefined))} /> : <Empty icon={BookText} title="Pick a file">You can read and change every one of them. Claude uses the new text in chats that start afterwards.</Empty>}</div>
        </div>
      )}
    </PageFrame>
  )
}

function FileLine({ file: f, on, onOpen }: { file: MemoryFile; on: boolean; onOpen(): void }): ReactNode {
  return (
    <button type="button" className={cx('memory-file', on && 'on', !f.exists && 'missing')} title={f.path} onClick={onOpen}>
      <span className="memory-name"><span className="cut">{f.title}</span>{f.kind && KINDS[f.kind] ? <Chip>{KINDS[f.kind]}</Chip> : !f.index && f.scope !== 'auto' && <span className="muted">{SCOPES[f.scope]}</span>}</span>
      <span className="muted cut">{f.exists ? (f.description ?? `${baseName(f.path)} · ${bytes(f.size ?? 0)}`) : 'Not written yet'}</span>
    </button>
  )
}

function OpenMemory({ file: f, onChanged }: { file: MemoryFile; onChanged(gone?: boolean): void }): ReactNode {
  const [text, setText] = useState<string>()
  const [saved, setSaved] = useState('')
  const [mtime, setMtime] = useState(0)
  const [edit, setEdit] = useState(!f.exists)
  const [error, setError] = useState<string>()
  useEffect(() => {
    call('memory.read', { path: f.path }).then((r) => (setText(r.text), setSaved(r.text), setMtime(r.mtime)), (e) => setError(messageOf(e)))
  }, [f.path])
  const body = useMemo(() => (text ?? '').replace(/^\uFEFF?---\r?\n[\s\S]*?\r?\n---\r?\n?/, ''), [text])
  const save = async (): Promise<void> => {
    const done = await attempt(call('memory.write', { path: f.path, text: text ?? '', ...(mtime ? { mtime } : {}) }), 'The file was not saved')
    if (!done) return
    setSaved(text ?? '')
    setMtime(done.mtime)
    setEdit(false)
    onChanged()
    notify({ tone: 'success', text: 'Saved', detail: 'Chats that start from now on use it.' })
  }
  const remove = async (): Promise<void> => {
    if (!(await confirm(`Delete “${f.title}”?`, 'Delete', 'The file goes to the Recycle Bin, and its line leaves the index.'))) return
    if (await attempt(call('memory.delete', { path: f.path }).then(() => true), 'The file was not deleted')) onChanged(true)
  }
  if (error) return <Empty title="This file could not be read">{error}</Empty>
  if (text === undefined) return <Loading />
  const managed = f.scope === 'managed'
  return (
    <>
      <div className="page-head">
        <div className="cut"><h3 className="cut">{f.title}</h3><span className="muted mono cut" title={f.path}>{f.path}</span></div><span className="grow" />
        {f.modified && <span className="muted">{when(f.modified)}</span>}
        <IconButton icon={FolderOpen} size={15} label="Show in Explorer" disabled={!f.exists} onClick={() => void openIn(undefined, f.path, 'explorer')} />
        {f.exists && !managed && <IconButton icon={Trash2} size={15} label="Delete" onClick={() => void remove()} />}
        {!edit && !managed && <Button size="small" icon={Pencil} onClick={() => setEdit(true)}>Edit</Button>}
      </div>
      {edit ? (
        <>
          <GrowingText autoFocus className="boxed mono" aria-label={`Text of ${f.title}`} value={text} max={560} placeholder="Write what Claude should know or do here" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key.toLowerCase() === 's' && e.ctrlKey && (e.preventDefault(), void save())} />
          <div className="field-line"><span className="grow" /><Button onClick={() => (setText(saved), setEdit(false))}>Cancel</Button><Button tone="primary" disabled={text === saved} onClick={() => void save()}>Save</Button></div>
        </>
      ) : body.trim() ? <div className="boxed"><Markdown text={body} /></div> : <Empty title="This file is empty" />}
    </>
  )
}

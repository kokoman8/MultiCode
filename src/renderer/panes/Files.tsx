// Files of the chat's folders: a tree, a viewer and an editor.
import { ChevronRight, Ellipsis, Eye, File as FileIcon, FileCode, Folder, FolderOpen, PanelLeft, RefreshCw, Search, TriangleAlert } from 'lucide-react'
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import type { FileText } from '../../shared/ipc.ts'
import type { FileEntry } from '../../shared/types.ts'
import { Markdown } from '../chat/Markdown.tsx'
import { call, messageOf } from '../lib/api.ts'
import { fileMenu, isPage, openFile, showFile, useShownFile } from '../lib/open.ts'
import { attempt, openDialog, saveSettings, useApp } from '../state/app.ts'
import { useChat, useMeta } from '../state/chats.ts'
import { Button, Empty, IconButton, Loading } from '../ui/basics.tsx'
import { menuAt, openMenu } from '../ui/menu.tsx'
import { baseName, bytes, cx, drag, keep, recall, relative, useDebounced, useSize } from '../lib/util.ts'

const Editor = lazy(() => import('./Editor.tsx'))

export function FilesPane({ chatId, active }: { chatId: string; active: boolean }): ReactNode {
  const shown = useShownFile((s) => s[chatId])
  const root = useRef<HTMLDivElement>(null)
  const { width } = useSize(root)
  const [tree, setTree] = useState(() => recall('files-tree', true))
  const [size, setSize] = useState(() => recall('files-tree-width', 220))
  const narrow = width > 0 && width < 520
  // A small pane shows either the list or the file.
  const list = narrow ? !shown || tree : tree || !shown
  const pick = (path: string): void => {
    showFile(chatId, path)
    if (narrow) setTree(false)
  }
  const toggle = (): void => {
    setTree(!list)
    if (!narrow) keep('files-tree', !list)
  }
  return (
    <div className={cx('files', narrow && 'narrow')} ref={root}>
      {list && <FileTree chatId={chatId} selected={shown?.path} onPick={pick} width={narrow ? undefined : size} active={active} />}
      {list && !narrow && <div className="edge" onPointerDown={(e) => { const start = size; drag(e, (dx) => setSize(Math.min(420, Math.max(140, start + dx))), () => setSize((s) => (keep('files-tree-width', s), s))) }} />}
      {(!list || !narrow) && (shown ? <OpenFile key={shown.path} chatId={chatId} path={shown.path} line={shown.line} turn={shown.turn} active={active} onTree={toggle} tree={list} /> : <Empty icon={FileCode} title="No file open">Pick one on the left, or click a file name in the chat.</Empty>)}
    </div>
  )
}

function FileTree({ chatId, selected, onPick, width, active }: { chatId: string; selected: string | undefined; onPick(path: string): void; width: number | undefined; active: boolean }): ReactNode {
  const cwd = useMeta(chatId)?.cwd ?? ''
  const status = useChat(chatId)?.state.status
  const [folders, setFolders] = useState<Record<string, FileEntry[]>>({})
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<{ path: string; dir: boolean }[]>([])
  const [error, setError] = useState<string>()
  const late = useDebounced(query.trim(), 100)
  const load = useCallback(async (dir: string) => {
    try {
      const list = await call('files.list', { sessionId: chatId, ...(dir ? { dir } : {}) })
      setFolders((f) => ({ ...f, [dir]: list }))
      setError(undefined)
    } catch (e) {
      if (!dir) setError(messageOf(e))
    }
  }, [chatId])
  // Claude may have added files, so open folders are read again after a turn.
  useEffect(() => {
    if (!active) return
    void load('')
    for (const [dir, on] of Object.entries(open)) if (on) void load(dir)
  }, [load, status === 'running', active])
  useEffect(() => {
    if (!late) return setHits([])
    let alive = true
    call('files.search', { cwd, query: late, limit: 100 }).then((list) => alive && setHits(list), () => {})
    return () => {
      alive = false
    }
  }, [late, cwd])
  const toggle = (dir: string): void => {
    if (!open[dir]) void load(dir)
    setOpen((o) => ({ ...o, [dir]: !o[dir] }))
  }
  const branch = (dir: string, depth: number): ReactNode =>
    (folders[dir] ?? []).map((e) => (
      <div key={e.path}>
        <button type="button" role="treeitem" aria-level={depth + 1} aria-expanded={e.dir ? open[e.path] === true : undefined} aria-selected={e.path === selected} className={cx('tree-row', e.path === selected && 'on')} style={{ paddingLeft: 8 + depth * 14 }} title={e.path} onClick={() => (e.dir ? toggle(e.path) : onPick(e.path))} onContextMenu={(ev) => menuAt(ev, fileMenu(chatId, e.path))}>
          {e.dir ? <ChevronRight size={13} className={cx('turn', open[e.path] && 'open')} /> : <i className="tree-gap" />}
          {e.dir ? open[e.path] ? <FolderOpen size={15} /> : <Folder size={15} /> : <FileIcon size={15} />}
          <span className="cut">{e.name}</span>
        </button>
        {e.dir && open[e.path] && branch(e.path, depth + 1)}
      </div>
    ))
  return (
    <div className="file-tree" style={width ? { width } : { flex: 1 }}>
      <div className="tree-search"><label><Search size={13} /><input value={query} placeholder="Find a file" aria-label="Find a file" spellCheck={false} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { const first = hits.find((h) => !h.dir); if (e.key === 'Enter' && first) onPick(first.path) }} /></label></div>
      <div className="pane-scroll" role="tree" aria-label="Files">
        {error ? <div className="muted list-note">{error}</div> : late ? hits.map((h) => (
          <button key={h.path} type="button" className="tree-row" title={h.path} onClick={() => (h.dir ? (setQuery(''), toggle(`${cwd}\\${h.path}`.replaceAll('/', '\\'))) : onPick(h.path))} onContextMenu={(e) => menuAt(e, fileMenu(chatId, h.path))}>
            {h.dir ? <Folder size={15} /> : <FileIcon size={15} />}<span className="cut">{baseName(h.path)} <small className="muted">{h.path.split('/').slice(0, -1).join('/')}</small></span>
          </button>
        )) : branch('', 0)}
        {late && hits.length === 0 && <div className="muted list-note">Nothing found</div>}
      </div>
    </div>
  )
}

function OpenFile({ chatId, path, line, turn, active, onTree, tree }: { chatId: string; path: string; line: number | undefined; turn: number; active: boolean; onTree(): void; tree: boolean }): ReactNode {
  const cwd = useMeta(chatId)?.cwd ?? ''
  const status = useChat(chatId)?.state.status
  const autoSave = useApp((s) => s.settings.autoSave)
  const [file, setFile] = useState<FileText>()
  const [text, setText] = useState('')
  const [error, setError] = useState<string>()
  const [conflict, setConflict] = useState(false)
  const [saved, setSaved] = useState<'saving' | 'saved'>()
  const [preview, setPreview] = useState(() => /\.(md|markdown|svg)$/i.test(path) && line === undefined)
  const state = useRef({ text: '', file: undefined as FileText | undefined, dirty: false })
  const dirty = file !== undefined && text !== file.text
  state.current = { text, file, dirty }

  const read = useCallback(async (force = false): Promise<void> => {
    try {
      const fresh = await call('files.read', { sessionId: chatId, path })
      const now = state.current
      if (now.file && !force && Math.abs(now.file.mtime - fresh.mtime) < 1) return
      if (now.dirty && !force && fresh.text !== now.file?.text) return setConflict(true)
      setFile(fresh)
      if (!now.dirty || force) setText(fresh.text)
      setConflict(false)
      setError(undefined)
    } catch (e) {
      setError(messageOf(e))
    }
  }, [chatId, path])
  useEffect(() => void read(), [read, turn])
  useEffect(() => {
    if (!active) return
    const again = (): void => void read()
    again()
    addEventListener('focus', again)
    return () => removeEventListener('focus', again)
  }, [active, status, read])

  const save = useCallback(async (force = false): Promise<void> => {
    const { text: now, file: base, dirty: changed } = state.current
    if (!base || (!changed && !force) || base.readOnly || base.binary) return
    setSaved('saving')
    const done = await attempt(call('files.write', { sessionId: chatId, path, text: now, mtime: base.mtime, force }), 'The file was not saved')
    if (done?.conflict) setConflict(true)
    else if (done?.mtime !== undefined) {
      setFile({ ...base, text: now, mtime: done.mtime })
      setConflict(false)
      setSaved('saved')
      setTimeout(() => setSaved(undefined), 1500)
      return
    }
    setSaved(undefined)
  }, [chatId, path])
  useEffect(() => {
    if (!autoSave || !dirty || conflict) return
    const timer = setTimeout(() => void save(), 700)
    return () => clearTimeout(timer)
  }, [text, autoSave, dirty, conflict, save])
  // Closing the pane or opening another file must not lose the last words.
  useEffect(() => () => void (useApp.getState().settings.autoSave && save()), [save])

  const canPreview = file !== undefined && !file.binary && /\.(md|markdown|svg)$/i.test(path)
  const name = relative(file?.path ?? path, cwd)
  return (
    <div className="open-file">
      <div className="pane-tools">
        <IconButton icon={PanelLeft} size={15} label={tree ? 'Hide file list' : 'Show file list'} active={tree} onClick={onTree} />
        <button type="button" className="cut file-name" title={file?.path ?? path} onContextMenu={(e) => menuAt(e, fileMenu(chatId, path))}>{name}{dirty && !autoSave && ' •'}</button>
        <span className="grow" />
        {file?.readOnly && <span className="muted cut" title={file.readOnly}>View only</span>}
        {saved && <span className="muted">{saved === 'saving' ? 'Saving' : 'Saved'}</span>}
        {!autoSave && dirty && !conflict && <><Button size="small" onClick={() => setText(file!.text)}>Cancel</Button><Button size="small" tone="primary" onClick={() => void save()}>Save</Button></>}
        {(canPreview || isPage(path)) && <IconButton icon={canPreview && preview ? FileCode : Eye} size={15} label={canPreview && preview ? 'Show the text' : 'Preview'} onClick={() => (canPreview ? setPreview(!preview) : void openFile(chatId, path))} />}
        <IconButton icon={Ellipsis} size={15} label="File menu" onClick={(e) => openMenu(e.currentTarget, [
          { label: 'Auto save', checked: autoSave, onPick: () => void saveSettings({ autoSave: !autoSave }) },
          { label: 'Read again from disk', icon: RefreshCw, onPick: () => void read(true) },
          'line', ...fileMenu(chatId, path).filter((i) => i === 'line' || !('label' in i) || i.label !== 'Open in Files')
        ], { align: 'end' })} />
      </div>
      {conflict && (
        <div className="notice-row warning" role="alert"><TriangleAlert size={15} /><div>This file changed on disk while you edited it.</div><span className="grow" /><Button size="small" onClick={() => void read(true)}>Take the new version</Button><Button size="small" onClick={() => void save(true)}>Keep mine</Button></div>
      )}
      {error && !file ? <Empty icon={TriangleAlert} title="This file cannot be shown">{error}</Empty> : !file ? <Loading /> : file.image && /\.(png|jpe?g|gif|webp|bmp|avif|ico)$/i.test(path) ? (
        <div className="pane-scroll image-view"><button type="button" onClick={() => openDialog({ kind: 'image', images: [{ src: file.image!, mediaType: 'image/png', name: baseName(path) }], at: 0 })}><img src={file.image} alt={baseName(path)} /></button><span className="muted">{bytes(file.size)}</span></div>
      ) : file.binary ? (
        <Empty icon={FileIcon} title="This is not a text file" action={<Button onClick={() => void openFile(chatId, path)}>{isPage(path) ? 'Open in the Browser pane' : 'Open'}</Button>}>{bytes(file.size)}</Empty>
      ) : canPreview && preview ? (
        <div className="pane-scroll padded">{/\.svg$/i.test(path) ? <img className="svg-view" alt={baseName(path)} src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(text)}`} /> : <Markdown text={text} />}</div>
      ) : (
        <Suspense fallback={<Loading />}><Editor text={text} path={path} readOnly={file.readOnly !== undefined} line={line} turn={turn} onChange={setText} onSave={() => void save()} /></Suspense>
      )}
    </div>
  )
}

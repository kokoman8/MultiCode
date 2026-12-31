// All changes of the chat's folder, with comments that go to Claude together.
import { ChevronDown, ChevronRight, FileDiff, GitPullRequestCreate, ListTree, RefreshCw, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import type { DiffResult } from '../../shared/ipc.ts'
import type { ChangedFile, ToolItem } from '../../shared/types.ts'
import { mcpName } from '../chat/describe.ts'
import { FindingRow, type Finding } from '../chat/cards.tsx'
import { Counts, Diff, type DiffLine } from '../chat/Diff.tsx'
import { call } from '../lib/api.ts'
import { fileMenu, openFile } from '../lib/open.ts'
import { sendMessage, useChat } from '../state/chats.ts'
import { Button, Chip, Empty, GrowingText, IconButton, Loading } from '../ui/basics.tsx'
import { menuAt, openMenu } from '../ui/menu.tsx'
import { baseName, cx, dirName, keep, plural, recall, slashes, useLoad, useSize } from '../lib/util.ts'

interface Comment {
  id: string
  path: string
  line: number
  old: boolean
  code: string
  text: string
}
const BASES: Record<string, string> = { uncommitted: 'Not committed', branch: 'Whole branch', last: 'Since the commit before', session: 'Edits in this chat' }
/** Comments stay when the pane is closed. */
export const useComments = create<Record<string, Comment[]>>()(() => ({}))
const setComments = (chatId: string, change: (list: Comment[]) => Comment[]): void => useComments.setState((s) => ({ [chatId]: change(s[chatId] ?? []) }))

const STATUS: Record<ChangedFile['status'], [letter: string, name: string]> = { added: ['A', 'Added'], untracked: ['A', 'New'], modified: ['M', 'Changed'], deleted: ['D', 'Deleted'], renamed: ['R', 'Renamed'] }

export function ChangesPane({ chatId, active }: { chatId: string; active: boolean }): ReactNode {
  const chat = useChat(chatId)
  const [base, setBase] = useState<string | undefined>(() => recall(`base-${chatId}`, undefined))
  const [open, setOpen] = useState<Record<string, boolean>>({})
  const [tree, setTree] = useState(() => recall('changes-tree', true))
  const root = useRef<HTMLDivElement>(null)
  const { width } = useSize(root)
  // Edits that finished since the last look mean the list is out of date.
  const edits = useMemo(() => (chat?.timeline.items ?? []).filter((i) => i.type === 'tool' && i.status === 'done' && /^(Edit|MultiEdit|Write|NotebookEdit|Bash|PowerShell|Delete)$/.test(i.name)).length, [chat?.timeline.items])
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    const timer = setTimeout(() => setTurn((t) => t + 1), 500)
    return () => clearTimeout(timer)
  }, [edits, chat?.state.status])
  const list = useLoad(() => call('changes.list', { id: chatId, ...(base ? { base } : {}) }), `${chatId}${base}${turn}${active}`)
  const comments = useComments((s) => s[chatId]) ?? []
  const info = list.value
  const files = info?.files ?? []

  const review = useMemo(() => [...(chat?.timeline.items ?? [])].reverse().find((i): i is ToolItem => i.type === 'tool' && i.name === 'ReportFindings'), [chat?.timeline.items])
  const [skipped, setSkipped] = useState<number[]>([])
  useEffect(() => setSkipped(review ? recall(`review-${review.id}`, []) : []), [review?.id])
  const findings = useMemo(() => ((review?.input['findings'] as Finding[] | undefined) ?? []).map((f, n) => ({ ...f, n })).filter((f) => !f.outcome && !skipped.includes(f.n)), [review, skipped])
  const skip = (n: number): void => {
    const next = [...skipped, n]
    setSkipped(next)
    if (review) keep(`review-${review.id}`, next)
  }
  const [step, setStep] = useState(0)
  const samePath = (file: string, path: string): boolean => slashes(file).toLowerCase().endsWith(slashes(path).toLowerCase()) || slashes(path).toLowerCase().endsWith(slashes(file).toLowerCase())
  const goTo = (n: number): void => {
    const f = findings[(n + findings.length) % findings.length]
    if (!f) return
    setStep((n + findings.length) % findings.length)
    const file = files.find((x) => samePath(f.file, x.path))
    if (file) setOpen((o) => ({ ...o, [file.path]: true }))
    setTimeout(() => root.current?.querySelector(`[data-finding="${f.n}"]`)?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 250)
  }

  const send = (): void => {
    if (!comments.length) return
    const text = comments.map((c) => `${c.path}:${c.line}${c.old ? ' (removed line)' : ''}\n> ${c.code.trim() || '(empty line)'}\n${c.text}`).join('\n\n')
    void sendMessage(chatId, `${comments.length === 1 ? 'A comment' : 'Comments'} on the changes:\n\n${text}`, [], 'comments')
    setComments(chatId, () => [])
  }
  // Claude writes the title and text, and its commands ask for permission as always.
  const pullRequest = (draft: boolean): void => void sendMessage(chatId, `Please commit the changes of this branch if needed, push it and open a ${draft ? 'draft ' : ''}pull request with \`gh pr create\`. If this is the main branch, make a new branch first.`, [], 'button')
  const changeBase = (value: string | undefined): void => {
    setBase(value)
    keep(`base-${chatId}`, value)
  }
  const baseName_ = (b: string): string => (BASES[b] ?? b)
  const wide = width > 720 && tree && files.length > 1
  const allOpen = files.length > 0 && files.every((f) => open[f.path] ?? files.length <= 8)
  return (
    <div className="pane-fill" ref={root} onKeyDown={(e) => e.key === 'Enter' && e.ctrlKey && !e.defaultPrevented && (e.preventDefault(), send())}>
      <div className="pane-tools">
        <button type="button" className="pick" onClick={(e) => openMenu(e.currentTarget, [...(info?.bases ?? []), 'session'].filter((b, n, all) => all.indexOf(b) === n).map((b) => ({ label: baseName_(b), checked: b === (base ?? info?.base ?? 'session'), onPick: () => changeBase(b) })))}>{baseName_(info?.source === 'session' ? 'session' : (base ?? info?.base ?? 'HEAD'))}<ChevronDown size={13} /></button>
        {files.length > 0 && <><span className="muted">{plural(files.length, 'file')}</span><Counts added={info!.added} removed={info!.removed} /></>}
        <span className="grow" />
        {findings.length > 0 && <span className="walk"><button type="button" className="text-button" onClick={() => goTo(step - 1)}>‹</button><span>Finding {Math.min(step + 1, findings.length)} of {findings.length}</span><button type="button" className="text-button" onClick={() => goTo(step + 1)}>›</button></span>}
        {files.length > 1 && <button type="button" className="text-button" onClick={() => setOpen(Object.fromEntries(files.map((f) => [f.path, !allOpen])))}>{allOpen ? 'Fold all' : 'Open all'}</button>}
        {width > 720 && files.length > 1 && <IconButton icon={ListTree} size={15} label="File list" active={tree} onClick={() => (setTree(!tree), keep('changes-tree', !tree))} />}
        {info && (info.source === 'git' || info.bases) && <IconButton icon={GitPullRequestCreate} size={15} label="Create a pull request" onClick={(e) => openMenu(e.currentTarget, [{ label: 'Create pull request', detail: 'Claude commits, pushes and opens it', onPick: () => pullRequest(false) }, { label: 'Create as draft', onPick: () => pullRequest(true) }], { align: 'end' })} />}
        <IconButton icon={RefreshCw} size={14} label="Read again" className={cx(list.loading && 'spinning')} onClick={list.reload} />
      </div>
      {!info && list.loading ? <Loading label="Reading the changes" /> : list.error ? <Empty icon={FileDiff} title="The changes could not be read">{list.error}</Empty> : files.length === 0 ? (
        <Empty icon={FileDiff} title="No changes">{info?.source === 'none' && info.bases ? 'This chat has not edited any files yet.' : info?.source === 'none' ? 'This folder is not a git repository, and this chat has not edited any files yet.' : 'What Claude edits shows up here.'}</Empty>
      ) : (
        <div className="changes">
          {wide && <nav className="changes-tree" aria-label="Changed files">{files.map((f) => <button key={f.path} type="button" title={f.path} onClick={() => { setOpen((o) => ({ ...o, [f.path]: true })); setTimeout(() => root.current?.querySelector(`[data-file="${CSS.escape(f.path)}"]`)?.scrollIntoView({ block: 'start' }), 30) }}><i className={f.status}>{STATUS[f.status][0]}</i><span className="cut">{baseName(f.path)}</span><small className="muted cut">{dirName(f.path)}</small></button>)}</nav>}
          <div className="pane-scroll changes-list">
            {files.map((f) => (
              <FileChange key={f.path} chatId={chatId} file={f} base={info?.source === 'session' ? 'session' : base} turn={turn} open={open[f.path] ?? files.length <= 8} onToggle={(value) => setOpen((o) => ({ ...o, [f.path]: value }))} comments={comments.filter((c) => c.path === f.path)} findings={findings.filter((x) => samePath(x.file, f.path))} onSkip={skip} />
            ))}
            {findings.filter((f) => !files.some((x) => samePath(f.file, x.path))).map((f) => <div key={f.n} data-finding={f.n} className="line-finding loose"><FindingRow finding={f} actions={<FindingButtons chatId={chatId} finding={f} onSkip={() => skip(f.n)} />} /></div>)}
          </div>
        </div>
      )}
      {comments.length > 0 && <div className="pane-foot"><span>{plural(comments.length, 'comment')}</span><span className="grow" /><Button size="small" onClick={() => setComments(chatId, () => [])}>Discard</Button><Button size="small" tone="primary" keys="Ctrl+Enter" onClick={send}>Send to Claude</Button></div>}
    </div>
  )
}

const FindingButtons = ({ chatId, finding: f, onSkip }: { chatId: string; finding: Finding; onSkip(): void }): ReactNode => (
  <>
    <Button size="small" onClick={() => (onSkip(), void sendMessage(chatId, `Please fix this finding from the review:\n- ${f.file}${f.line ? `:${f.line}` : ''}: ${f.summary}${f.failure_scenario ? ` (${f.failure_scenario})` : ''}`, [], 'button'))}>Fix this one</Button>
    <Button size="small" tone="ghost" onClick={onSkip}>Dismiss</Button>
  </>
)

function FileChange({ chatId, file: f, base, turn, open, onToggle, comments, findings, onSkip }: { chatId: string; file: ChangedFile; base: string | undefined; turn: number; open: boolean; onToggle(open: boolean): void; comments: Comment[]; findings: (Finding & { n: number })[]; onSkip(n: number): void }): ReactNode {
  const [diff, setDiff] = useState<DiffResult>()
  const [error, setError] = useState<string>()
  const [writing, setWriting] = useState<{ line: number; old: boolean; code: string; text: string; id?: string }>()
  const [near, setNear] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const watch = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && (setNear(true), watch.disconnect()), { rootMargin: '600px' })
    if (box.current) watch.observe(box.current)
    return () => watch.disconnect()
  }, [])
  useEffect(() => {
    if (!open || !near) return
    let alive = true
    call('changes.diff', { id: chatId, path: f.path, ...(base ? { base } : {}) }).then((d) => alive && (setDiff(d), setError(undefined)), (e: Error) => alive && setError(e.message))
    return () => {
      alive = false
    }
  }, [open, near, base, f.path, f.added, f.removed, turn])
  const add = (): void => {
    if (writing?.text.trim()) {
      const comment: Comment = { id: writing.id ?? crypto.randomUUID(), path: f.path, line: writing.line, old: writing.old, code: writing.code, text: writing.text.trim() }
      setComments(chatId, (list) => [...list.filter((c) => c.id !== comment.id), comment])
    }
    setWriting(undefined)
  }
  const at = (line: DiffLine, number: number, old: boolean): boolean => (old ? line.kind === '-' && line.old === number : line.kind !== '-' && line.now === number)
  const under = (line: DiffLine): ReactNode => {
    const here = comments.filter((c) => at(line, c.line, c.old) && c.id !== writing?.id)
    const found = findings.filter((x) => x.line !== undefined && at(line, x.line, false))
    const editing = writing && at(line, writing.line, writing.old)
    if (!here.length && !found.length && !editing) return null
    return (
      <div className="line-notes">
        {found.map((x) => <div key={x.n} data-finding={x.n} className="line-finding"><FindingRow finding={x} actions={<FindingButtons chatId={chatId} finding={x} onSkip={() => onSkip(x.n)} />} /></div>)}
        {here.map((c) => <div key={c.id} className="comment"><button type="button" onClick={() => setWriting({ line: c.line, old: c.old, code: c.code, text: c.text, id: c.id })}>{c.text}</button><IconButton icon={X} size={13} className="small" label="Remove comment" onClick={() => setComments(chatId, (list) => list.filter((x) => x.id !== c.id))} /></div>)}
        {editing && (
          <div className="comment-box">
            <GrowingText
              autoFocus value={writing.text} placeholder="Comment on this line" aria-label={`Comment on line ${writing.line}`} onChange={(e) => setWriting({ ...writing, text: e.target.value })}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && e.ctrlKey) return add()
                if (e.key === 'Enter' && !e.shiftKey) (e.preventDefault(), add())
                if (e.key === 'Escape') (e.preventDefault(), e.stopPropagation(), setWriting(undefined))
              }}
            />
            <div><span className="muted">Enter adds it, Ctrl+Enter sends all</span><span className="grow" /><Button size="small" onClick={() => setWriting(undefined)}>Cancel</Button><Button size="small" tone="primary" disabled={!writing.text.trim()} onClick={add}>Add</Button></div>
          </div>
        )}
      </div>
    )
  }
  // A finding on a line that is not in the diff is shown above it.
  const shownLines = useMemo(() => new Set((diff?.hunks ?? []).flatMap((h) => Array.from({ length: h.newLines }, (_, n) => h.newStart + n))), [diff])
  const loose = findings.filter((x) => x.line === undefined || (diff && !shownLines.has(x.line)))
  return (
    <section className="change" ref={box} data-file={f.path}>
      <div className="change-head" onContextMenu={(e) => menuAt(e, fileMenu(chatId, f.path))}>
        <button type="button" className="change-toggle" aria-expanded={open} aria-label={open ? 'Fold' : 'Open'} onClick={() => onToggle(!open)}><ChevronRight size={14} className={cx('turn', open && 'open')} /></button>
        <button type="button" className="file-link cut" title={f.path} onClick={() => void openFile(chatId, f.path, 'files')}><b>{baseName(f.path)}</b> <span className="muted">{f.oldPath ? `${f.oldPath} → ${f.path}` : dirName(f.path)}</span></button>
        <span className="grow" />
        {f.status !== 'modified' && <Chip {...(f.status === 'deleted' ? { tone: 'red' as const } : f.status === 'renamed' ? {} : { tone: 'green' as const })}>{STATUS[f.status][1]}</Chip>}
        {comments.length > 0 && <Chip tone="blue">{comments.length}</Chip>}
        <Counts added={f.added} removed={f.removed} />
      </div>
      {open && (
        <>
          {loose.map((x) => <div key={x.n} data-finding={x.n} className="line-finding loose"><FindingRow finding={x} actions={<FindingButtons chatId={chatId} finding={x} onSkip={() => onSkip(x.n)} />} /></div>)}
          {error ? <div className="muted diff-note">{error}</div> : !diff ? <div className="diff-note"><Loading /></div> : diff.binary ? <div className="muted diff-note">This is not a text file.</div> : diff.tooLarge ? <div className="muted diff-note">The change is too large to show. <button type="button" className="text-link" onClick={() => void openFile(chatId, f.path, 'files')}>Open the file</button></div> : diff.hunks.length === 0 ? <div className="muted diff-note">{f.status === 'renamed' ? 'Only the name changed.' : 'The file is empty.'}</div> : (
            <Diff hunks={diff.hunks} path={f.path} limit={1200} under={under} onComment={(line) => setWriting({ line: (line.kind === '-' ? line.old : line.now) ?? 1, old: line.kind === '-', code: line.text, text: '' })} />
          )}
        </>
      )}
    </section>
  )
}
export { mcpName }

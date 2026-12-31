// Brings chats of the Claude app over. It only reads there and never changes anything.
import { CircleCheck, Download, FileDown, FolderOpen } from 'lucide-react'
import { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { ImportCandidate, ImportResult } from '../../shared/types.ts'
import { modeName } from '../../shared/defaults.ts'
import { call } from '../lib/api.ts'
import { attempt, go, notify } from '../state/app.ts'
import { Button, CheckBox, Chip, Empty, Loading, Segmented, Toggle, Row } from '../ui/basics.tsx'
import { baseName, bytes, cx, fuzzy, plural, useLoad, when } from '../lib/util.ts'
import { PageFrame } from './Page.tsx'

export function Import(): ReactNode {
  const preview = useLoad(() => call('import.preview'), 'import')
  const [picked, setPicked] = useState<Set<string>>()
  const [groups, setGroups] = useState(true)
  const [to, setTo] = useState('')
  const [show, setShow] = useState<'new' | 'all'>('new')
  const [query, setQuery] = useState('')
  const [busy, setBusy] = useState(false)
  const [result, setResult] = useState<ImportResult>()
  const p = preview.value
  useEffect(() => {
    if (p) setPicked(new Set(p.candidates.filter((c) => !c.already && !c.problem).map((c) => c.id)))
  }, [p])
  const fresh = p?.candidates.filter((c) => !c.already && !c.problem).length ?? 0
  const list = useMemo(() => (p?.candidates ?? []).filter((c) => (show === 'all' || !c.already || fresh === 0) && (!query.trim() || (fuzzy(`${c.title} ${baseName(c.project)} ${c.groupName ?? ''}`, query) ?? 0) > 6)), [p, show, query, fresh])
  const sections = useMemo(() => {
    const by = new Map<string, ImportCandidate[]>()
    for (const c of list) by.set(c.groupName ?? '', [...(by.get(c.groupName ?? '') ?? []), c])
    return [...by].sort((a, b) => Number(a[0] === '') - Number(b[0] === '') || a[0].localeCompare(b[0]))
  }, [list])
  if (!p) return <PageFrame title="Import from Claude">{preview.error ? <Empty title="The Claude app could not be read">{preview.error}</Empty> : <Loading label="Looking at the chats of the Claude app" />}</PageFrame>
  const lost = [...p.problems, ...p.candidates.filter((c) => c.problem).map((c) => ({ what: c.title, reason: c.problem! }))]
  const chosen = p.candidates.filter((c) => picked?.has(c.id))
  const scratch = chosen.filter((c) => c.scratchFiles)
  const flip = (ids: string[], on: boolean): void => setPicked((now) => {
    const next = new Set(now)
    for (const id of ids) on ? next.add(id) : next.delete(id)
    return next
  })
  const run = async (): Promise<void> => {
    setBusy(true)
    const done = await attempt(call('import.run', { ids: chosen.map((c) => c.id), groups, ...(to ? { scratchTo: to } : {}) }), 'The import did not work')
    setBusy(false)
    if (done) (setResult(done), preview.reload())
  }
  const report = (r: ImportResult): string => [
    `Import from the Claude app, ${new Date().toLocaleString()}`, '', `${r.added} added, ${r.updated} updated, ${r.unchanged} unchanged`,
    ...(r.copied.length ? ['', 'Files copied:', ...r.copied.map((c) => `- ${c.title}: ${c.files} files to ${c.to}`)] : []),
    ...(r.problems.length || lost.length ? ['', 'Not transferred:', ...[...lost, ...r.problems].map((x) => `- ${x.what}: ${x.reason}`)] : [])
  ].join('\r\n')
  if (result) {
    const problems = [...lost, ...result.problems]
    return (
      <PageFrame title="Import from Claude">
        <div className="panel"><h3><CircleCheck size={17} className="green" /> Done</h3><p>{plural(result.added, 'chat')} added, {result.updated} updated, {result.unchanged} unchanged. The Claude app still has all of them.</p></div>
        {result.copied.length > 0 && <><h3>Copied files</h3><ul className="plain-list">{result.copied.map((c) => <li key={c.to}>{c.title}: {plural(c.files, 'file')} to <span className="mono">{c.to}</span></li>)}</ul></>}
        {problems.length > 0 && <><h3>Not transferred</h3><ul className="plain-list">{problems.map((x, n) => <li key={n}><b>{x.what}</b>: {x.reason}</li>)}</ul></>}
        <div className="field-line"><Button icon={FileDown} onClick={() => void attempt(call('import.saveReport', { text: report(result) })).then((name) => name && notify({ tone: 'success', text: `Saved as ${name}` }))}>Save report</Button><Button onClick={() => setResult(undefined)}>Import more</Button><Button tone="primary" onClick={() => go({ page: 'sessions' })}>Show chats</Button></div>
      </PageFrame>
    )
  }
  return (
    <PageFrame title="Import from Claude" help="Brings over titles, groups, pins, archive state, model and permission mode. The Claude app is only read, so nothing changes there, and running it again makes no doubles.">
      {p.sources.length === 0 ? <Empty title="No Claude app found">Chats of the terminal are in the list anyway.</Empty> : (
        <>
          <p className="muted">{p.sources.map((s) => `${s.label}: ${plural(s.sessions, 'chat')}`).join(' · ')}. {plural(p.shared.transcripts, 'transcript')} and {plural(p.shared.memoryFiles, 'memory file')} are in the folder that Claude Code itself uses, so MultiCode has them already.</p>
          <Row label="Take over groups" help={p.groups.length ? p.groups.map((g) => `${g.name} (${g.count})`).join(', ') : 'There are none'}><Toggle label="Take over groups" on={groups} disabled={p.groups.length === 0} onChange={setGroups} /></Row>
          {scratch.length > 0 && <Row label="Copy the files of chats without a project" help={to ? <span className="mono">{to}</span> : `${plural(scratch.length, 'chat')} with ${bytes(scratch.reduce((n, c) => n + c.scratchFiles!.bytes, 0))} of files inside the Claude app’s folder. Without a copy, these chats go on in the old folder.`}><Button icon={FolderOpen} onClick={() => void attempt(call('files.pickFolder', { title: 'Copy the files to' })).then((dir) => dir && setTo(dir))}>{to ? 'Change' : 'Choose folder'}</Button>{to && <Button tone="ghost" onClick={() => setTo('')}>Do not copy</Button>}</Row>}
          <div className="table-tools">
            {fresh > 0 && fresh < p.candidates.length && <Segmented label="Which chats" value={show} options={[{ id: 'new', label: `New (${fresh})` }, { id: 'all', label: `All (${p.candidates.length})` }]} onChange={setShow} />}
            <input className="text-input page-search" value={query} placeholder="Find" aria-label="Find" onChange={(e) => setQuery(e.target.value)} /><span className="grow" />
            <Button tone="primary" icon={Download} busy={busy} disabled={chosen.length === 0} onClick={() => void run()}>Import {plural(chosen.length, 'chat')}</Button>
          </div>
          {fresh === 0 && <p className="muted">Everything is here already. Importing again takes over new titles, groups and pins.</p>}
          {sections.map(([name, items]) => {
            const able = items.filter((c) => !c.problem).map((c) => c.id)
            const on = able.filter((id) => picked?.has(id)).length
            return (
              <section key={name} className="import-section">
                <div className="chat-line head"><CheckBox label={`Select ${name || 'all without a group'}`} on={on > 0 && on === able.length} some={on > 0 && on < able.length} onChange={(v) => flip(able, v)} /><b>{name || 'No group'}</b><span className="muted">{items.length}</span></div>
                {items.map((c) => (
                  <label key={c.id} className={cx('chat-line', c.problem && 'off')} title={c.problem ?? c.folder}>
                    <CheckBox label={c.title} disabled={Boolean(c.problem)} on={picked?.has(c.id) === true} onChange={(v) => flip([c.id], v)} />
                    <span className="cut">{c.title}</span><span className="grow" />
                    {c.problem ? <span className="amber cut">{c.problem}</span> : <>{c.open && <Chip tone="amber">open there</Chip>}{c.already && <Chip>here already</Chip>}{c.forked && <Chip>fork</Chip>}{c.prCount && <Chip>{c.prCount} {c.prCount === 1 ? 'PR' : 'PRs'}</Chip>}{c.pinned && <Chip>pinned</Chip>}{c.archived && <Chip>archived</Chip>}{c.mode && c.mode !== 'default' && <Chip>{modeName(c.mode as never)}</Chip>}</>}
                    <span className="muted cut chat-project">{c.scratch ? 'Scratch' : baseName(c.project)}</span><span className="muted chat-when">{when(c.updatedAt)}</span>
                  </label>
                ))}
              </section>
            )
          })}
          {p.problems.length > 0 && <details className="problems"><summary>{plural(p.problems.length, 'thing')} cannot be transferred</summary><ul className="plain-list">{p.problems.map((x, n) => <li key={n}><b>{x.what}</b>: {x.reason}</li>)}</ul></details>}
        </>
      )}
    </PageFrame>
  )
}

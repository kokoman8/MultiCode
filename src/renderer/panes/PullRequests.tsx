// Pull requests of a chat: state, checks, automatic fixing and merging.
import { CircleCheck, CircleDashed, CircleX, Ellipsis, ExternalLink, GitMerge, GitPullRequest, RefreshCw, Wrench } from 'lucide-react'
import { useEffect, useState, type ReactNode } from 'react'
import type { PullRequestStatus } from '../../shared/types.ts'
import { call, on } from '../lib/api.ts'
import { openWeb } from '../lib/open.ts'
import { attempt, confirm, notify } from '../state/app.ts'
import { useMeta } from '../state/chats.ts'
import { Chip, IconButton, Spinner } from '../ui/basics.tsx'
import { openMenu } from '../ui/menu.tsx'
import { cx, plural } from '../lib/util.ts'

export function PullRequests({ chatId }: { chatId: string }): ReactNode {
  const known = useMeta(chatId)?.prs?.length ?? 0
  const [list, setList] = useState<PullRequestStatus[]>([])
  const [loading, setLoading] = useState(false)
  const load = async (refresh = false): Promise<void> => {
    setLoading(true)
    const found = await call('pr.status', { id: chatId, refresh }).catch(() => undefined)
    if (found) setList(found)
    setLoading(false)
  }
  useEffect(() => {
    setList([])
    if (known) void load()
    return on('pr', (e) => e.sessionId === chatId && setList(e.list))
  }, [chatId, known])
  if (!known && !list.length) return null
  return (
    <>
      <hr />
      <div className="rail-row head"><b>Pull requests</b><span className="grow" />{loading ? <Spinner size={12} /> : <IconButton icon={RefreshCw} size={13} className="small" label="Check now" onClick={() => void load(true)} />}</div>
      {list.map((pr) => <PullRequest key={pr.url} pr={pr} chatId={chatId} />)}
      {!list.length && !loading && <div className="muted rail-note">The state could not be read. Is the GitHub CLI (gh) installed and signed in?</div>}
    </>
  )
}

const STATE = { open: ['Open', 'green'], draft: ['Draft', undefined], merged: ['Merged', 'blue'], closed: ['Closed', 'red'] } as const

function PullRequest({ pr, chatId }: { pr: PullRequestStatus; chatId: string }): ReactNode {
  const [open, setOpen] = useState(false)
  const [name, tone] = STATE[pr.state]
  const failed = pr.checks.filter((c) => c.state === 'failure')
  const waiting = pr.checks.filter((c) => c.state === 'pending')
  const active = pr.state === 'open' || pr.state === 'draft'
  const fix = (autoFix: boolean): void => void attempt(call('pr.set', { id: chatId, url: pr.url, autoFix }))
  const merge = async (on_: boolean): Promise<void> => {
    if (on_ && !(await confirm(`Merge #${pr.number} by itself when it is ready?`, 'Merge when ready', 'GitHub merges the pull request as soon as every required check and review has passed. This counts for this pull request only.', false))) return
    const answer = await attempt(call('pr.set', { id: chatId, url: pr.url, merge: on_ }))
    if (answer?.message) notify({ tone: 'info', text: answer.message })
  }
  return (
    <div className="pr">
      <div className="rail-row">
        <GitPullRequest size={16} />
        <a className="link cut" href={pr.url} title={pr.title} onClick={(e) => (e.preventDefault(), void openWeb(chatId, pr.url, true))}>#{pr.number} {pr.title}</a>
        <span className="grow" />
        <Chip {...(tone ? { tone } : {})}>{name}</Chip>
        <IconButton icon={Ellipsis} size={14} className="small" label="Pull request menu" onClick={(e) => openMenu(e.currentTarget, [
          { label: 'Open on GitHub', icon: ExternalLink, onPick: () => void openWeb(chatId, pr.url, true) },
          ...(active ? ([
            'line',
            { label: 'Auto-fix', detail: 'Claude gets new failures and review comments', icon: Wrench, checked: pr.autoFix === true, onPick: () => fix(!pr.autoFix) },
            { label: 'Merge when ready', detail: 'Only for this pull request', icon: GitMerge, checked: pr.autoMerge, onPick: () => void merge(!pr.autoMerge) }
          ] as const) : [])
        ], { align: 'end', width: 290 })} />
      </div>
      {pr.checks.length > 0 && (
        <button type="button" className="pr-checks" aria-expanded={open} onClick={() => setOpen(!open)}>
          {failed.length ? <CircleX size={14} className="red" /> : waiting.length ? <CircleDashed size={14} className="amber" /> : <CircleCheck size={14} className="green" />}
          <span>{failed.length ? `${plural(failed.length, 'check')} failed` : waiting.length ? `${plural(waiting.length, 'check')} running` : 'All checks passed'}</span>
        </button>
      )}
      {open && <ul className="pr-list">{pr.checks.map((c) => <li key={c.name} className={cx(c.state)}>{c.state === 'success' ? <CircleCheck size={13} className="green" /> : c.state === 'failure' ? <CircleX size={13} className="red" /> : <CircleDashed size={13} />}<span className="cut">{c.name}</span>{c.url && <button type="button" className="text-button" onClick={() => void openWeb(chatId, c.url!, true)}>Log</button>}</li>)}</ul>}
      {(pr.review || pr.autoFix || pr.autoMerge) && <div className="muted rail-note">{[pr.review, pr.autoFix ? 'Auto-fix is on' : '', pr.autoMerge ? 'Merges when ready' : ''].filter(Boolean).join(' · ')}</div>}
    </div>
  )
}

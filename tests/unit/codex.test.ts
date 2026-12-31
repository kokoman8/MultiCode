import { describe, expect, it } from 'vitest'
import { applyOps, emptyTimeline } from '../../src/shared/timeline.ts'
import { errorText, limitsFromCodex, modelsFromCodex, policyFor } from '../../src/main/engine/codex.ts'
import { CodexTimeline, hunksOf, plainCommand } from '../../src/main/engine/codex-timeline.ts'
import { handoffText, toMarkdown } from '../../src/main/sessions/writing.ts'
import type { TimelineItem } from '../../src/shared/types.ts'

const watch = () => {
  let timeline = emptyTimeline()
  const codex = new CodexTimeline({ ops: (ops) => (timeline = applyOps(timeline, ops)), image: (mediaType) => ({ src: 'x', mediaType }), file: (path) => ({ src: path, mediaType: 'image/png' }) })
  return { codex, items: () => timeline.items }
}

describe('commands from Codex', () => {
  it('shows what runs, not the shell around it', () => {
    expect(plainCommand(`"C:\\\\WINDOWS\\\\powershell.exe" -Command 'Get-Content numbers.txt'`)).toBe('Get-Content numbers.txt')
    expect(plainCommand(`powershell.exe -NoProfile -Command 'a -replace '"'"'^two$'"'"', 1'`)).toBe("a -replace '^two$', 1")
    expect(plainCommand(['C:\\Windows\\pwsh.exe', '-Command', 'npm test'])).toBe('npm test')
    expect(plainCommand('git status')).toBe('git status')
    expect(plainCommand("bash -lc 'ls -la'")).toBe('ls -la')
  })
})

describe('items from Codex', () => {
  it('streams a reply and settles on the final text', () => {
    const { codex, items } = watch()
    codex.delta('m1', 'text', 'Hel')
    codex.delta('m1', 'text', 'lo')
    expect(items()).toMatchObject([{ type: 'text', text: 'Hello', streaming: true }])
    codex.item({ type: 'agentMessage', id: 'm1', text: 'Hello.' }, true)
    expect(items()).toHaveLength(1)
    expect(items()[0]).toMatchObject({ text: 'Hello.', streaming: undefined })
  })

  it('makes one card per changed file', () => {
    const { codex, items } = watch()
    codex.item({ type: 'fileChange', id: 'f1', status: 'inProgress', changes: [{ path: 'a.txt', kind: { type: 'add' }, diff: 'one\ntwo\n' }, { path: 'b.txt', kind: { type: 'update', move_path: null }, diff: '@@ -1,2 +1,2 @@\n same\n-old\n+new\n' }] }, false)
    expect(items()).toMatchObject([{ id: 'f1', name: 'Write', status: 'running', result: { created: true } }, { id: 'f1:1', name: 'Edit' }])
    codex.item({ type: 'fileChange', id: 'f1', status: 'declined', changes: [{ path: 'a.txt', kind: { type: 'add' }, diff: 'one\ntwo\n' }] }, true)
    expect(items()[0]).toMatchObject({ status: 'denied' })
  })

  it('reads added and changed files as hunks', () => {
    expect(hunksOf({ kind: { type: 'add' }, diff: 'one\ntwo\n' })).toEqual([{ oldStart: 0, oldLines: 0, newStart: 1, newLines: 2, lines: ['+one', '+two'] }])
    expect(hunksOf({ kind: { type: 'update' }, diff: '@@ -1,2 +1,2 @@\n same\n-old\n+new\n' })[0]!.lines).toEqual([' same', '-old', '+new'])
  })

  it('leaves nothing spinning when a turn is stopped', () => {
    const { codex, items } = watch()
    codex.item({ type: 'commandExecution', id: 'c1', command: 'npm test', status: 'inProgress', commandActions: [] }, false)
    codex.output('c1', 'running…')
    codex.delta('m1', 'text', 'half')
    codex.end(true)
    expect(items()).toMatchObject([{ status: 'stopped' }, { text: 'half', streaming: undefined }])
  })
})

describe('facts about the ChatGPT account', () => {
  const reply = { rateLimits: { limitId: 'codex', primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1_800_000_000 }, secondary: { usedPercent: 40, windowDurationMins: 10_080, resetsAt: 1_800_400_000 } }, rateLimitsByLimitId: { codex: { limitId: 'codex' }, extra: { limitId: 'extra', limitName: 'Fast model', primary: { usedPercent: 5, windowDurationMins: 60, resetsAt: null }, secondary: null } } }

  it('names both windows and any extra limit, and guesses nothing', () => {
    expect(limitsFromCodex(reply, 1).map((l) => [l.label, l.pct, l.resetsAt])).toEqual([['5-hour limit', 12, 1_800_000_000_000], ['Weekly limit', 40, 1_800_400_000_000], ['1 h limit · Fast model', 5, undefined]])
    expect(limitsFromCodex({ rateLimits: { primary: { usedPercent: null } } })).toEqual([])
    expect(limitsFromCodex({})).toEqual([])
  })

  it('lists models with their own effort levels', () => {
    const [first, ...rest] = modelsFromCodex({ data: [{ model: 'a', displayName: 'A', isDefault: true, supportedReasoningEfforts: [{ reasoningEffort: 'low' }, { reasoningEffort: 'ultra' }], defaultReasoningEffort: 'low' }, { model: 'b', hidden: true }] })
    expect(first).toMatchObject({ id: 'a', name: 'A', isDefault: true, defaultEffort: 'low', efforts: [{ id: 'low' }, { id: 'ultra' }] })
    expect(rest).toEqual([])
  })

  it('says what to do when the login or the limit is the problem', () => {
    expect(errorText({ message: 'x', codexErrorInfo: 'usageLimitExceeded' })).toContain('usage limit is reached')
    expect(errorText({ message: 'x', codexErrorInfo: 'unauthorized' })).toContain('codex login')
    expect(errorText(null)).toBeUndefined()
  })

  it('never skips approvals unless the mode says so', () => {
    expect(policyFor('default')).toMatchObject({ approvalPolicy: 'untrusted', sandbox: 'workspace-write' })
    expect(policyFor('plan').sandbox).toBe('read-only')
    expect(policyFor('auto').approvalsReviewer).toBe('auto_review')
    for (const mode of ['default', 'acceptEdits', 'plan', 'auto', 'dontAsk'] as const) expect(policyFor(mode).sandbox).not.toBe('danger-full-access')
  })
})

describe('handoff to the other provider', () => {
  const at = (n: number) => 1_000_000 + n
  const items: TimelineItem[] = [
    { type: 'user', id: 'u1', at: at(1), text: 'Build a clock' },
    { type: 'text', id: 'a1', at: at(2), text: 'Done with the face.' },
    { type: 'thinking', id: 't1', at: at(3), text: 'private reasoning' },
    { type: 'user', id: 'u2', at: at(4), text: 'Now the hands' },
    { type: 'text', id: 'a2', at: at(5), text: 'The hands move.', provider: 'codex' }
  ]
  const meta = { id: 'x', title: 'Clock', cwd: 'C:\\work\\clock', project: 'C:\\work\\clock', createdAt: 0, updatedAt: 0, provider: 'claude' as const }

  it('carries the messages, tasks and files, but no reasoning', () => {
    const draft = handoffText({ from: 'claude', to: 'codex', meta, items, todos: [{ id: '1', text: 'Alarm', status: 'pending' }], changes: [{ path: 'face.js', status: 'modified', added: 3, removed: 1 }], edited: ['C:\\work\\clock\\face.js', 'C:\\work\\clock\\hands.js'] })
    expect(draft.text).toContain('Build a clock')
    expect(draft.text).toContain('- [ ] Alarm')
    expect(draft.text).toContain('face.js (modified, +3 −1)')
    expect(draft.files).toEqual(['face.js', 'hands.js'])
    expect(draft.text).not.toContain('private reasoning')
    expect(draft.resumes).toBe(false)
  })

  it('tells a provider that comes back only what is new', () => {
    const draft = handoffText({ from: 'codex', to: 'claude', meta, items, todos: [], changes: [], edited: [], since: at(3) })
    expect(draft.text).toContain('Now the hands')
    expect(draft.text).not.toContain('Build a clock')
    expect(draft.resumes).toBe(true)
  })

  it('writes a readable export', () => {
    const text = toMarkdown(meta, items)
    expect(text).toContain('# Clock')
    expect(text).toMatch(/## You[\s\S]*Build a clock[\s\S]*## Claude[\s\S]*Done with the face[\s\S]*## ChatGPT[\s\S]*The hands move/)
  })
})

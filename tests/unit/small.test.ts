// Small pure parts of the main process, each on its own.
import { join } from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { data, dir, read, write } from './place.ts'
import { alwaysChoices, contextFrom, fieldsFrom, limitsFrom } from '../../src/main/engine/claude.ts'
import { MediaStore, fileResponse } from '../../src/main/services/media.ts'
import { extensionFor, looksLikeText, mediaTypeOf } from '../../src/main/services/media-types.ts'
import { readPullRequest } from '../../src/main/services/pull-requests.ts'
import { changesFromEdits, diffFromEdits, type Edit } from '../../src/main/services/session-changes.ts'
import { cleanTitle, projectOf } from '../../src/main/sessions/catalog.ts'
import { Locks } from '../../src/main/sessions/locks.ts'
import { pullRequestsIn } from '../../src/main/sessions/manager.ts'
import { OwnLog } from '../../src/main/sessions/own-log.ts'
import { exportName, handoffText, lastMessages, toMarkdown } from '../../src/main/sessions/writing.ts'
import { isQuiet } from '../../src/main/shell/notify.ts'
import { JsonStore } from '../../src/main/store.ts'
import { keyEvents } from '../../src/main/tools/keys.ts'
import { DEFAULT_SETTINGS } from '../../src/shared/defaults.ts'
import type { SessionMeta, TimelineItem, ToolItem } from '../../src/shared/types.ts'

vi.mock('electron', () => ({ shell: {}, Notification: class {}, powerMonitor: {}, safeStorage: {}, app: { getPath: () => '', getAppPath: () => '' }, BrowserWindow: class {}, dialog: {} }))

const NOW = Date.parse('2026-08-14T12:00:00Z')
const meta: SessionMeta = { id: 'one', title: 'Beds', cwd: 'D:\\garden', project: 'D:\\garden', createdAt: NOW, updatedAt: NOW, provider: 'claude' }
const user = (id: string, text: string, at = NOW, more: object = {}): TimelineItem => ({ type: 'user', id, at, text, ...more }) as TimelineItem
const text = (id: string, value: string, at = NOW, more: object = {}): TimelineItem => ({ type: 'text', id, at, text: value, ...more }) as TimelineItem
const tool = (id: string, name: string, input: Record<string, unknown>, more: object = {}): ToolItem => ({ type: 'tool', id, at: NOW, name, input, status: 'done', ...more }) as ToolItem

describe('quiet hours', () => {
  const at = (day: number, clock: string): Date => new Date(`2026-08-${String(16 + day).padStart(2, '0')}T${clock}:00`) // 16 August 2026 is a Sunday.
  const hours = (from: string, to: string, days = [0, 1, 2, 3, 4, 5, 6], on = true) => ({ ...DEFAULT_SETTINGS.quietHours, on, from, to, days })
  it('starts at the first minute and ends before the last', () => {
    expect(['11:59', '12:00', '13:59', '14:00'].map((c) => isQuiet(hours('12:00', '14:00'), at(1, c)))).toEqual([false, true, true, false])
  })
  it('runs over midnight and counts for the day it started on', () => {
    const friday = hours('22:00', '07:00', [5])
    expect([[5, '21:59'], [5, '22:00'], [6, '06:59'], [6, '07:00'], [6, '22:30'], [5, '03:00']].map(([d, c]) => isQuiet(friday, at(d as number, c as string)))).toEqual([false, true, true, false, false, false])
    expect(isQuiet(hours('22:00', '07:00', [6]), at(7, '03:00'))).toBe(true)
  })
  it('is off when it is off or no day is chosen', () => {
    expect(isQuiet(hours('00:00', '23:59', undefined, false), at(1, '12:00'))).toBe(false)
    expect(isQuiet(hours('00:00', '23:59', []), at(1, '12:00'))).toBe(false)
  })
})

describe('names', () => {
  it.each([
    ['Fix the **login** page', 'Fix the login page'], ['  a\n\n b  ', 'a b'], ['<command-message>x</command-message>Do it', 'Do it'], ['<system-reminder>hidden</system-reminder> Real', 'Real'], ['# Heading', 'Heading'], ['`code` and __bold__', 'code and bold'],
    ['a * b * c', 'a * b * c'], ['snake_case_name', 'snake_case_name'], ['x'.repeat(100), `${'x'.repeat(79)}…`], ['', '']
  ])('makes a title of %j', (source, title) => expect(cleanTitle(source)).toBe(title))

  it('finds the main checkout of a worktree', () => {
    expect(projectOf('D:\\garden\\.claude\\worktrees\\one\\src')).toBe('D:\\garden')
    expect(projectOf('D:\\garden\\.Claude\\Worktrees\\one')).toBe('D:\\garden')
    expect(projectOf('D:\\garden\\.claude')).toBe('D:\\garden\\.claude')
  })

  it.each([['What: "a/b"?', 'What a b'], ['..', '..'], ['', 'Chat'], ['???', 'Chat'], ['Žlutý kůň', 'Žlutý kůň']])('makes a file name of %j', (title, name) => {
    const made = exportName(title)
    expect(made).toBe(name)
    expect(made).not.toMatch(/[<>:"/\\|?*]/)
  })

  it('finds pull requests in the output of gh', () => {
    expect(pullRequestsIn('Creating pull request\nhttps://github.com/me/garden-planner/pull/12\n')).toEqual([{ url: 'https://github.com/me/garden-planner/pull/12', repo: 'me/garden-planner', number: 12 }])
    expect(pullRequestsIn('https://github.com/me/x/issues/3 and https://example.com/pull/4')).toEqual([])
  })
})

describe('keys for a page', () => {
  it.each([
    ['ctrl+shift+Enter', { key: 'Enter', keyCode: 13, modifiers: 10 }], ['a', { key: 'a', code: 'KeyA', text: 'a', modifiers: 0 }], ['shift+a', { key: 'A', text: 'A', modifiers: 8 }], ['ctrl+a', { key: 'a', modifiers: 2 }],
    ['+', { key: '+', text: '+' }], ['ctrl++', { key: '+', modifiers: 2 }], ['F5', { key: 'F5', keyCode: 116 }], ['é', { key: 'é', text: 'é' }], ['Space', { key: ' ', text: ' ' }], ['7', { code: 'Digit7', keyCode: 55 }]
  ])('%s', (combo, expected) => expect(keyEvents(combo)).toMatchObject(expected))
  it('writes nothing while Ctrl is held, and says when it does not know a key', () => {
    expect(keyEvents('ctrl+a')).not.toHaveProperty('text')
    expect(keyEvents('shift+1')).toMatchObject({ key: '!', code: 'Digit1', text: '!' })
    expect(keyEvents('shift+/')).toMatchObject({ key: '?', code: 'Slash', text: '?' })
    expect(() => keyEvents('ctrl+nonsense')).toThrow('no key "nonsense"')
  })
})

describe('what "Always allow" means', () => {
  const rule = { type: 'addRules', behavior: 'allow', destination: 'localSettings', rules: [{ toolName: 'Bash', ruleContent: 'npm test:*' }] } as never
  it('offers this project, this chat and all projects, with the exact rule', () => {
    const choices = alwaysChoices([rule])
    expect(choices.map((c) => c.option)).toEqual([
      { label: 'Always allow in this project', detail: 'Bash(npm test:*)' }, { label: 'Always allow in this chat', detail: 'Bash(npm test:*)' }, { label: 'Always allow in all projects', detail: 'Bash(npm test:*)' }
    ])
    expect(choices.map((c) => (c.updates[0] as { destination: string }).destination)).toEqual(['localSettings', 'session', 'userSettings'])
  })
  it('names folders and modes, and offers nothing without a suggestion', () => {
    expect(alwaysChoices([])).toEqual([])
    expect(alwaysChoices([{ type: 'addDirectories', directories: ['D:\\other'], destination: 'session' } as never])[0]!.option).toMatchObject({ label: 'Allow for this chat', detail: 'files in D:\\other' })
    expect(alwaysChoices([{ type: 'setMode', mode: 'acceptEdits', destination: 'session' } as never])[0]!.option.detail).toContain('Accept edits')
  })
})

describe('numbers from the CLI', () => {
  it('takes only the limits it knows', () => {
    const limits = limitsFrom({ unifiedWindows: { five_hour: { utilization: 0.27, resetsAt: NOW / 1000 }, seven_day: { utilization: null }, new_window: { utilization: 0.5 } } })
    expect(limits).toMatchObject([{ key: 'five_hour', pct: 27, resetsAt: NOW }])
    expect(limitsFrom({})).toEqual([])
  })
  it('reads the context in both spellings', () => {
    const one = contextFrom({ totalTokens: 50_000, rawMaxTokens: 200_000, model: 'opus', categories: [{ name: 'Memory files', tokens: 1200 }, { name: 'Free space', tokens: 150_000 }], memoryFiles: [{ path: 'CLAUDE.md', type: 'Project', tokens: 1200 }] })
    expect(one).toMatchObject({ used: 50_000, max: 200_000, percent: 25, model: 'opus', memoryFiles: [{ path: 'CLAUDE.md', type: 'Project', tokens: 1200 }] })
    expect(one.parts).toEqual([{ id: 'memory_files', name: 'Memory files', tokens: 1200, kind: 'used', items: [{ name: 'CLAUDE.md', detail: 'Project', tokens: 1200 }] }, { id: 'free_space', name: 'Free space', tokens: 150_000, kind: 'free' }])
    expect(contextFrom({ context_usage: { total_tokens: 10, raw_max_tokens: 100 } })).toMatchObject({ used: 10, max: 100, percent: 10 })
    expect(contextFrom({})).toMatchObject({ used: 0, max: 0, percent: 0, parts: [] })
  })
  it('makes a form of what an MCP server asks', () => {
    expect(fieldsFrom({ type: 'object', required: ['name'], properties: { name: { type: 'string', title: 'Name' }, count: { type: 'integer', default: 0 }, kind: { type: 'string', enum: ['a', 'b'] }, on: { type: 'boolean' } } })).toEqual([
      { name: 'name', type: 'string', title: 'Name', required: true }, { name: 'count', type: 'number', default: 0, required: false }, { name: 'kind', type: 'enum', options: ['a', 'b'], required: false }, { name: 'on', type: 'boolean', required: false }
    ])
    expect(fieldsFrom(undefined)).toEqual([])
  })
})

describe('pull requests', () => {
  it('sorts checks into passed, failed, skipped and running', () => {
    const pr = readPullRequest({
      number: 12, url: 'https://github.com/me/garden/pull/12', title: 'Beds', state: 'OPEN', isDraft: false, mergeable: 'CONFLICTING', reviewDecision: 'CHANGES_REQUESTED',
      statusCheckRollup: [{ name: 'test', workflowName: 'CI', status: 'COMPLETED', conclusion: 'FAILURE', detailsUrl: 'https://x' }, { name: 'lint', status: 'IN_PROGRESS', conclusion: '' }, { context: 'deploy', state: 'SUCCESS' }, { name: 'extra', status: 'COMPLETED', conclusion: 'SKIPPED' }, { name: 'slow', status: 'COMPLETED', conclusion: 'TIMED_OUT' }, { context: 'legacy', state: 'PENDING' }]
    }, NOW)
    expect(pr.checks.map((c) => [c.name, c.state])).toEqual([['CI / test', 'failure'], ['lint', 'pending'], ['deploy', 'success'], ['extra', 'skipped'], ['slow', 'failure'], ['legacy', 'pending']])
    expect(pr).toMatchObject({ state: 'open', repo: 'me/garden', mergeable: 'conflicting', review: 'changes requested', autoMerge: false, at: NOW })
  })
  it.each([[{ state: 'MERGED' }, 'merged'], [{ state: 'CLOSED' }, 'closed'], [{ state: 'OPEN', isDraft: true }, 'draft']])('%j is %s', (raw, state) => expect(readPullRequest({ url: '', ...raw }).state).toBe(state))
})

describe('changes without Git', () => {
  const edit = (path: string, lines: string[], created = false): Edit => ({ path, item: tool(path, 'Edit', { file_path: path }, { result: { patch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 1, lines }], ...(created ? { created } : {}) } }) })
  it('adds up the edits of each file', () => {
    const edits = [edit('D:\\garden\\src\\beds.ts', ['-a', '+b', '+c']), edit('D:\\garden\\new.txt', ['+x'], true), edit('D:\\garden\\src\\beds.ts', ['+d']), edit('E:\\other\\far.txt', ['+y'])]
    expect(changesFromEdits('D:\\garden', edits)).toEqual({
      source: 'session', added: 5, removed: 1,
      files: [{ path: 'E:/other/far.txt', status: 'modified', added: 1, removed: 0 }, { path: 'new.txt', status: 'added', added: 1, removed: 0 }, { path: 'src/beds.ts', status: 'modified', added: 3, removed: 1 }]
    })
    expect(diffFromEdits('D:\\garden', edits, 'src/beds.ts')).toMatchObject({ added: 3, removed: 1, hunks: [{}, {}] })
    expect(changesFromEdits('D:\\garden', [])).toMatchObject({ source: 'none', files: [] })
  })
})

describe('a chat as text', () => {
  const items = [user('1', 'Plan the beds', NOW), tool('2', 'Bash', { command: 'npm\n test' }, { status: 'error' }), tool('3', 'mcp__docs__search', { query: 'soil' }), text('4', 'Done.', NOW + 1000), text('5', 'From the other side', NOW + 2000, { provider: 'codex' })]
  it('exports Markdown and plain text', () => {
    const markdown = toMarkdown(meta, items)
    expect(markdown.startsWith('# Beds\n')).toBe(true)
    for (const part of ['Plan the beds', '- Bash — npm test (failed)', '- docs: search — soil', '2 tool calls', 'Done.', '## ChatGPT']) expect(markdown).toContain(part)
    const plain = toMarkdown(meta, items, true)
    expect(plain).not.toMatch(/^#|<details>/m)
    expect(plain).toContain('[2 tools]')
  })
  it('gives another chat only the last messages', () => {
    expect(lastMessages(items, 2)).toMatch(/^Claude \(.*\):\nDone\.\n\nChatGPT \(.*\):\nFrom the other side$/)
    expect(lastMessages([], 5)).toContain('no messages yet')
    expect(lastMessages([user('1', 'x'.repeat(50))], 5, 10)).toContain('xxxxxxxxxx […]')
  })
  it('writes a handoff with the goal, tasks, files and latest messages', () => {
    const many = Array.from({ length: 30 }, (_, i) => user(`u${i}`, `Request ${i}`, NOW + i))
    const draft = handoffText({ from: 'claude', to: 'codex', meta, items: many, todos: [{ text: 'Dig', status: 'completed' }, { text: 'Water', status: 'in_progress' }] as never, changes: [{ path: 'src/beds.ts', status: 'modified', added: 3, removed: 1 }], edited: ['D:\\garden\\src\\beds.ts', 'D:\\garden\\new.txt'] })
    expect(draft).toMatchObject({ to: 'codex', resumes: false, files: ['src/beds.ts', 'new.txt'] })
    for (const part of ['- Request 0', '- [x] Dig', '- [ ] Water (in progress)', 'src/beds.ts (modified, +3 −1)', '**User:** Request 29']) expect(draft.text).toContain(part)
    expect(draft.words).toBeGreaterThan(50)
  })
  it('tells a side that was here before only what is new, and never repeats an old handoff', () => {
    const draft = handoffText({ from: 'codex', to: 'claude', meta, items: [user('1', 'Old', NOW), user('2', 'Handoff text', NOW + 5, { from: { kind: 'handoff' } }), user('3', 'New', NOW + 10)], todos: [], changes: [], edited: [], since: NOW + 1 })
    expect(draft.resumes).toBe(true)
    expect(draft.text).toContain('New')
    expect(draft.text).not.toContain('**User:** Old')
    expect(draft.text).not.toContain('Handoff text')
  })
})

describe('files of the app', () => {
  it('keeps messages of ChatGPT chats, the newest version of each, and survives a cut line', async () => {
    const log = new OwnLog(join(data, 'chats'))
    await log.append('one', [user('1', 'a'), text('2', 'half')])
    await log.append('one', [text('2', 'whole')])
    write(join(data, 'chats', 'one.jsonl'), `${read(join(data, 'chats', 'one.jsonl'))}{"type":"text","id":"3","te`)
    expect((await log.read('one')).map((i) => (i as { text: string }).text)).toEqual(['a', 'whole'])
    await expect(log.read('../settings')).rejects.toThrow('Not a chat ID')
    await log.remove('one')
    expect(await log.read('one')).toEqual([])
  })

  it('goes back to the copy when a file is damaged', () => {
    const path = join(data, 'store.json')
    const store = new JsonStore(path, { list: [] as number[] })
    for (const n of [1, 2]) {
      store.update((s) => s.list.push(n))
      store.flush()
    }
    write(path, '{"list": [1,')
    const again = new JsonStore(path, { list: [] as number[] })
    expect(again.value.list).toEqual([1])
    expect(again.problem).toContain('store.json')
    write(`${path}.bak`, 'nonsense')
    expect(new JsonStore(path, { list: [9] }).value.list).toEqual([9])
  })

  it('sees which chats are open elsewhere, and leaves out its own', async () => {
    const locks = new Locks()
    const folder = join(process.env['CLAUDE_CONFIG_DIR']!, 'sessions')
    write(join(folder, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'one', entrypoint: 'claude-desktop' }))
    write(join(folder, `${process.ppid}.json`), JSON.stringify({ pid: process.ppid, sessionId: 'two', entrypoint: 'cli' }))
    write(join(folder, '4.json'), 'damaged')
    write(join(folder, `${process.pid}.key`), 'never read')
    expect((await locks.all()).map((l) => [l.sessionId, l.app]).sort()).toEqual([['one', 'the Claude app'], ['two', 'a terminal']])
    locks.own.add(process.pid)
    expect(await locks.holder('one')).toBeUndefined()
    expect((await locks.holder('two'))?.pid).toBe(process.ppid)
  })
})

describe('pictures and files for the window', () => {
  const file = write(join(dir, 'media', 'a b.txt'), '0123456789')
  it('sends a file whole or in pieces', async () => {
    expect(await (await fileResponse(file, null)).text()).toBe('0123456789')
    for (const [range, body, part] of [['bytes=2-4', '234', 'bytes 2-4/10'], ['bytes=7-', '789', 'bytes 7-9/10'], ['bytes=-3', '789', 'bytes 7-9/10'], ['bytes=5-99', '56789', 'bytes 5-9/10']] as const) {
      const response = await fileResponse(file, range)
      expect([response.status, await response.text(), response.headers.get('content-range')], range).toEqual([206, body, part])
    }
    expect((await fileResponse(file, 'bytes=10-')).status).toBe(416)
    expect((await fileResponse(join(dir, 'media'), null)).status).toBe(404)
  })
  it('gives out only what was shared, and nothing a page could run', async () => {
    const media = new MediaStore(join(data, 'shown'), async () => undefined)
    const address = media.share(file)
    const good = await media.respond(new Request(address))
    expect(await good.text()).toBe('0123456789')
    expect(good.headers.get('content-security-policy')).toContain("default-src 'none'")
    for (const other of ['sb-media://f/0000/a.txt', `sb-media://f/${encodeURIComponent(file)}`, 'sb-media://t/..%2F..%2Fsecret/0/0', 'sb-media://x/']) expect((await media.respond(new Request(other))).status, other).toBe(404)
  })
  it('keeps a pasted picture once', () => {
    const media = new MediaStore(join(data, 'kept'), async () => undefined)
    const path = media.save(Buffer.from('x'), 'image/png')
    expect(media.save(Buffer.from('x'), 'image/png')).toBe(path)
    expect(path.endsWith('.png')).toBe(true)
    expect(media.save(Buffer.from('x'), 'text/plain', '..\\..\\evil?.txt')).toContain(join(data, 'kept', 'media'))
  })
  it('knows types by name', () => {
    expect([mediaTypeOf('a.PNG'), mediaTypeOf('a'), extensionFor('image/jpeg'), extensionFor('x/y')]).toEqual(['image/png', 'application/octet-stream', 'jpg', 'bin'])
    expect(['a.ts', 'Dockerfile', '.eslintrc', 'a.md'].every(looksLikeText)).toBe(true)
    expect(looksLikeText('a.exe')).toBe(false)
  })
})

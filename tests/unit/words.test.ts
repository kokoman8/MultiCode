import { describe, expect, it } from 'vitest'
import type { PatchHunk, TimelineItem, ToolItem } from '../../src/shared/types.ts'
import { load } from './interface.ts'

const util = await load<{
  plural(n: number, one: string, many?: string): string
  tokens(n: number): string
  bytes(n: number): string
  seconds(ms: number): string
  when(at: number, now?: number): string
  baseName(path: string): string
  dirName(path: string): string
  relative(path: string, folder: string): string
  isAbsolute(path: string): boolean
  fuzzy(text: string, query: string): number | undefined
}>('lib/util.ts')
const open = await load<{ parseFileLink(href: string): { path: string; line?: number }; fileUrl(path: string): string; isPage(path: string): boolean }>('lib/open.ts')
const { linesOf } = await load<{ linesOf(hunk: PatchHunk): { kind: string; text: string; old?: number; now?: number; parts?: { text: string; hot: boolean }[] }[] }>('chat/Diff.tsx')
const words = await load<{
  look(tool: Partial<ToolItem>): { family: string; done: string; doing: string; file?: string; line?: number }
  describeGroup(tools: ToolItem[]): { text: string; added: number; removed: number; failed: number; running?: ToolItem }
  isMemory(path: string): boolean
  mcpName(name: string): { server: string; tool: string } | undefined
}>('chat/describe.ts')
interface Block {
  kind: 'item' | 'tools' | 'card' | 'tasks'
  id: string
  card?: string
  current?: boolean
  lastInTurn?: boolean
  tools?: ToolItem[]
}
const { blocksOf, outputsOf } = await load<{
  blocksOf(items: TimelineItem[], view: 'normal' | 'focus' | 'thinking' | 'verbose', running: boolean): Block[]
  outputsOf(items: TimelineItem[]): { name: string; path?: string; url?: string }[]
}>('chat/blocks.ts')

describe('numbers', () => {
  it('shortens tokens', () => expect([0, 999, 1000, 1550, 100_000, 322_700, 999_949, 999_950, 1_250_000].map(util.tokens)).toEqual(['0', '999', '1K', '1.6K', '100K', '322.7K', '999.9K', '1M', '1.3M']))
  it('shortens file sizes', () => expect([0, 1023, 1024, 1536, 150 * 1024, 5 * 1024 ** 2, 3 * 1024 ** 4].map(util.bytes)).toEqual(['0 B', '1023 B', '1 KB', '1.5 KB', '150 KB', '5 MB', '3072 GB']))
  it('shortens times', () => expect([-5, 400, 59_400, 60_000, 72_000, 3_600_000, 5_430_000].map(util.seconds)).toEqual(['0s', '0s', '59s', '1m 0s', '1m 12s', '1h 0m', '1h 30m']))
  it('counts in words', () => expect([util.plural(0, 'file'), util.plural(1, 'file'), util.plural(1234, 'memory', 'memories')]).toEqual(['0 files', '1 file', '1,234 memories']))
  it('names days', () => {
    const now = new Date(2026, 11, 30, 9, 0).getTime()
    expect(util.when(new Date(2026, 11, 30, 0, 5).getTime(), now)).toMatch(/\d/)
    expect(util.when(new Date(2026, 11, 29, 23, 0).getTime(), now)).toBe('Yesterday')
    expect(util.when(new Date(2026, 11, 26).getTime(), now)).toBe(new Date(2026, 11, 26).toLocaleDateString(undefined, { weekday: 'long' }))
    expect(util.when(new Date(2025, 11, 30).getTime(), now)).toContain('2025')
  })
})

describe('paths', () => {
  it('takes them apart, with either kind of slash', () => {
    expect(['C:\\work\\a.ts', '/srv/web/', 'a.ts', 'C:\\'].map(util.baseName)).toEqual(['a.ts', 'web', 'a.ts', 'C:'])
    expect(util.dirName('C:\\work\\src\\a.ts')).toBe('C:/work/src')
  })
  it('shortens a path only when it lies inside the folder', () => {
    expect(util.relative('C:\\Work\\Garden\\src\\a.ts', 'c:/work/garden/')).toBe('src/a.ts')
    expect(util.relative('C:\\work\\garden-old\\a.ts', 'C:\\work\\garden')).toBe('C:/work/garden-old/a.ts')
    expect(util.relative('src/a.ts', '')).toBe('src/a.ts')
  })
  it('knows absolute paths', () => {
    expect(['C:\\a', 'd:/a', '\\\\server\\share', '/etc'].every(util.isAbsolute)).toBe(true)
    expect(['a', './a', 'C:a', '..\\a'].some(util.isAbsolute)).toBe(false)
  })
  it('reads links to files', () => {
    expect(open.parseFileLink('src/app.ts:12:3')).toEqual({ path: 'src/app.ts', line: 12 })
    expect(open.parseFileLink('src/app.ts#L12-L20')).toEqual({ path: 'src/app.ts', line: 12 })
    expect(open.parseFileLink('C:\\work\\a.ts:7')).toEqual({ path: 'C:\\work\\a.ts', line: 7 })
    expect(open.parseFileLink('C:\\work\\a.ts')).toEqual({ path: 'C:\\work\\a.ts' })
    expect(open.parseFileLink('file:///C:/my%20work/a%23b.ts')).toEqual({ path: 'C:/my work/a#b.ts' })
    expect(open.parseFileLink('100%.txt')).toEqual({ path: '100%.txt' })
    expect(open.parseFileLink('src/app.ts:12-20')).toEqual({ path: 'src/app.ts', line: 12 })
  })
  it('writes addresses that lead back to the same file', () => {
    for (const path of ['C:/my work/a#b?.html', 'D:/ž/100%.pdf', 'C:/a+b&c/x.html']) expect(open.parseFileLink(open.fileUrl(path)).path).toBe(path)
    expect(open.fileUrl('C:\\a b\\c.html')).toBe('file:///C:/a%20b/c.html')
    expect([open.isPage('a.HTML'), open.isPage('report.pdf'), open.isPage('html.ts')]).toEqual([true, true, false])
  })
})

describe('search as I type', () => {
  const best = (query: string, ...texts: string[]): string | undefined => texts.map((t) => [t, util.fuzzy(t, query)] as const).filter((x) => x[1] !== undefined).sort((a, b) => b[1]! - a[1]!)[0]?.[0]
  it('puts whole words before parts, and parts before scattered letters', () => {
    expect(best('plan', 'explanation', 'garden plan', 'p l a n')).toBe('garden plan')
    expect(best('beds', 'b e d s', 'raised beds')).toBe('raised beds')
    expect(best('opus', 'Sonnet 5.6', 'Opus 5.6', 'Opus 5.6 with a long name')).toBe('Opus 5.6')
  })
  it('finds nothing where a letter is missing, and everything without a query', () => {
    expect(util.fuzzy('garden', 'gx')).toBeUndefined()
    expect(util.fuzzy('garden', '')).toBe(0)
  })
})

describe('lines of a diff', () => {
  const lines = (...text: string[]): ReturnType<typeof linesOf> => linesOf({ oldStart: 10, oldLines: 3, newStart: 20, newLines: 3, lines: text })
  it('numbers both sides', () => {
    expect(lines(' a', '-b', '+c', '+d', ' e').map((l) => [l.kind, l.old, l.now])).toEqual([[' ', 10, 20], ['-', 11, undefined], ['+', undefined, 21], ['+', undefined, 22], [' ', 12, 23]])
  })
  it('shows which words changed when a line was replaced by a similar one', () => {
    const [old, now] = lines('-const depth = 30', '+const depth = 45')
    expect(old!.parts?.filter((p) => p.hot).map((p) => p.text)).toEqual(['30'])
    expect(now!.parts?.filter((p) => p.hot).map((p) => p.text)).toEqual(['45'])
    for (const l of [old!, now!]) expect(l.parts!.map((p) => p.text).join('')).toBe(l.text)
  })
  it('does not compare lines that have nothing in common', () => expect(lines('-alpha beta', '+const x = 1')[0]!.parts).toBeUndefined())
  it('keeps the note about a missing line end, and empty lines', () => {
    expect(lines('-a', '\\ No newline at end of file', '+a')[1]).toMatchObject({ kind: '\\', text: 'No newline at end of file' })
    expect(lines('', ' x').map((l) => [l.kind, l.text, l.old])).toEqual([[' ', '', 10], [' ', 'x', 11]])
  })
})

let n = 0
const tool = (name: string, input: Record<string, unknown> = {}, more: Partial<ToolItem> = {}): ToolItem => ({ type: 'tool', id: `t${++n}`, at: n, name, input, status: 'done', ...more }) as ToolItem
const say = (text: string, more: object = {}): TimelineItem => ({ type: 'text', id: `a${++n}`, at: n, text, ...more }) as TimelineItem
const ask = (text: string, more: object = {}): TimelineItem => ({ type: 'user', id: `u${++n}`, at: n, text, ...more }) as TimelineItem

describe('words for tool calls', () => {
  it('names the file, the command or the page', () => {
    expect(words.look(tool('Read', { file_path: 'C:\\w\\a.ts', offset: 40 }))).toMatchObject({ done: 'Read a.ts', doing: 'Reading a.ts', line: 40 })
    expect(words.look(tool('Write', { file_path: 'a.ts' }, { result: { text: '', created: true } })).done).toBe('Created a.ts')
    expect(words.look(tool('Write', { file_path: 'a.ts' })).done).toBe('Edited a.ts')
    expect(words.look(tool('Bash', { command: 'npm test\nnpm run build' })).done).toBe('npm test…')
    expect(words.look(tool('Bash', { command: 'npm test', description: 'Run the tests' })).done).toBe('Run the tests')
    expect(words.look(tool('WebFetch', { url: 'https://www.example.com/a' })).done).toBe('Read example.com')
  })
  it('recognises memory', () => {
    expect(words.isMemory('C:\\Users\\me\\.claude\\projects\\C--w\\memory\\garden-soil.md')).toBe(true)
    expect(words.isMemory('C:/w/CLAUDE.md')).toBe(true)
    expect(words.isMemory('C:/w/docs/memory/notes.md')).toBe(false)
    expect(words.look(tool('Read', { file_path: 'C:/u/.claude/projects/x/memory/garden-soil.md' }))).toMatchObject({ family: 'recall', done: 'Recalled garden soil' })
  })
  it('takes apart the names of MCP tools, and has words for tools it does not know', () => {
    expect(words.mcpName('mcp__my_docs__find_page')).toEqual({ server: 'my_docs', tool: 'find_page' })
    expect(words.look(tool('mcp__my_docs__find_page')).done).toBe('my docs: find page')
    expect(words.look(tool('SomethingNew')).done).toBe('Something New')
    for (const name of ['', 'mcp__', 'mcp__a__', 'mcp__switchboard__nope']) expect(() => words.look(tool(name))).not.toThrow()
  })
  it('sums up a group in one line', () => {
    const patch = { text: '', patch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ['-a', '+b', '+c'] }] }
    const g = words.describeGroup([tool('Read', { file_path: 'a.ts' }), tool('Read', { file_path: 'A.TS' }), tool('Read', { file_path: 'b.ts' }), tool('Edit', { file_path: 'a.ts' }, { result: patch }), tool('Bash', { command: 'x' }), tool('Bash', { command: 'y' }, { status: 'error' })])
    expect(g).toMatchObject({ text: 'Read 2 files, edited a.ts, ran 2 commands', added: 2, removed: 1, failed: 1 })
  })
  it.each([
    ['browser_scroll', {}], ['browser_wait', {}], ['browser_fill', {}], ['browser_eval', {}], ['browser_resize', {}], ['browser_navigate', { url: 'https://example.com' }], ['browser_click', {}],
    ['send_message', {}], ['rename_chat', {}], ['archive_chat', {}], ['open_chat', {}], ['read_terminal', {}]
  ])('writes %s small in the middle of a line', (name, input) => {
    const { text } = words.describeGroup([tool('Read', { file_path: 'a.ts' }), tool(`mcp__switchboard__${name}`, input)])
    expect(text).toMatch(/^Read a\.ts, [a-z]/)
  })
  it('keeps the capitals of names', () => {
    expect(words.describeGroup([tool('Read', { file_path: 'a.ts' }), tool('mcp__GitHub__list_issues')]).text).toBe('Read a.ts, GitHub: list issues')
  })
})

describe('what a chat draws', () => {
  const kinds = (blocks: Block[]): string[] => blocks.map((b) => (b.kind === 'card' ? `card:${b.card}` : b.kind))
  it('folds calls between two texts together, and shows questions and plans as cards', () => {
    const items = [ask('go'), tool('Read'), tool('Grep'), say('Found it.'), tool('Edit'), tool('AskUserQuestion'), tool('Bash'), tool('ExitPlanMode'), say('Done.')]
    const blocks = blocksOf(items, 'normal', false)
    expect(kinds(blocks)).toEqual(['item', 'tools', 'item', 'tools', 'card:question', 'tools', 'card:plan', 'item'])
    expect(blocks[1]!.tools).toHaveLength(2)
  })
  it('marks the last answer of each turn', () => {
    const items = [ask('one'), say('a'), say('b'), ask('two'), say('c'), tool('Read')]
    expect(blocksOf(items, 'normal', false).filter((b) => b.lastInTurn).map((b) => b.id)).toEqual([items[2]!.id, items[4]!.id])
  })
  it('shows reasoning only when I want it', () => {
    const items = [ask('go'), { type: 'thinking', id: 'th', at: 1, text: 'Hm.' } as TimelineItem, say('Yes.')]
    expect(kinds(blocksOf(items, 'normal', false))).toEqual(['item', 'item'])
    expect(kinds(blocksOf(items, 'thinking', false))).toEqual(['item', 'item', 'item'])
    expect(kinds(blocksOf(items, 'focus', false))).toEqual(['item', 'item'])
  })
  it('keeps suggestions for the end of the turn', () => {
    const next = tool('mcp__switchboard__suggest_next')
    const items = [ask('go'), next, say('Done.')]
    expect(kinds(blocksOf(items, 'normal', true))).toEqual(['item', 'item'])
    const [, , card] = blocksOf(items, 'normal', false)
    expect(card).toMatchObject({ card: 'next', current: true })
    const later = blocksOf([...items, ask('more')], 'normal', false)
    expect(later.find((b) => b.card === 'next')).toMatchObject({ current: false })
    expect(kinds(later)).toEqual(['item', 'item', 'card:next', 'item'])
  })
  it('does not end a turn for a queued message or the report of a background task', () => {
    const items = [ask('go'), say('a'), ask('wait', { queued: true }), ask('report', { from: { kind: 'task' } }), say('b')]
    expect(blocksOf(items, 'normal', false).filter((b) => b.lastInTurn)).toHaveLength(1)
    // While it runs, no remark on the way counts as the answer.
    expect(blocksOf(items, 'normal', true).filter((b) => b.lastInTurn)).toHaveLength(0)
  })
  it('draws every message once', () => {
    const items = [ask('go'), tool('TodoWrite'), tool('Agent'), tool('mcp__switchboard__suggest_task'), tool('mcp__switchboard__suggest_task'), tool('Read'), say('x'), tool('SendUserFile', {}, { status: 'error' })]
    const ids = blocksOf(items, 'normal', false).map((b) => b.id)
    expect(new Set(ids).size).toBe(ids.length)
    expect(kinds(blocksOf(items, 'normal', false))).toEqual(['item', 'card:agent', 'tools', 'item', 'tools', 'card:todos', 'tasks'])
  })
  it('lists the files and pages a chat made, newest first and each once', () => {
    const file = (path: string): ToolItem => tool('mcp__switchboard__send_file', {}, { result: { text: '', files: [{ path, name: path }] } })
    expect(outputsOf([file('a.pdf'), file('b.pdf'), file('A.pdf'), tool('Artifact', {}, { result: { text: '', links: [{ title: 'Plan', url: 'https://example.com/1' }] } })]).map((o) => o.name)).toEqual(['Plan', 'b.pdf', 'A.pdf'])
  })
})

import { describe, expect, it } from 'vitest'
import type { Group, SessionRow } from '../../src/shared/types.ts'
import { load } from './interface.ts'

interface Node {
  row: SessionRow
  children: Node[]
}
interface Section {
  id: string
  name: string
  kind: string
  collapsed: boolean
  nodes: Node[]
  more: number
  folder?: string
}
interface Options {
  by: 'group' | 'project' | 'date' | 'none'
  sort: 'recent' | 'created' | 'title'
  show: 'all' | 'waiting' | 'running' | 'unread'
  provider: 'all' | 'claude' | 'codex'
  archived: boolean
  project?: string
}
const { sectionsOf, nest, flat, DEFAULT_LIST } = await load<{
  sectionsOf(rows: SessionRow[], groups: Group[], options: Options, closed: Record<string, boolean>, now?: number): Section[]
  nest(rows: SessionRow[], sort: Options['sort']): Node[]
  flat(sections: Section[], closed?: Record<string, boolean>): string[]
  DEFAULT_LIST: Options
}>('shell/list.ts')

const NOW = new Date(2026, 11, 30, 15, 0).getTime()
const HOUR = 3_600_000
const row = (id: string, more: Partial<SessionRow> = {}): SessionRow => ({ id, title: id, cwd: 'C:\\work\\garden', project: 'C:\\work\\garden', provider: 'claude', createdAt: NOW - 9 * HOUR, updatedAt: NOW - HOUR, status: 'idle', ...more }) as SessionRow
const sections = (rows: SessionRow[], options: Partial<Options> = {}, groups: Group[] = [], closed: Record<string, boolean> = {}): Section[] => sectionsOf(rows, groups, { ...DEFAULT_LIST, ...options }, closed, NOW)
/** "Name: a, b(c)" with the chats below another one in brackets. */
const draw = (list: Section[]): string[] => {
  const nodes = (n: Node[]): string => n.map((x) => x.row.id + (x.children.length ? `(${nodes(x.children)})` : '')).join(', ')
  return list.map((s) => `${s.name}: ${nodes(s.nodes)}`.trim())
}
/** Every chat that is shown somewhere, with the ones below others. */
const all = (list: Section[]): string[] => {
  const walk = (n: Node[]): string[] => n.flatMap((x) => [x.row.id, ...walk(x.children)])
  return list.flatMap((s) => walk(s.nodes)).sort()
}

describe('the sidebar list', () => {
  const groups: Group[] = [{ id: 'g1', name: 'Outdoors' }, { id: 'g2', name: 'Empty' }]

  it('shows pinned chats first, then my groups in their order, then the rest', () => {
    const list = sections([row('loose'), row('beds', { group: 'g1' }), row('star', { pinned: true, group: 'g1' })], {}, groups)
    expect(draw(list)).toEqual(['Pinned: star', 'Outdoors: beds', 'Empty:', 'Recents: loose'])
    expect(list.map((s) => s.kind)).toEqual(['pinned', 'group', 'group', 'recents'])
  })

  it('keeps chats of a deleted group in sight', () => {
    expect(draw(sections([row('a', { group: 'gone' })], {}, groups))).toContain('Recents: a')
  })

  it('leaves empty groups out while a filter is on', () => {
    expect(draw(sections([row('a', { group: 'g1', unread: true }), row('b', { group: 'g1' })], { show: 'unread' }, groups))).toEqual(['Outdoors: a'])
  })

  it('filters by what a chat is doing, by model and by project', () => {
    const rows = [row('waits', { status: 'waiting' }), row('runs', { status: 'running' }), row('starts', { status: 'starting' }), row('new', { unread: true }), row('gpt', { provider: 'codex' }), row('other', { project: 'D:/Other' })]
    expect(all(sections(rows, { show: 'waiting' }))).toEqual(['waits'])
    expect(all(sections(rows, { show: 'running' }))).toEqual(['runs', 'starts'])
    expect(all(sections(rows, { show: 'unread' }))).toEqual(['new'])
    expect(all(sections(rows, { provider: 'codex' }))).toEqual(['gpt'])
    expect(all(sections(rows, { project: 'd:\\other' }))).toEqual(['other'])
  })

  it('sorts by last message, start or name', () => {
    const rows = [row('Chat 10', { updatedAt: 3, createdAt: 1 }), row('chat 2', { updatedAt: 1, createdAt: 3 }), row('Apple', { updatedAt: 2, createdAt: 2 })]
    const order = (sort: Options['sort']): string => draw(sections(rows, { by: 'none', sort }))[0]!
    expect(order('recent')).toBe('All chats: Chat 10, Apple, chat 2')
    expect(order('created')).toBe('All chats: chat 2, Apple, Chat 10')
    expect(order('title')).toBe('All chats: Apple, chat 2, Chat 10')
  })

  it('groups by project whatever the slashes look like, newest first', () => {
    const list = sections([row('a', { updatedAt: 1 }), row('b', { project: 'c:/WORK/garden', updatedAt: 2 }), row('c', { project: 'D:\\weather', updatedAt: 9 }), row('s', { scratch: true, project: 'C:\\x\\1', updatedAt: 5 }), row('s2', { scratch: true, project: 'C:\\x\\2', updatedAt: 4 })], { by: 'project' })
    expect(draw(list)).toEqual(['weather: c', 'Scratch: s, s2', 'garden: b, a'])
    expect(list[0]).toMatchObject({ kind: 'project', folder: 'D:\\weather' })
    expect(list[1]!.folder).toBeUndefined()
  })

  it('groups by day', () => {
    const at = (day: number, hour = 12): number => new Date(2026, 11, day, hour).getTime()
    const rows = [row('now', { updatedAt: NOW }), row('morning', { updatedAt: at(30, 0) }), row('late', { updatedAt: at(29, 23) }), row('week', { updatedAt: at(24, 0) }), row('month', { updatedAt: at(23, 23) }), row('month2', { updatedAt: at(1, 0) }), row('old', { updatedAt: new Date(2026, 10, 30, 23).getTime() })]
    expect(draw(sections(rows, { by: 'date' }))).toEqual(['Today: now, morning', 'Yesterday: late', 'Previous 7 days: week', 'Previous 30 days: month, month2', 'Older: old'])
    expect(draw(sections([row('a', { createdAt: at(29), updatedAt: NOW })], { by: 'date', sort: 'created' }))).toEqual(['Yesterday: a'])
  })

  it('shows the newest 40 and says how many more there are', () => {
    const many = Array.from({ length: 130 }, (_, n) => row(`c${n}`, { updatedAt: NOW - n }))
    const [recents] = sections(many)
    expect([recents!.nodes.length, recents!.more, recents!.nodes[0]!.row.id]).toEqual([40, 90, 'c0'])
    expect(sections(many, { by: 'none' })[0]!.more).toBe(10)
    expect(sections(many, { by: 'project' })[0]!.more).toBe(0)
  })

  it('shows archived chats only when asked, in a section of their own', () => {
    const rows = [row('a'), row('old', { archived: true, pinned: true, group: 'g1' })]
    expect(all(sections(rows))).toEqual(['a'])
    expect(draw(sections(rows, { archived: true }))).toEqual(['Recents: a', 'Archived: old'])
  })

  it('remembers closed sections', () => {
    const list = sections([row('a'), row('b', { pinned: true }), row('c', { group: 'g1' })], {}, [{ id: 'g1', name: 'Outdoors', collapsed: true }], { recents: true })
    expect(list.map((s) => [s.name, s.collapsed])).toEqual([['Pinned', false], ['Outdoors', true], ['Recents', true]])
    expect(flat(list)).toEqual(['b'])
  })
})

describe('chats below the chat they came from', () => {
  it('nests them, also over several steps', () => {
    expect(draw(sections([row('a', { updatedAt: 9 }), row('b', { parentId: 'a', updatedAt: 2 }), row('c', { parentId: 'b' }), row('d', { parentId: 'a', updatedAt: 3 })]))).toEqual(['Recents: a(d, b(c))'])
  })

  it('shows a chat at the top when its parent is somewhere else', () => {
    expect(draw(sections([row('a', { pinned: true }), row('b', { parentId: 'a' }), row('c', { parentId: 'gone' })]))).toEqual(['Pinned: a', 'Recents: b, c'])
  })

  it('never loses a chat to a loop', () => {
    const loop = [row('a', { parentId: 'b' }), row('b', { parentId: 'a' }), row('c', { parentId: 'b' }), row('self', { parentId: 'self' })]
    expect(all(sections(loop))).toEqual(['a', 'b', 'c', 'self'])
    expect(nest(loop, 'recent')).toHaveLength(3)
  })

  it('goes through them in the order they are seen, without the folded ones', () => {
    const list = sections([row('a', { updatedAt: 9 }), row('b', { parentId: 'a' }), row('c', { updatedAt: 1 })])
    expect(flat(list)).toEqual(['a', 'b', 'c'])
    expect(flat(list, { a: true })).toEqual(['a', 'c'])
  })
})

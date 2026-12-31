// Sorts chats into the sections of the sidebar. Pure, so it can be tested alone.
import type { Group, SessionRow } from '../../shared/types.ts'
import { baseName, slashes } from '../lib/util.ts'

export interface ListOptions {
  by: 'group' | 'project' | 'date' | 'none'
  sort: 'recent' | 'created' | 'title'
  show: 'all' | 'waiting' | 'running' | 'unread'
  provider: 'all' | 'claude' | 'codex'
  archived: boolean
  project?: string
}
export const DEFAULT_LIST: ListOptions = { by: 'group', sort: 'recent', show: 'all', provider: 'all', archived: false }

export interface Node {
  row: SessionRow
  children: Node[]
}
export interface Section {
  id: string
  name: string
  kind: 'pinned' | 'group' | 'project' | 'date' | 'recents' | 'archived'
  collapsed: boolean
  nodes: Node[]
  /** Chats not shown because the section is long. */
  more: number
  folder?: string
}

export const isWaiting = (r: SessionRow): boolean => r.status === 'waiting'

const compare: Record<ListOptions['sort'], (a: SessionRow, b: SessionRow) => number> = {
  recent: (a, b) => b.updatedAt - a.updatedAt,
  created: (a, b) => b.createdAt - a.createdAt,
  title: (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
}

const dayName = (at: number, now: number): [id: string, name: string] => {
  const start = new Date(now).setHours(0, 0, 0, 0)
  if (at >= start) return ['today', 'Today']
  if (at >= start - 86_400_000) return ['yesterday', 'Yesterday']
  if (at >= start - 6 * 86_400_000) return ['week', 'Previous 7 days']
  if (at >= start - 29 * 86_400_000) return ['month', 'Previous 30 days']
  return ['older', 'Older']
}

/** Chats under the chat they came from, when both are in the same list. */
export function nest(rows: SessionRow[], sort: ListOptions['sort']): Node[] {
  const nodes = new Map(rows.map((row) => [row.id, { row, children: [] as Node[] }]))
  const top: Node[] = []
  for (const node of nodes.values()) {
    const parent = node.row.parentId ? nodes.get(node.row.parentId) : undefined
    // A loop in old data must not hide both chats.
    let up = parent
    let loop = false
    for (let n = 0; up && n < 50; n++) {
      if (up === node) loop = true
      up = up.row.parentId ? nodes.get(up.row.parentId) : undefined
    }
    if (parent && !loop) parent.children.push(node)
    else top.push(node)
  }
  const order = (list: Node[]): Node[] => {
    for (const node of list) order(node.children)
    return list.sort((a, b) => compare[sort](a.row, b.row))
  }
  return order(top)
}

const RECENTS = 40

export function sectionsOf(rows: SessionRow[], groups: Group[], options: ListOptions, closed: Record<string, boolean>, now = Date.now()): Section[] {
  const matches = (r: SessionRow): boolean =>
    (options.show === 'all' || (options.show === 'waiting' ? isWaiting(r) : options.show === 'running' ? r.status === 'running' || r.status === 'starting' : r.unread === true)) &&
    (options.provider === 'all' || r.provider === options.provider) && (!options.project || slashes(r.project).toLowerCase() === slashes(options.project).toLowerCase())
  const live = rows.filter((r) => !r.archived && matches(r))
  const section = (id: string, name: string, kind: Section['kind'], list: SessionRow[], collapsed = closed[id] === true, limit = Infinity): Section => {
    const nodes = nest(list, options.sort)
    return { id, name, kind, collapsed, nodes: nodes.slice(0, limit), more: Math.max(0, nodes.length - limit) }
  }
  const sections: Section[] = []
  const pinned = live.filter((r) => r.pinned)
  if (pinned.length) sections.push(section('pinned', 'Pinned', 'pinned', pinned))
  const rest = live.filter((r) => !r.pinned)

  if (options.by === 'group') {
    const known = new Set(groups.map((g) => g.id))
    for (const group of groups) {
      const list = rest.filter((r) => r.group === group.id)
      if (list.length || options.show === 'all') sections.push(section(group.id, group.name, 'group', list, group.collapsed === true))
    }
    const loose = rest.filter((r) => !r.group || !known.has(r.group))
    if (loose.length) sections.push(section('recents', 'Recents', 'recents', loose, undefined, RECENTS))
  } else if (options.by === 'project') {
    const folders = new Map<string, SessionRow[]>()
    for (const r of rest) {
      const key = r.scratch ? 'scratch' : slashes(r.project).toLowerCase()
      folders.set(key, [...(folders.get(key) ?? []), r])
    }
    const newest = (list: SessionRow[]): number => Math.max(...list.map((r) => r.updatedAt))
    for (const [key, list] of [...folders].sort((a, b) => (options.sort === 'title' ? a[0].localeCompare(b[0]) : newest(b[1]) - newest(a[1])))) {
      sections.push({ ...section(`project:${key}`, key === 'scratch' ? 'Scratch' : baseName(list[0]!.project), 'project', list), ...(key === 'scratch' ? {} : { folder: list[0]!.project }) })
    }
  } else if (options.by === 'date') {
    const days = new Map<string, { name: string; list: SessionRow[] }>()
    for (const r of [...rest].sort((a, b) => b.updatedAt - a.updatedAt)) {
      const [id, name] = dayName(options.sort === 'created' ? r.createdAt : r.updatedAt, now)
      const day = days.get(id) ?? { name, list: [] }
      day.list.push(r)
      days.set(id, day)
    }
    for (const [id, { name, list }] of days) sections.push(section(`date:${id}`, name, 'date', list))
  } else if (rest.length) sections.push(section('recents', 'All chats', 'recents', rest, undefined, RECENTS * 3))

  if (options.archived) {
    const archived = rows.filter((r) => r.archived && matches(r))
    if (archived.length) sections.push(section('archived', 'Archived', 'archived', archived, undefined, RECENTS))
  }
  return sections
}

/** Order of all visible chats, for going to the next and previous one. */
export const flat = (sections: Section[], closedParents: Record<string, boolean> = {}): string[] => {
  const walk = (nodes: Node[]): string[] => nodes.flatMap((n) => [n.row.id, ...(closedParents[n.row.id] ? [] : walk(n.children))])
  return sections.filter((s) => !s.collapsed).flatMap((s) => walk(s.nodes))
}

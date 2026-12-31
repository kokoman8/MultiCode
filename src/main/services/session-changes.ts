// The Changes pane for folders without Git: the edits Claude made in this chat.
import { relative } from 'node:path'
import type { DiffResult } from '../../shared/ipc.ts'
import type { ChangedFile, ChangesInfo, ToolItem } from '../../shared/types.ts'

export type Edit = { path: string; item: ToolItem }

const nameIn = (cwd: string, path: string): string => {
  const short = relative(cwd, path)
  return short && !short.startsWith('..') && !/^[a-z]:/i.test(short) ? short.replaceAll('\\', '/') : path.replaceAll('\\', '/')
}

const count = (item: ToolItem): { added: number; removed: number } => {
  const lines = (item.result?.patch ?? []).flatMap((h) => h.lines)
  return { added: lines.filter((l) => l.startsWith('+')).length, removed: lines.filter((l) => l.startsWith('-')).length }
}

export function changesFromEdits(cwd: string, edits: Edit[]): ChangesInfo {
  const files = new Map<string, ChangedFile>()
  for (const { path, item } of edits) {
    const name = nameIn(cwd, path)
    const known = files.get(name) ?? { path: name, status: item.result?.created ? 'added' : 'modified', added: 0, removed: 0 }
    const { added, removed } = count(item)
    files.set(name, { ...known, added: known.added + added, removed: known.removed + removed })
  }
  const list = [...files.values()].sort((a, b) => a.path.localeCompare(b.path))
  return { source: list.length ? 'session' : 'none', files: list, added: list.reduce((n, f) => n + f.added, 0), removed: list.reduce((n, f) => n + f.removed, 0) }
}

export function diffFromEdits(cwd: string, edits: Edit[], path: string): DiffResult {
  const mine = edits.filter((e) => nameIn(cwd, e.path) === path)
  const totals = mine.map((e) => count(e.item))
  return { hunks: mine.flatMap((e) => e.item.result?.patch ?? []), added: totals.reduce((n, t) => n + t.added, 0), removed: totals.reduce((n, t) => n + t.removed, 0) }
}

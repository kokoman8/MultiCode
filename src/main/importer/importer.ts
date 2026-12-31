// "Import from Claude": copies names, groups, pins and settings of chats into
// MultiCode's own list. The conversations stay where they are and are only
// read; the first new message in MultiCode continues a copy.
import { cp, mkdir, readdir, stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import type { ImportCandidate, ImportPreview, ImportResult, PermissionMode } from '../../shared/types.ts'
import type { Catalog, Entry, ImportedValues } from '../sessions/catalog.ts'
import { cleanTitle, projectOf } from '../sessions/catalog.ts'
import type { Locks } from '../sessions/locks.ts'
import { projectsDir } from '../paths.ts'
import { originalFolders, readOriginal, type OriginalApp, type OriginalChat } from './originals.ts'

const MODES = new Set<PermissionMode>(['default', 'acceptEdits', 'plan', 'auto', 'bypassPermissions', 'dontAsk'])

const isScratch = (cwd: string): boolean => /[\\/]scratch-workspaces[\\/]/i.test(cwd)

async function measure(folder: string): Promise<{ files: number; bytes: number }> {
  let files = 0
  let bytes = 0
  const visit = async (dir: string): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) await visit(path)
      else if (entry.isFile()) {
        files++
        bytes += (await stat(path).catch(() => undefined))?.size ?? 0
      }
    }
  }
  await visit(folder)
  return { files, bytes }
}

export class Importer {
  private readonly catalog: Catalog
  private readonly locks: Locks
  private readonly allowBypass: () => boolean

  constructor(catalog: Catalog, locks: Locks, allowBypass: () => boolean) {
    this.catalog = catalog
    this.locks = locks
    this.allowBypass = allowBypass
  }

  private async sources(): Promise<OriginalApp[]> {
    return Promise.all((await originalFolders()).map(readOriginal))
  }

  /** One conversation can be listed by two profiles; the newest record counts. */
  private newest(apps: OriginalApp[]): OriginalChat[] {
    const byId = new Map<string, OriginalChat>()
    for (const chat of apps.flatMap((a) => a.chats)) {
      const known = byId.get(chat.cliId)
      if (!known || known.updatedAt < chat.updatedAt) byId.set(chat.cliId, chat)
    }
    return [...byId.values()].sort((a, b) => b.updatedAt - a.updatedAt)
  }

  async preview(): Promise<ImportPreview> {
    const [apps, open] = await Promise.all([this.sources(), this.locks.all(), this.catalog.refresh()])
    const running = new Set(open.map((l) => l.sessionId))
    const candidates = await Promise.all(
      this.newest(apps).map(async (chat): Promise<ImportCandidate> => {
        const transcript = await this.catalog.findFile(chat.cliId)
        const scratch = isScratch(chat.cwd)
        const size = scratch ? await measure(chat.cwd) : undefined
        return {
          id: chat.cliId, title: chat.title || cleanTitle(this.catalog.cliInfo(chat.cliId)?.summary ?? '') || 'Untitled chat', folder: chat.cwd,
          project: scratch ? 'Without a project' : basename(projectOf(chat.cwd)), pinned: chat.starred, archived: chat.archived, updatedAt: chat.updatedAt,
          ...(chat.parentId ? { forked: true } : {}), ...(chat.prs?.length ? { prCount: chat.prs.length } : {}),
          scratch, open: running.has(chat.cliId), already: this.catalog.get(chat.cliId)?.imported !== undefined,
          ...(chat.group ? { groupName: chat.group.name } : {}), ...(chat.model ? { model: chat.model } : {}), ...(chat.mode ? { mode: chat.mode } : {}),
          ...(size?.files ? { scratchFiles: { path: chat.cwd, ...size } } : {}),
          ...(transcript ? {} : { problem: 'Its conversation file is gone, so there is nothing to show.' })
        }
      })
    )
    const counts = new Map<string, { id: string; name: string; count: number }>()
    for (const app of apps) for (const g of app.groups) counts.set(g.id, { ...g, count: 0 })
    for (const chat of this.newest(apps)) if (chat.group) counts.get(chat.group.id)!.count++
    return {
      sources: apps.map((a) => ({ path: a.path, label: a.label, sessions: a.chats.length })),
      shared: await this.sharedNotes(),
      groups: [...counts.values()].filter((g) => g.count > 0),
      candidates,
      problems: apps.flatMap((a) => a.problems)
    }
  }

  /** Transcripts and notes that both apps already use from the same place. */
  private async sharedNotes(): Promise<ImportPreview['shared']> {
    let transcripts = 0
    let memoryFolders = 0
    let memoryFiles = 0
    for (const dir of await readdir(projectsDir, { withFileTypes: true }).catch(() => [])) {
      if (!dir.isDirectory()) continue
      transcripts += (await readdir(join(projectsDir, dir.name)).catch(() => [])).filter((n) => n.endsWith('.jsonl')).length
      const notes = (await readdir(join(projectsDir, dir.name, 'memory')).catch(() => [])).filter((n) => /\.md$/i.test(n) && n !== 'MEMORY.md').length
      if (notes) memoryFolders++
      memoryFiles += notes
    }
    return { transcripts, memoryFolders, memoryFiles }
  }

  async run(options: { ids: string[]; groups: boolean; scratchTo?: string }): Promise<ImportResult> {
    const wanted = new Set(options.ids)
    const result: ImportResult = { added: 0, updated: 0, unchanged: 0, copied: [], problems: [] }
    for (const chat of this.newest(await this.sources())) {
      if (!wanted.has(chat.cliId)) continue
      const title = chat.title || cleanTitle(this.catalog.cliInfo(chat.cliId)?.summary ?? '') || 'Untitled chat'
      if (!(await this.catalog.findFile(chat.cliId))) {
        result.problems.push({ what: title, reason: 'Its conversation file is gone, so there is nothing to show.' })
        continue
      }
      const before = this.catalog.get(chat.cliId)?.imported
      const changed = this.take(chat, title, options.groups, result)
      if (!before) result.added++
      else if (changed) result.updated++
      else result.unchanged++
      if (isScratch(chat.cwd) && options.scratchTo) await this.copyScratch(chat, title, options.scratchTo, result)
      else if (isScratch(chat.cwd) && this.catalog.get(chat.cliId)?.cwd === chat.cwd) result.problems.push({ what: title, reason: 'Its files stay in the Claude app’s own folder, because no place for copies was chosen. The Claude app deletes them with the chat.' })
    }
    return result
  }

  /** Copies one record. A value I changed in MultiCode since the last import stays as I set it. */
  private take(chat: OriginalChat, title: string, groups: boolean, result: ImportResult): boolean {
    if (groups && chat.group) this.catalog.addGroup(chat.group.name, chat.group.id)
    const known = chat.mode && MODES.has(chat.mode as PermissionMode) ? (chat.mode as PermissionMode) : undefined
    const mode = known === 'bypassPermissions' && !this.allowBypass() ? undefined : known
    if (chat.mode && !mode) result.problems.push({ what: title, reason: known === 'bypassPermissions' ? 'It used Bypass permissions, which is switched off here. It asks before acting instead.' : `Its permission mode "${chat.mode}" does not exist here.` })
    const next: ImportedValues = {
      title, pinned: chat.starred, archived: chat.archived,
      ...(groups && chat.group ? { group: chat.group.id } : {}), ...(chat.model ? { model: chat.model } : {}), ...(chat.effort ? { effort: chat.effort } : {}), ...(mode ? { mode } : {})
    }
    const entry = this.catalog.entry(chat.cliId)
    const last = entry.imported?.values
    let changed = false
    const adopt = <K extends keyof ImportedValues>(key: K, current: ImportedValues[K], set: (e: Entry, value: ImportedValues[K]) => void): void => {
      const mineChanged = last !== undefined && current !== last[key]
      if (mineChanged || current === next[key]) return
      if (last !== undefined && next[key] === last[key]) return
      set(entry, next[key])
      changed = true
    }
    if (chat.parentId && !entry.parentId) {
      const seen = new Set([chat.cliId])
      let ancestor: string | undefined = chat.parentId
      while (ancestor && !seen.has(ancestor)) {
        seen.add(ancestor)
        ancestor = this.catalog.get(ancestor)?.parentId
      }
      if (!ancestor) {
        entry.parentId = chat.parentId
        changed = true
      }
    }
    for (const pr of chat.prs ?? []) {
      if (entry.prs?.some((existing) => existing.url === pr.url)) continue
      entry.prs = [...(entry.prs ?? []), pr]
      changed = true
    }
    const choice = entry.choice?.claude
    adopt('title', entry.named ? entry.title : undefined, (e, v) => {
      if (v) Object.assign(e, { title: v, named: true })
    })
    adopt('group', entry.group, (e, v) => (v ? (e.group = v) : delete e.group))
    adopt('pinned', entry.pinned ?? false, (e, v) => (v ? (e.pinned = true) : delete e.pinned))
    adopt('archived', entry.archived ?? false, (e, v) => (e.archived = v))
    adopt('model', choice?.model, (e, v) => (e.choice = { ...e.choice, claude: { ...e.choice?.claude, ...(v ? { model: v } : {}) } }))
    adopt('effort', choice?.effort, (e, v) => (e.choice = { ...e.choice, claude: { ...e.choice?.claude, ...(v ? { effort: v } : {}) } }))
    adopt('mode', entry.mode, (e, v) => v && (e.mode = v))
    this.catalog.change(chat.cliId, (e) => {
      e.imported = { at: e.imported?.at ?? Date.now(), from: chat.source, values: next }
      e.cwd ??= chat.cwd
      e.updatedAt ??= chat.updatedAt
      if (isScratch(chat.cwd)) e.scratch = true
      delete e.hidden
    })
    return changed
  }

  /** Files of a chat without a project live in a folder the Claude app deletes, so they are copied. */
  private async copyScratch(chat: OriginalChat, title: string, target: string, result: ImportResult): Promise<void> {
    const entry = this.catalog.entry(chat.cliId)
    if (entry.cwd && entry.cwd !== chat.cwd) return // Copied by an earlier import.
    if (!(await stat(chat.cwd).catch(() => undefined))?.isDirectory()) {
      result.problems.push({ what: title, reason: 'Its folder is gone, so there are no files to copy.' })
      return
    }
    const name = title.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60).replace(/[. ]+$/, '') || 'Chat'
    let to = join(target, name)
    for (let n = 2; await stat(to).catch(() => undefined); n++) to = join(target, `${name} (${n})`)
    try {
      await mkdir(to, { recursive: true })
      await cp(chat.cwd, to, { recursive: true, errorOnExist: false, force: false, preserveTimestamps: true })
      const { files } = await measure(to)
      this.catalog.change(chat.cliId, (e) => (e.cwd = to))
      result.copied.push({ title, to, files })
    } catch (error) {
      result.problems.push({ what: title, reason: `Its files could not all be copied: ${(error as Error).message}` })
    }
  }
}

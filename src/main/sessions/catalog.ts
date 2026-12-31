// MultiCode's own notes about chats (pins, groups, archive, model …), joined
// with the list of chats the CLI keeps. The CLI's files stay the source of the
// conversation itself.
import { randomUUID } from 'node:crypto'
import { createReadStream } from 'node:fs'
import { readdir } from 'node:fs/promises'
import { join, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { listSessions, type SDKSessionInfo } from '@anthropic-ai/claude-agent-sdk'
import type { Group, PermissionMode, Provider, PullRequestRef, SessionMeta, ViewMode, WorktreeInfo } from '../../shared/types.ts'
import { projectsDir } from '../paths.ts'
import { JsonStore } from '../store.ts'

export interface Choice {
  model?: string
  effort?: string
  ultracode?: boolean
}

/** Something that happened in a chat but is in no transcript. */
export interface Mark {
  at: number
  kind: 'provider' | 'account'
  text: string
}

export interface ImportedValues {
  title?: string
  group?: string
  pinned: boolean
  archived: boolean
  model?: string
  effort?: string
  mode?: PermissionMode
}

export interface Entry {
  id: string
  /** Conversation ID in the Claude CLI; the same as `id` unless the chat began in Codex. */
  claudeId?: string
  codexId?: string
  provider: Provider
  title?: string
  /** I named it myself, so nothing may rename it on its own. */
  named?: boolean
  cwd?: string
  extraDirs?: string[]
  worktree?: WorktreeInfo
  environment?: string
  scratch?: boolean
  choice?: Partial<Record<Provider, Choice>>
  mode?: PermissionMode
  viewMode?: ViewMode
  pinned?: boolean
  archived?: boolean
  archivedAt?: number
  unread?: boolean
  group?: string
  parentId?: string
  createdAt?: number
  updatedAt?: number
  prs?: PullRequestRef[]
  autoFix?: string[]
  /** Values as the original had them, so another import can tell my changes from its own. */
  imported?: { at: number; from: string; values: ImportedValues }
  /** The next message continues a copy of this conversation, up to `at`. */
  branch?: { from: string; at?: string }
  /** Conversation that holds what came before this one's transcript. */
  earlier?: string
  /** Taken off the list without touching the transcript. */
  hidden?: boolean
  marks?: Mark[]
  /** Leave out what came after this message until something new is sent. */
  rewoundTo?: string
}

interface CatalogFile {
  version: 1
  entries: Record<string, Entry>
  groups: Group[]
  folderModes: Record<string, PermissionMode>
  folders: { path: string; at: number }[]
}

const TITLE_LENGTH = 80

export const cleanTitle = (source: string): string => {
  const line = source
    .replace(/<(command-message|command-args|system-reminder|local-command-caveat)>[\s\S]*?<\/\1>/g, '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/^\s*#+\s+/, '')
    .replace(/(\*\*|__|`)(?=\S)(.+?)(?<=\S)\1/g, '$2')
    .replace(/\s+/g, ' ')
    .trim()
  return line.length > TITLE_LENGTH ? `${line.slice(0, TITLE_LENGTH - 1).trimEnd()}…` : line
}

/** Main checkout for a folder inside `.claude/worktrees`. */
export const projectOf = (cwd: string): string => {
  const at = cwd.toLowerCase().indexOf(`${sep}.claude${sep}worktrees${sep}`)
  return at > 0 ? cwd.slice(0, at) : cwd
}

const isScratch = (cwd: string): boolean => /[\\/]scratch-workspaces[\\/]/i.test(cwd)

/**
 * The folder a conversation was started in. The CLI's list looks only at the start of
 * the file, but long messages that waited in the queue can stand before the first
 * line that names the folder.
 */
export async function folderIn(path: string, limit = 32 * 1024 * 1024): Promise<string | undefined> {
  const input = createReadStream(path, { encoding: 'utf8', end: limit })
  const lines = createInterface({ input, crlfDelay: Infinity })
  try {
    for await (const line of lines) {
      if (!line.includes('"cwd"')) continue
      try {
        const { cwd } = JSON.parse(line) as { cwd?: unknown }
        if (typeof cwd === 'string' && cwd) return cwd
      } catch {
        // A line cut off by the limit, or a damaged one.
      }
    }
  } catch {
    // The file is gone or cannot be read.
  } finally {
    lines.close()
    input.destroy()
  }
  return undefined
}

export class Catalog {
  private readonly store: JsonStore<CatalogFile>
  private cli = new Map<string, SDKSessionInfo>()
  private files = new Map<string, string>()
  /** Chats started by scripts and tools; shown only when MultiCode made them. */
  private automatic = new Set<string>()
  private readonly byClaudeId = new Map<string, string>()
  /** Folders the CLI's list did not know, found in the files themselves. */
  private readonly found = new Map<string, string>()
  /** Files without any folder, by when they last changed, so they are not read each time. */
  private readonly nowhere = new Map<string, number>()
  ready = false

  get problem(): string | undefined {
    return this.store.problem
  }

  constructor(folder: string) {
    this.store = new JsonStore<CatalogFile>(join(folder, 'chats.json'), { version: 1, entries: {}, groups: [], folderModes: {}, folders: [] })
    for (const entry of Object.values(this.store.value.entries)) this.index(entry)
  }

  private index(entry: Entry): void {
    if (entry.claudeId && entry.claudeId !== entry.id) this.byClaudeId.set(entry.claudeId, entry.id)
  }

  /** Reads the CLI's list again. */
  async refresh(): Promise<void> {
    const [all, chosen, files] = await Promise.all([listSessions(), listSessions({ includeProgrammatic: false }), this.scan()])
    // One after the other: some of these files are large.
    for (const s of all) {
      const path = files.get(s.sessionId)
      if (s.cwd || !path || this.found.has(s.sessionId) || this.nowhere.get(s.sessionId) === s.lastModified) continue
      const cwd = await folderIn(path)
      if (cwd) this.found.set(s.sessionId, cwd)
      else this.nowhere.set(s.sessionId, s.lastModified)
    }
    const own = new Set(chosen.map((s) => s.sessionId))
    this.cli = new Map(all.map((s) => [s.sessionId, this.whole(s)]))
    this.automatic = new Set(all.filter((s) => !own.has(s.sessionId)).map((s) => s.sessionId))
    this.files = files
    this.ready = true
  }

  private async scan(): Promise<Map<string, string>> {
    const found = new Map<string, string>()
    const folders = await readdir(projectsDir, { withFileTypes: true }).catch(() => [])
    await Promise.all(
      folders
        .filter((f) => f.isDirectory())
        .map(async (folder) => {
          const base = join(projectsDir, folder.name)
          for (const name of await readdir(base).catch(() => [])) if (name.endsWith('.jsonl')) found.set(name.slice(0, -6), join(base, name))
        })
    )
    return found
  }

  /** Transcript of a CLI conversation. */
  file(claudeId: string): string | undefined {
    return this.files.get(claudeId)
  }

  /** Chat that a CLI conversation belongs to. */
  owner(claudeId: string): string {
    return this.byClaudeId.get(claudeId) ?? claudeId
  }

  /** Everything the search index should read. */
  transcripts(): { id: string; path: string; at: number }[] {
    return [...this.files].flatMap(([id, path]) => {
      const info = this.cli.get(id)
      return info && !(this.automatic.has(id) && !this.store.value.entries[this.owner(id)]) ? [{ id, path, at: info.lastModified }] : []
    })
  }

  /** Every conversation on this computer, also those the list leaves out: they all used tokens. */
  allFiles(): { id: string; path: string }[] {
    return [...this.files].map(([id, path]) => ({ id, path }))
  }

  async findFile(claudeId: string): Promise<string | undefined> {
    if (!this.files.has(claudeId)) this.files = await this.scan()
    return this.files.get(claudeId)
  }

  get(id: string): Entry | undefined {
    return this.store.value.entries[id]
  }

  /** The entry for a chat, made on first use. */
  entry(id: string): Entry {
    const known = this.store.value.entries[id]
    if (known) return known
    const info = this.cli.get(id)
    const entry: Entry = { id, provider: 'claude', claudeId: id, ...(info?.cwd ? { cwd: info.cwd } : {}) }
    this.store.value.entries[id] = entry
    return entry
  }

  change(id: string, change: (entry: Entry) => void): Entry {
    const entry = this.entry(id)
    change(entry)
    this.index(entry)
    this.store.save()
    return entry
  }

  add(entry: Entry): Entry {
    this.store.value.entries[entry.id] = entry
    this.index(entry)
    this.store.save()
    return entry
  }

  forget(id: string): void {
    const entry = this.store.value.entries[id]
    if (entry?.claudeId) {
      this.cli.delete(entry.claudeId)
      this.files.delete(entry.claudeId)
      this.byClaudeId.delete(entry.claudeId)
    }
    this.cli.delete(id)
    this.files.delete(id)
    delete this.store.value.entries[id]
    this.store.save()
  }

  entries(): Entry[] {
    return Object.values(this.store.value.entries)
  }

  has(claudeId: string): boolean {
    return this.cli.has(claudeId)
  }

  /** Fresh facts about one chat from the CLI. */
  note(info: SDKSessionInfo): void {
    this.cli.set(info.sessionId, this.whole(info))
  }

  private whole(info: SDKSessionInfo): SDKSessionInfo {
    const cwd = info.cwd ?? this.found.get(info.sessionId) ?? this.cli.get(info.sessionId)?.cwd
    return cwd && !info.cwd ? { ...info, cwd } : info
  }

  cliInfo(claudeId: string): SDKSessionInfo | undefined {
    return this.cli.get(claudeId)
  }

  meta(id: string): SessionMeta | undefined {
    const entry = this.store.value.entries[id]
    const info = this.cli.get(entry?.claudeId ?? id)
    if (!entry && !info) return undefined
    const cwd = entry?.cwd ?? info?.cwd ?? ''
    const own = entry?.choice?.[entry.provider]
    const cliTitle = info ? cleanTitle(info.customTitle ?? info.summary) : ''
    const title = (entry?.named ? entry.title : cliTitle || entry?.title) || 'Untitled chat'
    return {
      id,
      title,
      cwd,
      project: entry?.worktree?.root ?? projectOf(cwd),
      createdAt: entry?.createdAt ?? info?.createdAt ?? info?.lastModified ?? 0,
      updatedAt: Math.max(entry?.updatedAt ?? 0, entry?.updatedAt ? 0 : (info?.lastModified ?? 0)),
      provider: entry?.provider ?? 'claude',
      ...(own?.model ? { model: own.model } : {}),
      ...(own?.effort ? { effort: own.effort } : {}),
      ...(entry?.mode ? { mode: entry.mode } : {}),
      ...(entry?.viewMode ? { viewMode: entry.viewMode } : {}),
      ...(entry?.pinned ? { pinned: true } : {}),
      ...((entry?.archived ?? info?.archived) ? { archived: true } : {}),
      ...(entry?.unread ? { unread: true } : {}),
      ...(entry?.group ? { group: entry.group } : {}),
      ...(entry?.parentId ? { parentId: entry.parentId } : {}),
      ...((entry?.worktree?.branch ?? info?.gitBranch) ? { branch: entry?.worktree?.branch ?? info?.gitBranch } : {}),
      ...(entry?.worktree ? { worktree: entry.worktree } : {}),
      ...(entry?.extraDirs?.length ? { extraDirs: entry.extraDirs } : {}),
      ...(entry?.environment ? { environment: entry.environment } : {}),
      ...((entry?.scratch ?? isScratch(cwd)) ? { scratch: true } : {}),
      ...(entry?.imported ? { imported: true } : {}),
      ...(entry?.prs?.length ? { prs: entry.prs } : {}),
      ...(info?.fileSize ? { size: info.fileSize } : {})
    }
  }

  /** Every chat that belongs on the list. */
  list(): SessionMeta[] {
    const ids = new Set<string>()
    for (const id of this.cli.keys()) {
      const owner = this.byClaudeId.get(id) ?? id
      if (this.automatic.has(id) && !this.store.value.entries[owner]) continue
      ids.add(owner)
    }
    for (const entry of Object.values(this.store.value.entries)) {
      const known = entry.claudeId ? this.cli.has(entry.claudeId) : false
      // A Claude chat whose transcript is gone has nothing left to show.
      if (known || entry.codexId || (entry.createdAt && Date.now() - entry.createdAt < 86_400_000)) ids.add(entry.id)
    }
    const rows: SessionMeta[] = []
    for (const id of ids) {
      if (this.store.value.entries[id]?.hidden) continue
      const meta = this.meta(id)
      if (meta) rows.push(meta)
    }
    return rows.sort((a, b) => b.updatedAt - a.updatedAt)
  }

  // -------------------------------------------------------------- groups

  groups(): Group[] {
    return this.store.value.groups
  }

  addGroup(name: string, id: string = randomUUID()): Group {
    const existing = this.store.value.groups.find((g) => g.id === id)
    if (existing) return existing
    const group: Group = { id, name }
    this.store.value.groups.push(group)
    this.store.save()
    return group
  }

  changeGroup(id: string, change: Partial<Group>): void {
    const group = this.store.value.groups.find((g) => g.id === id)
    if (!group) return
    Object.assign(group, change)
    this.store.save()
  }

  removeGroup(id: string): void {
    this.store.value.groups = this.store.value.groups.filter((g) => g.id !== id)
    for (const entry of Object.values(this.store.value.entries)) if (entry.group === id) delete entry.group
    this.store.save()
  }

  // -------------------------------------------------------------- folders

  folderMode(folder: string): PermissionMode | undefined {
    return this.store.value.folderModes[folder.toLowerCase()]
  }

  /** The mode stays with the folder, except the ones meant for a single chat. */
  rememberMode(folder: string, mode: PermissionMode): void {
    if (mode === 'plan' || mode === 'bypassPermissions') return
    this.store.value.folderModes[folder.toLowerCase()] = mode
    this.store.save()
  }

  useFolder(path: string): void {
    this.store.value.folders = [{ path, at: Date.now() }, ...this.store.value.folders.filter((f) => f.path.toLowerCase() !== path.toLowerCase())].slice(0, 40)
    this.store.save()
  }

  /** Folders used lately, from here and from the CLI's chats. */
  folders(): { path: string; at: number }[] {
    const seen = new Map<string, { path: string; at: number }>()
    const add = (path: string, at: number): void => {
      if (!path || isScratch(path)) return
      const key = path.toLowerCase()
      const old = seen.get(key)
      if (!old || old.at < at) seen.set(key, { path, at })
    }
    for (const f of this.store.value.folders) add(f.path, f.at)
    for (const [id, info] of this.cli) if (info.cwd && !this.automatic.has(id)) add(projectOf(info.cwd), info.lastModified)
    return [...seen.values()].sort((a, b) => b.at - a.at)
  }

  close(): void {
    this.store.close()
  }
}

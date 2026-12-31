// Finds the Claude app's own records of Code chats. Everything here only reads.
// Only the chat list is opened; settings, logins, cookies and keys next to it are not.
import type { PullRequestRef } from '../../shared/types.ts'
import { existsSync } from 'node:fs'
import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { home, localAppData } from '../paths.ts'
import { readLocalStorage } from './leveldb.ts'

export interface OriginalChat {
  /** Record ID in the Claude app. */
  localId: string
  parentId?: string
  prs?: PullRequestRef[]
  /** Conversation in the CLI. */
  cliId: string
  title?: string
  cwd: string
  createdAt: number
  updatedAt: number
  archived: boolean
  starred: boolean
  model?: string
  effort?: string
  mode?: string
  group?: { id: string; name: string }
  source: string
}

export interface OriginalApp {
  path: string
  label: string
  chats: OriginalChat[]
  groups: { id: string; name: string }[]
  problems: { what: string; reason: string }[]
}

type Raw = Record<string, any>

/** Folders where a Claude app keeps its data, the normal one and extra profiles. */
export async function originalFolders(): Promise<{ path: string; label: string }[]> {
  const found: { path: string; label: string }[] = []
  const base = join(localAppData, 'Claude-Data')
  for (const entry of await readdir(base, { withFileTypes: true }).catch(() => [])) if (entry.isDirectory() && existsSync(join(base, entry.name, 'claude-code-sessions'))) found.push({ path: join(base, entry.name), label: 'Claude app' })
  for (const entry of await readdir(home, { withFileTypes: true }).catch(() => [])) {
    if (entry.isDirectory() && /^\.claude-desktop/i.test(entry.name) && existsSync(join(home, entry.name, 'claude-code-sessions'))) found.push({ path: join(home, entry.name), label: `Claude app (${entry.name.replace(/^\.claude-desktop-?/i, '') || 'second profile'})` })
  }
  return found
}

async function recordFiles(app: string): Promise<{ file: string; scope: string }[]> {
  const root = join(app, 'claude-code-sessions')
  const files: { file: string; scope: string }[] = []
  for (const account of await readdir(root, { withFileTypes: true }).catch(() => [])) {
    if (!account.isDirectory()) continue
    for (const org of await readdir(join(root, account.name), { withFileTypes: true }).catch(() => [])) {
      if (!org.isDirectory()) continue
      const folder = join(root, account.name, org.name)
      for (const name of await readdir(folder).catch(() => [])) if (/^local_[\w-]+\.json$/.test(name)) files.push({ file: join(folder, name), scope: `${account.name}/${org.name}` })
    }
  }
  return files
}

const parse = (text: string | undefined): any => {
  try {
    return text ? JSON.parse(text) : undefined
  } catch {
    return undefined
  }
}

/** Groups and pins, which the app keeps in its web storage. */
function arrangement(app: string): { groupOf: Map<string, { id: string; name: string }>; groups: { id: string; name: string }[]; pinned: Set<string>; problem?: string } {
  const groupOf = new Map<string, { id: string; name: string }>()
  const groups: { id: string; name: string }[] = []
  const pinned = new Set<string>()
  try {
    const stored = readLocalStorage(join(app, 'Local Storage', 'leveldb'), 'https://claude.ai', (name) => /dframe-group-scopes|starred-local-code-sessions|dframe-local-slice/.test(name))
    const value = (part: string): any => parse([...stored].find(([name]) => name.includes(part))?.[1])?.value
    const scopes = value('dframe-group-scopes') as Record<string, Raw> | undefined
    for (const scope of Object.values(scopes ?? {})) {
      const mine = (Array.isArray(scope['groups']) ? (scope['groups'] as Raw[]) : []).filter((g) => (g['mode'] ?? 'code') === 'code').map((g) => ({ id: String(g['id']), name: String(g['name'] ?? 'Group') }))
      groups.push(...mine)
      for (const [key, id] of Object.entries((scope['assignments'] ?? {}) as Record<string, string>)) {
        const group = mine.find((g) => g.id === id)
        if (group) groupOf.set(key.replace(/^code:/, ''), group)
      }
    }
    const lists = [value('starred-local-code-sessions'), value('dframe-local-slice')?.pinnedOrder]
    for (const list of lists) for (const id of Array.isArray(list) ? list : list && typeof list === 'object' ? Object.keys(list) : []) pinned.add(String(id).replace(/^code:/, ''))
    return { groupOf, groups, pinned }
  } catch (error) {
    return { groupOf, groups, pinned, problem: (error as Error).message }
  }
}

export async function readOriginal(app: { path: string; label: string }): Promise<OriginalApp> {
  const problems: OriginalApp['problems'] = []
  const layout = arrangement(app.path)
  if (layout.problem) problems.push({ what: 'Groups and pins', reason: `The app's list settings could not be read: ${layout.problem}` })
  const chats: OriginalChat[] = []
  const ids = new Map<string, string>()
  const parents = new Map<OriginalChat, string>()
  for (const { file, scope } of await recordFiles(app.path)) {
    const raw = parse(await readFile(file, 'utf8').catch(() => undefined)) as Raw | undefined
    const localId = String(raw?.['sessionId'] ?? '')
    if (!raw || !localId) {
      problems.push({ what: 'One chat record', reason: 'It is damaged and could not be read.' })
      continue
    }
    if (typeof raw['cliSessionId'] !== 'string') {
      problems.push({ what: String(raw['title'] ?? 'Untitled chat'), reason: 'It was never started, so there is no conversation to bring over.' })
      continue
    }
    const group = layout.groupOf.get(localId)
    const prs = new Map<string, PullRequestRef>()
    for (const pr of Array.isArray(raw['prs']) ? raw['prs'] : []) {
      const url = pr?.url
      const match = typeof url === 'string' && /^https:\/\/github\.com\/([\w-]+\/[\w.-]+)\/pull\/([1-9]\d*)$/.exec(url)
      if (match && Number.isSafeInteger(Number(match[2]))) prs.set(url, { url, repo: match[1]!, number: Number(match[2]) })
    }
    ids.set(scope + '/' + localId, raw['cliSessionId'])
    chats.push({
      ...(prs.size ? { prs: [...prs.values()] } : {}),
      localId, cliId: raw['cliSessionId'], cwd: String(raw['cwd'] ?? ''), createdAt: Number(raw['createdAt']) || 0,
      updatedAt: Number(raw['lastActivityAt'] ?? raw['createdAt']) || 0, archived: raw['isArchived'] === true,
      starred: raw['isStarred'] === true || layout.pinned.has(localId), source: app.path,
      ...(raw['title'] ? { title: String(raw['title']) } : {}),
      ...(raw['model'] ? { model: String(raw['model']) } : {}),
      ...(raw['effort'] ? { effort: String(raw['effort']) } : {}),
      ...(raw['permissionMode'] ? { mode: String(raw['permissionMode']) } : {}),
      ...(group ? { group } : {})
    })
    // A copy of a chat, or a chat that another one started.
    const from = raw['forkedFromSessionId'] ?? raw['spawnedFrom']?.['sessionId']
    if (typeof from === 'string') parents.set(chats[chats.length - 1]!, scope + '/' + from)
  }
  for (const [chat, key] of parents) {
    const parent = ids.get(key)
    if (parent && parent !== chat.cliId) chat.parentId = parent
  }
  return { path: app.path, label: app.label, chats, groups: layout.groups, problems }
}

/** Which conversations the Claude app lists, without reading anything else from the records. */
export class OriginalIndex {
  private ids = new Set<string>()
  private readonly read = new Map<string, { mtime: number; ids: string[] }>()
  private at = 0
  private running: Promise<void> | undefined

  async has(cliId: string): Promise<boolean> {
    if (Date.now() - this.at > 20_000) await (this.running ??= this.refresh().finally(() => (this.running = undefined)))
    return this.ids.has(cliId)
  }

  private async refresh(): Promise<void> {
    const ids = new Set<string>()
    for (const app of await originalFolders()) {
      await Promise.all(
        (await recordFiles(app.path)).map(async ({ file }) => {
          const info = await stat(file).catch(() => undefined)
          if (!info) return
          let known = this.read.get(file)
          if (!known || known.mtime !== info.mtimeMs) {
            const text = await readFile(file, 'utf8').catch(() => '')
            const earlier = /"priorCliSessionIds"\s*:\s*\[([^\]]*)\]/.exec(text)?.[1] ?? ''
            known = { mtime: info.mtimeMs, ids: [/"cliSessionId"\s*:\s*"([\w-]+)"/.exec(text)?.[1], ...[...earlier.matchAll(/"([\w-]{36})"/g)].map((m) => m[1])].filter((i): i is string => Boolean(i)) }
            this.read.set(file, known)
          }
          for (const id of known.ids) ids.add(id)
        })
      )
    }
    this.ids = ids
    this.at = Date.now()
  }
}

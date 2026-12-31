// Files of a chat's folders: lists, finds, reads, saves and opens them.
import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { open, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { shell } from 'electron'
import type { FileEntry } from '../../shared/types.ts'
import type { EditorInfo, FileText } from '../../shared/ipc.ts'
import { cleanEnv } from '../env.ts'
import { claudeHome, localAppData } from '../paths.ts'
import { git } from './git.ts'
import type { MediaStore } from './media.ts'
import { isImagePath, looksLikeText, mediaTypeOf } from './media-types.ts'

const MAX_TEXT = 3 * 1024 * 1024
const SKIPPED = new Set(['.git', 'node_modules', '__pycache__', '.venv', 'venv', '.next', '.cache', 'dist', 'out', 'build', 'target'])

export const inside = (path: string, folder: string): boolean => {
  const way = relative(resolve(folder), resolve(path))
  return way === '' || (!way.startsWith('..') && !isAbsolute(way))
}

/** Files that hold logins. They are never opened, wherever the request comes from. */
export const isSecret = (path: string): boolean => /(^|[\\/])(\.credentials(\.\w+)?\.json|credentials\.json|cookies(-journal)?|login data( for account)?(-journal)?|local state|auth\.json|buddy-tokens\.json|[^\\/]+\.key)$/i.test(path)

/** These decide what Claude may do, so a slip in the editor must not change them. */
const isViewOnly = (path: string): boolean => /(^|[\\/])(\.mcp\.json|\.claude[\\/]settings(\.local)?\.json|\.git[\\/].+)$/i.test(path)

export class Files {
  private readonly foldersOf: (sessionId: string) => string[]
  private readonly media: MediaStore
  private readonly lists = new Map<string, { at: number; files: Promise<string[]> }>()

  constructor(foldersOf: (sessionId: string) => string[], media: MediaStore) {
    this.foldersOf = foldersOf
    this.media = media
  }

  private path(sessionId: string, path: string): string {
    const clean = path.replace(/^file:\/+/i, '').replace(/^\/([a-z]:)/i, '$1')
    return isAbsolute(clean) ? resolve(clean) : resolve(this.foldersOf(sessionId)[0] ?? '.', clean)
  }

  /** The pane shows the chat's own folders, Claude's notes and temporary results. */
  private visible(sessionId: string, path: string): boolean {
    if (isSecret(path)) return false
    if (this.foldersOf(sessionId).some((f) => f && inside(path, f))) return true
    if (inside(path, join(tmpdir(), 'claude'))) return true
    return inside(path, claudeHome) && /\.(md|txt|png|jpe?g|webp|gif)$/i.test(path)
  }

  async list(sessionId: string, dir?: string): Promise<FileEntry[]> {
    const folders = this.foldersOf(sessionId)
    if (!dir && folders.length > 1) return folders.map((f) => ({ name: basename(f), path: f, dir: true }))
    const base = dir ? this.path(sessionId, dir) : folders[0]
    if (!base || !this.visible(sessionId, base)) throw new Error('This folder is not part of the chat.')
    const entries = await readdir(base, { withFileTypes: true })
    return entries
      .filter((e) => e.name !== '.git' && !isSecret(join(base, e.name)))
      .map((e) => ({ name: e.name, path: join(base, e.name), dir: e.isDirectory() }))
      .sort((a, b) => Number(b.dir) - Number(a.dir) || a.name.localeCompare(b.name, undefined, { numeric: true }))
  }

  private all(cwd: string): Promise<string[]> {
    const known = this.lists.get(cwd)
    if (known && Date.now() - known.at < 10_000) return known.files
    const files = (async () => {
      const listed = await git(cwd, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
      if (listed.code === 0) return listed.out.split('\0').filter(Boolean)
      const found: string[] = []
      const queue = ['']
      const until = Date.now() + 3000
      while (queue.length && found.length < 20_000 && Date.now() < until) {
        const dir = queue.shift()!
        for (const entry of await readdir(join(cwd, dir), { withFileTypes: true }).catch(() => [])) {
          const path = dir ? `${dir}/${entry.name}` : entry.name
          if (!entry.isDirectory()) found.push(path)
          else if (!SKIPPED.has(entry.name) && !entry.isSymbolicLink()) queue.push(path)
        }
      }
      return found
    })()
    this.lists.set(cwd, { at: Date.now(), files })
    return files
  }

  async search(cwd: string, query: string, limit = 50): Promise<{ path: string; dir: boolean }[]> {
    const files = await this.all(cwd)
    const folders = new Set<string>()
    for (const file of files) for (let at = file.lastIndexOf('/'); at > 0; at = file.lastIndexOf('/', at - 1)) folders.add(file.slice(0, at))
    const scored: { path: string; dir: boolean; score: number }[] = []
    const consider = (path: string, dir: boolean): void => {
      const score = matchScore(path, query)
      if (score > 0) scored.push({ path, dir, score: score - (dir ? 0.5 : 0) })
    }
    for (const file of files) consider(file, false)
    for (const folder of folders) consider(folder, true)
    return scored.sort((a, b) => b.score - a.score || a.path.length - b.path.length || a.path.localeCompare(b.path)).slice(0, limit).map(({ path, dir }) => ({ path, dir }))
  }

  async read(sessionId: string, path: string): Promise<FileText> {
    const full = this.path(sessionId, path)
    if (!this.visible(sessionId, full)) throw new Error('This file is outside the folders of this chat. You can open it in another program.')
    const info = await stat(full).catch(() => undefined)
    if (!info) throw new Error('This file does not exist.')
    if (info.isDirectory()) throw new Error('This is a folder.')
    const base = { path: full, mtime: info.mtimeMs, size: info.size }
    const type = mediaTypeOf(full)
    if (isImagePath(full) && type !== 'image/svg+xml') return { ...base, text: '', image: this.media.share(full), binary: true }
    if (/^(video|audio)\//.test(type) || type === 'application/pdf') return { ...base, text: '', image: this.media.share(full), binary: true }
    const file = await open(full, 'r')
    try {
      const length = Math.min(info.size, MAX_TEXT)
      const bytes = Buffer.alloc(length)
      await file.read(bytes, 0, length, 0)
      if (bytes.subarray(0, 8000).includes(0) && !looksLikeText(full)) return { ...base, text: '', binary: true }
      const truncated = info.size > MAX_TEXT
      const readOnly = truncated ? 'Only the first 3 MB are shown.' : isViewOnly(full) ? 'This file is view-only here. Open it in another program to change it.' : undefined
      return { ...base, text: bytes.toString('utf8'), ...(truncated ? { truncated } : {}), ...(readOnly ? { readOnly } : {}) }
    } finally {
      await file.close()
    }
  }

  /** Saves unless the file changed since it was opened. */
  async write(sessionId: string, path: string, text: string, mtime: number, force = false): Promise<{ mtime?: number; conflict?: boolean }> {
    const full = this.path(sessionId, path)
    if (!this.visible(sessionId, full)) throw new Error('This file is outside the folders of this chat.')
    if (isViewOnly(full)) throw new Error('This file is view-only here. Open it in another program to change it.')
    const info = await stat(full).catch(() => undefined)
    if (info && !force && Math.abs(info.mtimeMs - mtime) > 1) return { conflict: true }
    let body = text
    if (info) {
      // Keep the line endings the file had.
      const old = await readFile(full, 'utf8')
      if (old.includes('\r\n') && !text.includes('\r\n')) body = text.replace(/\n/g, '\r\n')
      if (old.startsWith('\uFEFF') && !body.startsWith('\uFEFF')) body = `\uFEFF${body}`
    }
    await writeFile(full, body)
    return { mtime: (await stat(full)).mtimeMs }
  }

  async resolve(sessionId: string, path: string): Promise<{ path: string; exists: boolean; dir: boolean }> {
    const full = this.path(sessionId, path)
    const info = await stat(full).catch(() => undefined)
    return { path: full, exists: info !== undefined, dir: info?.isDirectory() === true }
  }

  editors(): EditorInfo[] {
    return installedEditors().map(({ id, name }) => ({ id, name }))
  }

  async open(path: string, target: string, line?: number, sessionId?: string): Promise<{ ok: boolean; message?: string }> {
    const full = this.path(sessionId ?? '', path)
    if (!existsSync(full)) return { ok: false, message: `${full} does not exist.` }
    if (target === 'explorer') {
      shell.showItemInFolder(full)
      return { ok: true }
    }
    if (target === 'default') {
      // Opening a program would run it. Showing it is what was meant.
      if (RUNNABLE.test(full)) {
        shell.showItemInFolder(full)
        return { ok: true, message: 'Programs and scripts are shown in Explorer instead of being started.' }
      }
      const message = await shell.openPath(full)
      return message ? { ok: false, message } : { ok: true }
    }
    const editor = installedEditors().find((e) => e.id === target) ?? installedEditors()[0]
    if (!editor) return { ok: false, message: 'No editor was found on this PC.' }
    const child = spawn(editor.file, editor.args(full, line), { detached: true, stdio: 'ignore', env: cleanEnv() })
    child.on('error', () => {})
    child.unref()
    return { ok: true }
  }
}

const RUNNABLE = /\.(exe|com|bat|cmd|ps1|psm1|vbs|vbe|js|jse|wsf|wsh|msi|msp|scr|pif|lnk|reg|hta|cpl|jar|appref-ms|url|scf|inf|gadget|application)$/i

/** Higher is better, 0 means no match. */
export function matchScore(path: string, query: string): number {
  if (!query) return 1
  const p = path.toLowerCase()
  const q = query.toLowerCase().replaceAll('\\', '/')
  const name = p.slice(p.lastIndexOf('/') + 1)
  if (name === q) return 100
  if (name.startsWith(q)) return 80
  if (p.startsWith(q)) return 70
  if (name.includes(q)) return 60
  if (p.includes(q)) return 40
  let at = 0
  let gaps = 0
  for (const c of q) {
    const next = p.indexOf(c, at)
    if (next < 0) return 0
    gaps += next - at
    at = next + 1
  }
  return Math.max(1, 25 - gaps / 4)
}

interface Editor {
  id: string
  name: string
  file: string
  args(path: string, line?: number): string[]
}

let editors: Editor[] | undefined

function installedEditors(): Editor[] {
  if (editors) return editors
  const programs = [join(localAppData, 'Programs'), process.env['ProgramFiles'] ?? 'C:\\Program Files', process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)']
  const goto = (path: string, line?: number): string[] => ['--goto', line ? `${path}:${line}` : path]
  const known: { id: string; name: string; at: string; args: Editor['args'] }[] = [
    { id: 'vscode', name: 'VS Code', at: `Microsoft VS Code${sep}Code.exe`, args: goto },
    { id: 'cursor', name: 'Cursor', at: `cursor${sep}Cursor.exe`, args: goto },
    { id: 'windsurf', name: 'Windsurf', at: `Windsurf${sep}Windsurf.exe`, args: goto },
    { id: 'vscodium', name: 'VSCodium', at: `VSCodium${sep}VSCodium.exe`, args: goto },
    { id: 'zed', name: 'Zed', at: `Zed${sep}Zed.exe`, args: (path, line) => [line ? `${path}:${line}` : path] },
    { id: 'sublime', name: 'Sublime Text', at: `Sublime Text${sep}sublime_text.exe`, args: (path, line) => [line ? `${path}:${line}` : path] },
    { id: 'notepad++', name: 'Notepad++', at: `Notepad++${sep}notepad++.exe`, args: (path, line) => (line ? [`-n${line}`, path] : [path]) }
  ]
  editors = known.flatMap(({ id, name, at, args }) => {
    const file = programs.map((p) => join(p, at)).find((p) => existsSync(p))
    return file ? [{ id, name, file, args }] : []
  })
  editors.push({ id: 'notepad', name: 'Notepad', file: join(process.env['SystemRoot'] ?? 'C:\\Windows', 'System32', 'notepad.exe'), args: (path) => [path] })
  return editors
}

export const folderName = (path: string): string => basename(path) || dirname(path)
export const isMarkdown = (path: string): boolean => extname(path).toLowerCase() === '.md'

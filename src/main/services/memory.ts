// Claude's memory: instruction files I write and notes Claude keeps by itself.
import { mkdir, readdir, readFile, stat, writeFile } from 'node:fs/promises'
import { userInfo } from 'node:os'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'
import type { MemoryOverview } from '../../shared/ipc.ts'
import type { MemoryFile, MemoryProject } from '../../shared/types.ts'
import { claudeHome, home, projectsDir, slugOf } from '../paths.ts'
import { projectOf } from '../sessions/catalog.ts'
import { changeSettings, frontmatter, managedFolder, markdownIn, readSettings, settingsFile } from './claude-files.ts'
import { inside } from './files.ts'
import { gitInfo } from './git.ts'

const INSTRUCTIONS = /^(CLAUDE|CLAUDE\.local|AGENTS)\.md$/i

async function describe(path: string, scope: MemoryFile['scope'], title = basename(path)): Promise<MemoryFile> {
  const info = await stat(path).catch(() => undefined)
  if (!info) return { path, scope, title, exists: false }
  const file: MemoryFile = { path, scope, title, exists: true, size: info.size, modified: info.mtimeMs }
  if (scope !== 'auto' && scope !== 'rules') return file
  if (basename(path) === 'MEMORY.md') return { ...file, index: true, title: 'Index', description: 'Loaded at the start of every chat in this project' }
  const text = await readFile(path, 'utf8').catch(() => '')
  const facts = frontmatter(text)
  const heading = /^#\s+(.+)$/m.exec(text)?.[1]
  const kind = facts['type']
  return { ...file, title: facts['name'] ?? heading ?? title.replace(/\.md$/i, ''), ...(facts['description'] ? { description: facts['description'] } : {}), ...(kind ? { kind } : {}) }
}

export class Memory {
  private readonly trash: (path: string) => Promise<void>
  private readonly folders: () => string[]

  /** `folders` are the project folders of all chats, to give the CLI's folder names a readable name. */
  constructor(trash: (path: string) => Promise<void>, folders: () => string[]) {
    this.trash = trash
    this.folders = folders
  }

  /** Where Claude keeps notes for a project: one folder per repository, also for worktrees. */
  async autoFolder(cwd: string): Promise<string> {
    const custom = (await readSettings(settingsFile('user')).catch(() => ({})) as Record<string, unknown>)['autoMemoryDirectory']
    if (typeof custom === 'string' && custom) return resolve(custom.replace(/^~(?=[\\/]|$)/, home))
    const git = await gitInfo(projectOf(cwd)).catch(() => undefined)
    return join(projectsDir, slugOf(git?.root ?? projectOf(cwd)), 'memory')
  }

  private async autoState(): Promise<{ enabled: boolean; source?: string }> {
    if (process.env['CLAUDE_CODE_DISABLE_AUTO_MEMORY'] === '1') return { enabled: true }
    const settings = (await readSettings(settingsFile('user')).catch(() => ({}))) as Record<string, any>
    if (settings['env']?.['CLAUDE_CODE_DISABLE_AUTO_MEMORY'] === '1') return { enabled: false, source: 'CLAUDE_CODE_DISABLE_AUTO_MEMORY in settings.json' }
    return settings['autoMemoryEnabled'] === false ? { enabled: false, source: 'settings.json' } : { enabled: true }
  }

  async overview(cwd?: string): Promise<MemoryOverview> {
    const files: MemoryFile[] = []
    const managed = await describe(join(managedFolder, 'CLAUDE.md'), 'managed', 'Managed by this PC')
    if (managed.exists) files.push(managed)
    files.push(await describe(join(claudeHome, 'CLAUDE.md'), 'user', 'My instructions'))
    for (const rule of await markdownIn(join(claudeHome, 'rules'))) files.push(await describe(rule, 'rules'))
    const auto = await this.autoState()
    if (!cwd) return { files, autoEnabled: auto.enabled, ...(auto.source ? { autoSource: auto.source } : {}) }

    // Claude reads instruction files from the project folder and every folder above it.
    const chain: string[] = []
    for (let dir = resolve(cwd); ; dir = dirname(dir)) {
      chain.unshift(dir)
      if (dirname(dir) === dir) break
    }
    for (const dir of chain) {
      const here = dir === resolve(cwd)
      // The settings folder in my home belongs to me, not to the projects below it.
      const mine = [claudeHome, join(home, '.claude'), join(userInfo().homedir, '.claude')].some((own) => own.toLowerCase() === join(dir, '.claude').toLowerCase())
      const own = await describe(join(dir, 'CLAUDE.md'), 'project', here ? 'Project instructions' : `Instructions in ${dir}`)
      const nested = await describe(join(dir, '.claude', 'CLAUDE.md'), 'project', here ? 'Project instructions (.claude)' : `Instructions in ${join(dir, '.claude')}`)
      const local = await describe(join(dir, 'CLAUDE.local.md'), 'local', here ? 'Only for me' : `Only for me, in ${dir}`)
      const agents = await describe(join(dir, 'AGENTS.md'), 'agents', here ? 'AGENTS.md' : `AGENTS.md in ${dir}`)
      if (own.exists || (here && !nested.exists)) files.push(own)
      for (const file of [...(mine ? [] : [nested]), local, agents]) if (file.exists) files.push(file)
      for (const rule of mine || dir === claudeHome ? [] : await markdownIn(join(dir, '.claude', 'rules'))) files.push(await describe(rule, 'rules'))
    }
    for (const file of [...files]) for (const imported of await this.imports(file.path)) if (!files.some((f) => f.path.toLowerCase() === imported.toLowerCase())) files.push(await describe(imported, 'import'))
    const autoFolder = await this.autoFolder(cwd)
    const entries = await this.entries(autoFolder)
    return { folder: cwd, files: [...files, ...entries], autoFolder, autoEnabled: auto.enabled, ...(auto.source ? { autoSource: auto.source } : {}) }
  }

  /** Files an instruction file pulls in with `@path`. */
  private async imports(path: string): Promise<string[]> {
    if (!INSTRUCTIONS.test(basename(path))) return []
    const text = (await readFile(path, 'utf8').catch(() => '')).replace(/```[\s\S]*?```|`[^`\n]*`/g, '')
    const found: string[] = []
    for (const match of text.matchAll(/(?:^|\s)@((?:~[\\/]|[A-Za-z]:[\\/]|\.{0,2}[\\/])?[^\s@,;:!?'"()]+\.\w+)/g)) {
      const raw = match[1]!
      const full = raw.startsWith('~') ? join(home, raw.slice(1)) : isAbsolute(raw) ? raw : resolve(dirname(path), raw)
      if ((await stat(full).catch(() => undefined))?.isFile()) found.push(full)
    }
    return found.slice(0, 40)
  }

  private async entries(folder: string): Promise<MemoryFile[]> {
    const names = (await readdir(folder).catch(() => [])).filter((n) => /\.md$/i.test(n))
    const files = await Promise.all(names.map((n) => describe(join(folder, n), 'auto')))
    return files.sort((a, b) => Number(b.index ?? false) - Number(a.index ?? false) || (b.modified ?? 0) - (a.modified ?? 0))
  }

  async projects(): Promise<MemoryProject[]> {
    const bySlug = new Map(this.folders().map((f) => [slugOf(f).toLowerCase(), f]))
    const slugs = await readdir(projectsDir, { withFileTypes: true }).catch(() => [])
    const found = await Promise.all(
      slugs.filter((d) => d.isDirectory()).map(async (d): Promise<MemoryProject | undefined> => {
        const names = (await readdir(join(projectsDir, d.name, 'memory')).catch(() => [])).filter((n) => /\.md$/i.test(n) && n !== 'MEMORY.md')
        if (names.length === 0) return undefined
        const folder = bySlug.get(d.name.toLowerCase()) ?? ''
        return { slug: d.name, folder, name: folder ? basename(folder) || folder : d.name, count: names.length }
      })
    )
    return found.filter((p) => p !== undefined).sort((a, b) => a.name.localeCompare(b.name))
  }

  files(slug: string): Promise<MemoryFile[]> {
    return this.entries(join(projectsDir, slug, 'memory'))
  }

  /** Only instruction files, rules and notes may be read or changed from the Memory screen. */
  private async allowed(path: string): Promise<string> {
    const full = resolve(path)
    const isNote = /[\\/]memory[\\/][^\\/]+\.md$/i.test(full) && inside(full, projectsDir)
    const isRule = /[\\/]\.claude[\\/]rules[\\/].+\.md$/i.test(full)
    if (isNote || isRule || INSTRUCTIONS.test(basename(full))) return full
    const custom = (await readSettings(settingsFile('user')).catch(() => ({})) as Record<string, unknown>)['autoMemoryDirectory']
    if (typeof custom === 'string' && custom && /\.md$/i.test(full) && inside(full, resolve(custom.replace(/^~(?=[\\/]|$)/, home)))) return full
    throw new Error('This is not one of the memory files.')
  }

  async read(path: string): Promise<{ text: string; mtime: number }> {
    const full = await this.allowed(path)
    const info = await stat(full).catch(() => undefined)
    return info ? { text: await readFile(full, 'utf8'), mtime: info.mtimeMs } : { text: '', mtime: 0 }
  }

  async write(path: string, text: string, mtime?: number): Promise<{ mtime: number }> {
    const full = await this.allowed(path)
    const info = await stat(full).catch(() => undefined)
    if (info && mtime !== undefined && Math.abs(info.mtimeMs - mtime) > 1) throw new Error('This file changed while you were editing. Close it and open it again to see the new version.')
    await mkdir(dirname(full), { recursive: true })
    await writeFile(full, text)
    return { mtime: (await stat(full)).mtimeMs }
  }

  /** Puts the file into the Recycle Bin and takes its line out of the index. */
  async remove(path: string): Promise<void> {
    const full = await this.allowed(path)
    await this.trash(full)
    const index = join(dirname(full), 'MEMORY.md')
    if (basename(full) === 'MEMORY.md' || !/[\\/]memory$/i.test(dirname(full))) return
    const text = await readFile(index, 'utf8').catch(() => undefined)
    if (text === undefined) return
    const name = basename(full)
    const kept = text.split('\n').filter((line) => !line.includes(`(${name})`) && !line.includes(`(./${name})`))
    if (kept.length !== text.split('\n').length) await writeFile(index, kept.join('\n'))
  }

  async setAuto(enabled: boolean): Promise<void> {
    await changeSettings(settingsFile('user'), (settings) => {
      if (enabled) delete settings['autoMemoryEnabled']
      else settings['autoMemoryEnabled'] = false
    })
  }
}

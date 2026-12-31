// Reads Git state and makes worktrees, always through the installed git.
import { copyFile, mkdir, readFile, realpath, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import type { ChangedFile, ChangesInfo, PatchHunk, WorktreeInfo } from '../../shared/types.ts'
import type { DiffResult, GitInfo, WorktreeState } from '../../shared/ipc.ts'
import { cleanEnv } from '../env.ts'
import { gitPath } from '../paths.ts'
import { run, type Outcome } from './run.ts'

const MAX_DIFF = 2 * 1024 * 1024

const env = (): Record<string, string> => cleanEnv({ GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' })

export const git = (cwd: string, args: string[], options: { timeout?: number; input?: string } = {}): Promise<Outcome> =>
  run(gitPath() ?? 'git', ['-c', 'core.quotepath=false', ...args], { cwd, env: env(), timeout: 20_000, ...options })

const line = (outcome: Outcome): string | undefined => (outcome.code === 0 ? outcome.out.trim() || undefined : undefined)

export async function gitInfo(cwd: string): Promise<GitInfo> {
  const root = line(await git(cwd, ['rev-parse', '--show-toplevel']))
  if (!root) return { repo: false, branches: [] }
  const [head, list, remote, status] = await Promise.all([
    git(cwd, ['symbolic-ref', '--short', '-q', 'HEAD']),
    git(cwd, ['for-each-ref', '--format=%(refname:short)', '--sort=-committerdate', '--count=300', 'refs/heads']),
    defaultBranch(cwd),
    git(cwd, ['status', '--porcelain', '--untracked-files=no'])
  ])
  const branch = line(head)
  return {
    repo: true,
    root: resolve(root),
    branches: list.out.split('\n').filter(Boolean),
    dirty: status.out.trim().length > 0,
    ...(branch ? { branch } : {}),
    ...(remote ? { defaultBranch: remote } : {})
  }
}

/** `origin/main` when there is a remote, otherwise a local main branch. */
async function defaultBranch(cwd: string): Promise<string | undefined> {
  const remote = line(await git(cwd, ['symbolic-ref', '--short', '-q', 'refs/remotes/origin/HEAD']))
  if (remote) return remote
  for (const name of ['origin/main', 'origin/master', 'main', 'master']) {
    if ((await git(cwd, ['rev-parse', '--verify', '-q', name])).code === 0) return name
  }
  return undefined
}

// ---------------------------------------------------------------- changes

/** What the Changes pane can compare with. */
export const BASES = ['uncommitted', 'branch', 'last']

export const isRepo = async (cwd: string): Promise<boolean> => (await git(cwd, ['rev-parse', '--show-toplevel'])).code === 0

async function baseCommit(cwd: string, base: string): Promise<string | undefined> {
  if (base === 'last') return line(await git(cwd, ['rev-parse', '--verify', '-q', 'HEAD~1']))
  if (base === 'branch') {
    const main = await defaultBranch(cwd)
    return main ? line(await git(cwd, ['merge-base', 'HEAD', main])) : undefined
  }
  return line(await git(cwd, ['rev-parse', '--verify', '-q', 'HEAD']))
}

/** The empty tree: compares a repository without commits with nothing. */
const EMPTY_TREE = '4b825dc642cb6eb9a060e54bf8d69288fbee4904'

export async function changesIn(cwd: string, base = 'uncommitted'): Promise<ChangesInfo | undefined> {
  if (!line(await git(cwd, ['rev-parse', '--show-toplevel']))) return undefined
  const from = (await baseCommit(cwd, base)) ?? EMPTY_TREE
  const [numbers, names, others, head] = await Promise.all([
    git(cwd, ['diff', '--numstat', '-z', '--no-renames', from, '--', '.']),
    git(cwd, ['diff', '--name-status', '-z', '--no-renames', from, '--', '.']),
    git(cwd, ['ls-files', '-z', '--others', '--exclude-standard']),
    git(cwd, ['symbolic-ref', '--short', '-q', 'HEAD'])
  ])
  // `git diff` names files from the top of the repository, `ls-files` from the folder.
  const prefix = line(await git(cwd, ['rev-parse', '--show-prefix'])) ?? ''
  const local = (path: string): string => (prefix && path.startsWith(prefix) ? path.slice(prefix.length) : path)
  const files = new Map<string, ChangedFile>()
  for (const row of numbers.out.split('\0')) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]+)$/.exec(row)
    if (!match) continue
    const path = local(match[3]!)
    files.set(path, { path, status: 'modified', added: Number(match[1]) || 0, removed: Number(match[2]) || 0, ...(match[1] === '-' ? { binary: true } : {}) })
  }
  const status = names.out.split('\0')
  for (let i = 0; i + 1 < status.length; i += 2) {
    const file = files.get(local(status[i + 1]!))
    if (file) file.status = status[i] === 'A' ? 'added' : status[i] === 'D' ? 'deleted' : 'modified'
  }
  const untracked = others.out.split('\0').filter(Boolean)
  await Promise.all(
    untracked.slice(0, 500).map(async (path) => {
      const count = await countLines(join(cwd, path))
      files.set(path, { path, status: 'untracked', added: count ?? 0, removed: 0, ...(count === undefined ? { binary: true } : {}) })
    })
  )
  const list = [...files.values()].sort((a, b) => a.path.localeCompare(b.path))
  const branch = line(head)
  return {
    source: 'git', base, bases: BASES, files: list,
    added: list.reduce((n, f) => n + f.added, 0),
    removed: list.reduce((n, f) => n + f.removed, 0),
    ...(branch ? { branch } : {})
  }
}

async function countLines(path: string): Promise<number | undefined> {
  const info = await stat(path).catch(() => undefined)
  if (!info?.isFile() || info.size > MAX_DIFF) return undefined
  const bytes = await readFile(path)
  if (bytes.subarray(0, 8000).includes(0)) return undefined
  let count = 0
  for (const byte of bytes) if (byte === 10) count++
  return bytes.length && bytes[bytes.length - 1] !== 10 ? count + 1 : count
}

export async function diffOf(cwd: string, path: string, base = 'uncommitted'): Promise<DiffResult> {
  const tracked = (await git(cwd, ['ls-files', '--error-unmatch', '--', path])).code === 0
  const from = (await baseCommit(cwd, base)) ?? EMPTY_TREE
  const known = tracked || (await git(cwd, ['cat-file', '-e', `${from}:./${path.replaceAll('\\', '/')}`])).code === 0
  if (!known) {
    const file = join(cwd, path)
    const info = await stat(file).catch(() => undefined)
    if (!info) return { hunks: [], added: 0, removed: 0 }
    if (info.size > MAX_DIFF) return { hunks: [], tooLarge: true, added: 0, removed: 0 }
    const bytes = await readFile(file)
    if (bytes.subarray(0, 8000).includes(0)) return { hunks: [], binary: true, added: 0, removed: 0 }
    const text = bytes.toString('utf8')
    const lines = text.split('\n')
    if (lines[lines.length - 1] === '') lines.pop()
    return lines.length ? { hunks: [{ oldStart: 0, oldLines: 0, newStart: 1, newLines: lines.length, lines: lines.map((l) => `+${l.replace(/\r$/, '')}`) }], added: lines.length, removed: 0 } : { hunks: [], added: 0, removed: 0 }
  }
  const out = await git(cwd, ['diff', '--no-color', '--no-ext-diff', '--no-renames', '-U3', from, '--', path])
  if (out.out.length > MAX_DIFF) return { hunks: [], tooLarge: true, added: 0, removed: 0 }
  if (/^Binary files /m.test(out.out)) return { hunks: [], binary: true, added: 0, removed: 0 }
  return parsePatch(out.out)
}

export function parsePatch(patch: string): DiffResult {
  const hunks: PatchHunk[] = []
  let added = 0
  let removed = 0
  let current: PatchHunk | undefined
  for (const raw of patch.split('\n')) {
    const header = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(raw)
    if (header) {
      current = { oldStart: Number(header[1]), oldLines: Number(header[2] ?? 1), newStart: Number(header[3]), newLines: Number(header[4] ?? 1), lines: [] }
      hunks.push(current)
    } else if (current && /^[ +-]/.test(raw)) {
      current.lines.push(raw.replace(/\r$/, ''))
      if (raw[0] === '+') added++
      else if (raw[0] === '-') removed++
    } else if (raw.startsWith('diff --git')) current = undefined
  }
  return { hunks, added, removed }
}

// ---------------------------------------------------------------- worktrees

export interface NewWorktree {
  cwd: string
  base?: string
  prefix: string
  /** Folder for all worktrees; the project's own `.claude/worktrees` when empty. */
  location: string
  name: string
}

const safeName = (name: string): string =>
  name
    .normalize('NFKD')
    .replace(/[^\w-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 40)
    .replace(/-+$/, '') || 'task'

export async function createWorktree(options: NewWorktree): Promise<WorktreeInfo> {
  const top = line(await git(options.cwd, ['rev-parse', '--show-toplevel']))
  if (!top) throw new Error('This folder is not in a Git repository, so it cannot have a worktree.')
  const common = line(await git(options.cwd, ['rev-parse', '--path-format=absolute', '--git-common-dir']))
  const root = resolve(common && basename(common) === '.git' ? dirname(common) : top)
  if (!line(await git(root, ['rev-parse', '--verify', '-q', 'HEAD']))) throw new Error('This repository has no commits yet. Make a first commit, then a worktree can start from it.')

  const base = options.base || (await freshBase(root))
  const parent = options.location ? join(resolve(options.location), basename(root)) : join(root, '.claude', 'worktrees')
  const stem = safeName(options.name)
  let name = stem
  for (let n = 2; ; n++) {
    const taken = (await stat(join(parent, name)).catch(() => undefined)) || (await git(root, ['rev-parse', '--verify', '-q', `refs/heads/${options.prefix}${name}`])).code === 0
    if (!taken) break
    name = `${stem}-${n}`
  }
  const path = join(parent, name)
  const branch = `${options.prefix}${name}`
  await mkdir(parent, { recursive: true })
  const made = await git(root, ['worktree', 'add', '-b', branch, '--no-track', path, base], { timeout: 120_000 })
  if (made.code !== 0) throw new Error(`Git could not make the worktree: ${made.err.trim() || made.out.trim()}`)
  if (!options.location) await hideWorktrees(root)
  await copyIncluded(root, path)
  return { path, branch, base, root }
}

/** Newest state of the default branch; offline, the last known one is used. */
async function freshBase(root: string): Promise<string> {
  const main = await defaultBranch(root)
  if (main?.startsWith('origin/')) await git(root, ['fetch', '--quiet', 'origin', main.slice(7)], { timeout: 5_000 })
  return main ?? 'HEAD'
}

/** Keeps the worktree folder out of `git status` without touching .gitignore. */
async function hideWorktrees(root: string): Promise<void> {
  if ((await git(root, ['check-ignore', '-q', '.claude/worktrees/x'])).code === 0) return
  const exclude = line(await git(root, ['rev-parse', '--path-format=absolute', '--git-path', 'info/exclude']))
  if (!exclude) return
  const { appendFile } = await import('node:fs/promises')
  await mkdir(dirname(exclude), { recursive: true })
  await appendFile(exclude, '\n.claude/worktrees/\n')
}

/** Copies files named in `.worktreeinclude`, but only ones Git ignores. */
async function copyIncluded(root: string, target: string): Promise<void> {
  const list = join(root, '.worktreeinclude')
  if (!(await stat(list).catch(() => undefined))) return
  const wanted = await git(root, ['ls-files', '-z', '--others', '--ignored', `--exclude-from=${list}`])
  const names = wanted.out.split('\0').filter((n) => n && !n.startsWith('.claude/worktrees/'))
  if (names.length === 0) return
  const ignored = await git(root, ['check-ignore', '-z', '--stdin'], { input: names.join('\0') })
  for (const name of ignored.out.split('\0').filter(Boolean)) {
    const to = join(target, name)
    await mkdir(dirname(to), { recursive: true })
    await copyFile(join(root, name), to)
  }
}

export async function worktreeState(info: WorktreeInfo): Promise<WorktreeState> {
  const exists = (await stat(info.path).catch(() => undefined))?.isDirectory() === true
  if (!exists) return { path: info.path, branch: info.branch, changes: [], commits: 0, exists: false }
  const [status, ahead] = await Promise.all([
    git(info.path, ['status', '--porcelain', '--no-renames', '-z']),
    // Commits that exist on no other branch and on no remote would be lost.
    git(info.path, ['rev-list', '--count', 'HEAD', '--not', `--exclude=${info.branch}`, '--branches', '--remotes'])
  ])
  return {
    path: info.path, branch: info.branch, exists: true,
    changes: status.out.split('\0').filter((s) => s.length > 3).map((s) => s.slice(3)),
    commits: Number(ahead.out.trim()) || 0
  }
}

export async function removeWorktree(info: WorktreeInfo, force: boolean): Promise<void> {
  const removed = await git(info.root, ['worktree', 'remove', ...(force ? ['--force'] : []), info.path], { timeout: 120_000 })
  if (removed.code !== 0 && (await stat(info.path).catch(() => undefined))) throw new Error(`Git could not remove the worktree: ${removed.err.trim()}`)
  await git(info.root, ['worktree', 'prune'])
  // `-d` keeps a branch that still holds unmerged commits.
  await git(info.root, ['branch', force ? '-D' : '-d', info.branch])
}

export const samePath = async (a: string, b: string): Promise<boolean> => {
  const real = (p: string): Promise<string> => realpath(p).catch(() => resolve(p))
  return (await real(a)).toLowerCase() === (await real(b)).toLowerCase()
}

// A temporary home folder for tests of modules that read or write files. Import
// this first: where things live is settled when `src/main/paths.ts` is loaded.
// The real ~/.claude and the Claude app's folders stay out of reach this way.
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { afterAll } from 'vitest'

export const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'switchboard-unit-')))
export const home = join(dir, 'home')
export const claude = join(home, '.claude')
export const local = join(home, 'AppData', 'Local')
export const data = join(dir, 'data')

const fakes = resolve(import.meta.dirname, '..', 'fakes')
process.argv.push('--test-mode')
Object.assign(process.env, {
  SWITCHBOARD_HOME: home, SWITCHBOARD_CLAUDE_HOME: claude, SWITCHBOARD_LOCALAPPDATA: local, SWITCHBOARD_DATA: data,
  SWITCHBOARD_CLAUDE: join(fakes, 'fake-claude.mjs'), SWITCHBOARD_CSWAP: join(fakes, 'fake-cswap.mjs'), SWITCHBOARD_CODEX: join(fakes, 'fake-codex.mjs'), SWITCHBOARD_GH: join(fakes, 'fake-gh.mjs'),
  CLAUDE_CONFIG_DIR: claude, USERPROFILE: home, HOME: home, LOCALAPPDATA: local, APPDATA: join(home, 'AppData', 'Roaming'), ProgramFiles: join(dir, 'programs'),
  GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(home, '.gitconfig'), GIT_CEILING_DIRECTORIES: dir
})
for (const folder of [claude, local, data]) mkdirSync(folder, { recursive: true })
writeFileSync(join(home, '.gitconfig'), '[user]\n\tname = Test\n\temail = test@example.com\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n')
if (homedir() !== home) throw new Error('The temporary home folder is not in use, so these tests could reach real files.')

/** Writes a file with its folders and gives back its path. */
export const write = (path: string, text: string | Buffer): string => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
  return path
}
export const read = (path: string): string => readFileSync(path, 'utf8')
export const json = (path: string): any => JSON.parse(read(path))

/** Runs git in a folder, with an identity made up for the tests. */
export const git = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true }).trim()

/** A project folder with invented files, as a repository with one commit when `repo` is set. */
export function project(name: string, files: Record<string, string> = {}, repo = false): string {
  const folder = join(dir, 'projects', name)
  mkdirSync(folder, { recursive: true })
  for (const [path, text] of Object.entries(files)) write(join(folder, path), text)
  if (repo) {
    git(folder, 'init', '-q')
    git(folder, 'add', '-A')
    git(folder, 'commit', '-q', '--allow-empty', '-m', 'Start')
  }
  return folder
}

export const until = async (what: () => boolean, ms = 5000): Promise<void> => {
  for (const end = Date.now() + ms; !what(); await new Promise((r) => setTimeout(r, 25))) if (Date.now() > end) throw new Error(`Waited ${ms} ms in vain for ${what}`)
}

/**
 * `node:fs/promises` that knows nothing outside the temporary folder, for code that looks through
 * all folders above a project: those are my real ones. Use it with `vi.mock('node:fs/promises', ...)`.
 */
export function fenced<T extends object>(real: T): T {
  const fence = (value: unknown): unknown =>
    typeof value !== 'function' ? value : (path: unknown, ...rest: unknown[]) => (typeof path === 'string' && !resolve(path).toLowerCase().startsWith(dir.toLowerCase()) ? Promise.reject(Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' })) : value(path, ...rest))
  return { ...real, ...Object.fromEntries(['stat', 'lstat', 'readFile', 'readdir', 'open', 'writeFile', 'mkdir', 'copyFile', 'cp', 'rm', 'rename'].map((name) => [name, fence((real as Record<string, unknown>)[name])])) }
}

afterAll(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }))

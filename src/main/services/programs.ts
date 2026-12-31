// Finds out how to start a program by name without handing a string to a shell.
import { existsSync, readFileSync } from 'node:fs'
import { dirname, extname, isAbsolute, join, resolve } from 'node:path'
import { onPath } from '../paths.ts'
import { run } from './run.ts'

export interface Startable {
  file: string
  args: string[]
  /** The last argument is already quoted for cmd.exe. */
  verbatim?: boolean
}

const extensions = ['.exe', '.cmd', '.bat', '']

function find(name: string, cwd: string): string | undefined {
  if (/[\\/]/.test(name) || isAbsolute(name)) {
    const base = resolve(cwd, name)
    return extensions.map((e) => base + e).find((p) => existsSync(p))
  }
  const local = join(cwd, 'node_modules', '.bin', `${name}.cmd`)
  return onPath(name) ?? (existsSync(local) ? local : undefined)
}

/** npm writes small .cmd files that start a script with Node. The script can be started directly. */
function scriptBehind(file: string): string | undefined {
  const text = readFileSync(file, 'utf8')
  const found = [...text.matchAll(/%(?:~dp0|dp0%)\\?([^"%\r\n]+\.[cm]?js)"/gi)].map((m) => join(dirname(file), m[1]!)).filter((p) => existsSync(p))
  return found.at(-1)
}

const quoteForCmd = (value: string): string => `"${value.replace(/(\\*)"/g, '$1$1\\"').replace(/(\\*)$/, '$1$1')}"`.replace(/([()\][%!^"`<>&|;, *?])/g, '^$1')

export function startable(name: string, args: string[], cwd: string): Startable {
  const file = find(name, cwd)
  if (!file) throw new Error(`The program "${name}" was not found.`)
  if (!/^\.(cmd|bat)$/i.test(extname(file))) return { file, args }
  const script = scriptBehind(file)
  const node = onPath('node')
  if (script && node) return { file: node, args: [script, ...args] }
  // Real batch files only run in cmd.exe; every part is quoted by itself.
  return { file: process.env['ComSpec'] ?? 'cmd.exe', args: ['/d', '/s', '/c', `"${[quoteForCmd(file), ...args.map(quoteForCmd)].join(' ')}"`], verbatim: true }
}

/** Ends a program and everything it started. */
export async function endTree(pid: number): Promise<void> {
  await run('taskkill', ['/PID', String(pid), '/T', '/F'], { timeout: 10_000 })
}

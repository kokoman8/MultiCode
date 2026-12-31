// Starts other programs. Arguments are always a list, never a shell string.
import { execFile, type ExecFileOptions } from 'node:child_process'

export interface Outcome {
  code: number
  out: string
  err: string
  /** Set when the program could not be started or ran out of time. */
  failure?: 'missing' | 'timeout' | 'failed'
}

/** Stand-ins used in tests are scripts, which only Node can start. */
export const startWith = (file: string, args: string[]): { file: string; args: string[] } => (file.endsWith('.mjs') ? { file: 'node', args: [file, ...args] } : { file, args })

export function run(file: string, args: string[], options: { cwd?: string; timeout?: number; env?: Record<string, string>; input?: string; signal?: AbortSignal } = {}): Promise<Outcome> {
  return new Promise((resolve) => {
    const settings: ExecFileOptions = {
      windowsHide: true,
      maxBuffer: 64 * 1024 * 1024,
      timeout: options.timeout ?? 30_000,
      ...(options.cwd ? { cwd: options.cwd } : {}),
      ...(options.env ? { env: options.env } : {}),
      ...(options.signal ? { signal: options.signal } : {})
    }
    const start = startWith(file, args)
    const child = execFile(start.file, start.args, { ...settings, encoding: 'utf8' }, (error, stdout, stderr) => {
      const out = String(stdout)
      const err = String(stderr)
      if (!error) return resolve({ code: 0, out, err })
      const e = error as NodeJS.ErrnoException & { killed?: boolean; code?: string | number }
      if (e.code === 'ENOENT') return resolve({ code: -1, out, err: err || `${file} was not found`, failure: 'missing' })
      if (e.killed) return resolve({ code: -1, out, err: err || 'It took too long.', failure: 'timeout' })
      resolve(typeof e.code === 'number' ? { code: e.code, out, err } : { code: -1, out, err: err || e.message, failure: 'failed' })
    })
    // A program that has already ended closes its input; that is no problem here.
    child.stdin?.on('error', () => {})
    child.stdin?.end(options.input ?? '')
  })
}

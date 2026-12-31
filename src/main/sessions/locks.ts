// Tells whether another program has a chat open.
// Each running CLI process keeps a small file with its process ID and the chat
// it has open. Only those files are read; key files next to them are not.
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { claudeHome } from '../paths.ts'

export interface Lock {
  sessionId: string
  pid: number
  app: string
  since?: number
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    // EPERM means it exists but belongs to someone else.
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

const appName = (entrypoint: string): string => {
  if (/desktop/i.test(entrypoint)) return 'the Claude app'
  if (/vscode|ide/i.test(entrypoint)) return 'your editor'
  if (/^sdk/i.test(entrypoint)) return 'another program'
  return 'a terminal'
}

export class Locks {
  /** Process IDs of the CLI processes MultiCode itself runs. */
  readonly own = new Set<number>()

  async all(): Promise<Lock[]> {
    const folder = join(claudeHome, 'sessions')
    const names = (await readdir(folder).catch(() => [])).filter((n) => /^\d+\.json$/.test(n))
    const locks = await Promise.all(
      names.map(async (name): Promise<Lock | undefined> => {
        try {
          const raw = JSON.parse(await readFile(join(folder, name), 'utf8')) as Record<string, unknown>
          const pid = Number(raw['pid'])
          if (!pid || this.own.has(pid) || typeof raw['sessionId'] !== 'string' || !alive(pid)) return undefined
          return { sessionId: raw['sessionId'], pid, app: appName(String(raw['entrypoint'] ?? '')), ...(typeof raw['startedAt'] === 'number' ? { since: raw['startedAt'] } : {}) }
        } catch {
          return undefined
        }
      })
    )
    return locks.filter((l) => l !== undefined)
  }

  async holder(sessionId: string): Promise<Lock | undefined> {
    return (await this.all()).find((l) => l.sessionId === sessionId)
  }
}

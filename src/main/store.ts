// Small JSON files with atomic, delayed writes and one backup.
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export class JsonStore<T extends object> {
  readonly path: string
  value: T
  /** Set when the file could not be read and the backup or defaults were used. */
  problem?: string
  private timer: NodeJS.Timeout | undefined
  private failed = 0

  constructor(path: string, defaults: T) {
    this.path = path
    this.value = this.load(defaults)
  }

  private load(defaults: T): T {
    for (const file of [this.path, `${this.path}.bak`]) {
      if (!existsSync(file)) continue
      try {
        const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<T>
        if (parsed && typeof parsed === 'object') return { ...defaults, ...parsed }
      } catch (error) {
        this.problem = `${file}: ${(error as Error).message}`
      }
    }
    return structuredClone(defaults)
  }

  /** Saves soon; several changes in a row become one write. */
  save(): void {
    if (this.timer) return
    this.timer = setTimeout(() => this.attempt(), 250)
  }

  /** Windows refuses to replace a file while another program reads it, so a failed write is tried again. */
  private attempt(): void {
    try {
      this.flush()
      this.failed = 0
    } catch (error) {
      this.timer = setTimeout(() => this.attempt(), Math.min(250 * 2 ** this.failed, 5000))
      // Not a short lock: say so once, and go on trying.
      if (++this.failed === 8) throw error
    }
  }

  flush(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = undefined
    mkdirSync(dirname(this.path), { recursive: true })
    const temporary = `${this.path}.tmp`
    writeFileSync(temporary, JSON.stringify(this.value, null, 1))
    if (existsSync(this.path)) copyFileSync(this.path, `${this.path}.bak`)
    renameSync(temporary, this.path)
  }

  update(change: (value: T) => void): void {
    change(this.value)
    this.save()
  }

  /** Writes now if a change is still waiting. */
  close(): void {
    if (!this.timer) return
    for (let tries = 1; ; tries++) {
      try {
        return this.flush()
      } catch (error) {
        if (tries === 20) throw error
        // The app is quitting: wait here for the other program, for a second at most.
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 50)
      }
    }
  }
}

// Messages of Codex chats, kept as one JSON line each.
import { appendFile, mkdir, readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import type { TimelineItem } from '../../shared/types.ts'

export class OwnLog {
  private readonly folder: string

  constructor(folder: string) {
    this.folder = folder
  }

  private path(id: string): string {
    if (!/^[\w-]+$/.test(id)) throw new Error('Not a chat ID.')
    return join(this.folder, `${id}.jsonl`)
  }

  async read(id: string): Promise<TimelineItem[]> {
    const text = await readFile(this.path(id), 'utf8').catch(() => '')
    const items = new Map<string, TimelineItem>()
    for (const line of text.split('\n')) {
      if (!line) continue
      try {
        const item = JSON.parse(line) as TimelineItem
        items.set(item.id, item)
      } catch {
        // A line cut off by a crash loses only itself.
      }
    }
    return [...items.values()]
  }

  async append(id: string, items: TimelineItem[]): Promise<void> {
    if (items.length === 0) return
    await mkdir(this.folder, { recursive: true })
    await appendFile(this.path(id), items.map((i) => JSON.stringify(i) + '\n').join(''))
  }

  async remove(id: string): Promise<void> {
    await rm(this.path(id), { force: true })
  }
}

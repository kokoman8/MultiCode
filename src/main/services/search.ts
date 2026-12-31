import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { SearchHit, SessionMeta } from '../../shared/types.ts'
import type { FromWorker, SearchFile, ToWorker } from './search-worker.ts'

export class Search {
  private readonly worker: Worker
  private readonly waiting = new Map<number, (message: Extract<FromWorker, { type: 'hits' }>) => void>()
  private ticket = 0
  private indexed = 0
  private dead = false
  private readonly files: () => SearchFile[]

  /** `files` lists what can be searched. */
  constructor(folder: string, script: string, files: () => SearchFile[]) {
    this.files = files
    this.worker = new Worker(script, { workerData: { path: join(folder, 'search.db') } })
    this.worker.on('message', (message: FromWorker) => {
      if (message.type !== 'hits') return
      this.waiting.get(message.ticket)?.(message)
      this.waiting.delete(message.ticket)
    })
    // Search is an extra: when it fails the rest goes on, and titles are still found.
    this.worker.on('error', () => {
      this.dead = true
      for (const done of this.waiting.values()) done({ type: 'hits', ticket: 0, hits: [], left: 0 })
      this.waiting.clear()
    })
  }

  private post(message: ToWorker): void {
    this.worker.postMessage(message)
  }

  /** Reads what is new since the last time. */
  index(): void {
    this.indexed = Date.now()
    this.post({ type: 'index', files: this.files() })
  }

  remove(id: string): void {
    this.post({ type: 'remove', id })
  }

  /** Matches in titles first, then in what was said. `metas` is the list I can see. */
  async find(query: string, metas: SessionMeta[], ownerOf: (id: string) => string, limit = 60): Promise<{ hits: SearchHit[]; indexing?: number }> {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    if (words.length === 0) return { hits: [] }
    if (Date.now() - this.indexed > 3000) this.index()
    const byId = new Map(metas.map((m) => [m.id, m]))
    const hits: SearchHit[] = metas
      .filter((m) => words.every((w) => m.title.toLowerCase().includes(w)))
      .map((m) => ({ sessionId: m.id, title: m.title, project: m.project, snippet: '', role: 'title', at: m.updatedAt }))
    const ticket = ++this.ticket
    const found = await new Promise<Extract<FromWorker, { type: 'hits' }>>((resolve) => {
      if (this.dead) return resolve({ type: 'hits', ticket, hits: [], left: 0 })
      this.waiting.set(ticket, resolve)
      this.post({ type: 'search', ticket, query, limit: limit * 2 })
    })
    const seen = new Set(hits.map((h) => h.sessionId))
    for (const hit of found.hits) {
      const meta = byId.get(ownerOf(hit.id))
      if (!meta) continue
      if (seen.has(meta.id)) {
        const title = hits.find((h) => h.sessionId === meta.id)
        if (title && !title.snippet) title.snippet = hit.snippet
        continue
      }
      seen.add(meta.id)
      hits.push({ sessionId: meta.id, title: meta.title, project: meta.project, snippet: hit.snippet, role: hit.role, at: hit.at || meta.updatedAt })
    }
    return { hits: hits.slice(0, limit), ...(found.left > 0 ? { indexing: found.left } : {}) }
  }

  close(): void {
    this.post({ type: 'close' })
  }
}

// Tokens and costs per chat and in total. The counting happens in a worker.
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { ChatStats, ModelUse, TokenCount } from '../../shared/types.ts'
import { JsonStore } from '../store.ts'
import type { FromStats, LiveCost, StatsFile, ToStats } from './stats-worker.ts'

type Outgoing = ToStats extends infer M ? (M extends { ticket: number } ? Omit<M, 'ticket'> : never) : never

export class Stats {
  private readonly worker: Worker
  private readonly waiting = new Map<number, (message: FromStats) => void>()
  private ticket = 0
  private dead: string | undefined
  private readonly live = new Map<string, LiveCost>()
  /** Codex keeps running totals per conversation; what each model added is kept here. */
  private readonly codex: JsonStore<{ chats: Record<string, { last: TokenCount; models: Record<string, TokenCount> }> }>

  constructor(folder: string, script: string) {
    this.codex = new JsonStore(join(folder, 'codex-tokens.json'), { chats: {} })
    this.worker = new Worker(script, { workerData: { path: join(folder, 'stats.db') } })
    this.worker.on('message', (message: FromStats) => {
      this.waiting.get(message.ticket)?.(message)
      this.waiting.delete(message.ticket)
    })
    this.worker.on('error', (error: Error) => {
      this.dead = error.message
      for (const [ticket, done] of this.waiting) done({ ticket, left: 0, stats: { models: [], chats: 0, error: error.message } })
      this.waiting.clear()
    })
  }

  private ask(message: Outgoing): Promise<FromStats> {
    const ticket = ++this.ticket
    return new Promise((resolve) => {
      if (this.dead) return resolve({ ticket, left: 0, stats: { models: [], chats: 0, error: this.dead } })
      this.waiting.set(ticket, resolve)
      this.worker.postMessage({ ...message, ticket } as ToStats)
    })
  }

  /** What the running CLI reports at the end of a turn. */
  cost(claudeId: string, usage: Record<string, Record<string, unknown>>): void {
    const n = (value: unknown): number => (typeof value === 'number' ? value : 0)
    const models = Object.entries(usage).map(([model, u]) => ({ model, input: n(u['inputTokens']), cacheRead: n(u['cacheReadInputTokens']), cacheWrite: n(u['cacheCreationInputTokens']), output: n(u['outputTokens']), usd: n(u['costUSD']) }))
    if (models.length) this.live.set(claudeId, { id: claudeId, models })
  }

  codexTokens(chatId: string, model: string, total: TokenCount): void {
    const chat = (this.codex.value.chats[chatId] ??= { last: { input: 0, cached: 0, output: 0 }, models: {} })
    const again = total.input < chat.last.input || total.output < chat.last.output
    const old = again ? { input: 0, cached: 0, output: 0 } : chat.last
    const use = (chat.models[model] ??= { input: 0, cached: 0, output: 0 })
    for (const key of ['input', 'cached', 'output'] as const) use[key] += Math.max(0, total[key] - old[key])
    chat.last = total
    this.codex.save()
  }

  private codexOf(chatId: string): ModelUse[] {
    return Object.entries(this.codex.value.chats[chatId]?.models ?? {}).map(([model, u]) => ({ model, provider: 'codex', input: u.input - u.cached, cacheRead: u.cached, cacheWrite: 0, output: u.output, recordedUsd: 0, estimatedUsd: 0, unpriced: true }))
  }

  async chat(chatId: string, file: StatsFile | undefined): Promise<ChatStats> {
    const own = this.codexOf(chatId)
    if (!file) return { models: own, chats: 1 }
    const live = this.live.get(file.id)
    const { stats } = await this.ask({ type: 'chat', file, ...(live ? { live } : {}) })
    return { ...stats, models: [...stats.models, ...own] }
  }

  async all(files: StatsFile[]): Promise<ChatStats> {
    const { stats, left } = await this.ask({ type: 'all', files, live: [...this.live.values()] })
    const own = new Map<string, ModelUse>()
    for (const id of Object.keys(this.codex.value.chats)) for (const m of this.codexOf(id)) {
      const had = own.get(m.model)
      if (had) (had.input += m.input, had.cacheRead += m.cacheRead, had.output += m.output)
      else own.set(m.model, m)
    }
    return { ...stats, models: [...stats.models, ...own.values()], ...(left > 0 ? { left } : {}) }
  }

  close(): void {
    this.codex.flush()
    if (!this.dead) this.worker.postMessage({ type: 'close' } satisfies ToStats)
  }
}

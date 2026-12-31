// Token counts and cost estimates, from what the CLI wrote down.
import type { ModelUse } from './types.ts'

export interface Counted { model: string; input: number; cacheRead: number; cacheWrite: number; output: number; usd?: number }

/** "claude-opus-5-6[1m]" and "claude-haiku-4-5-20251001" are the models without the ending. */
export const modelKey = (id: string): string => id.replace(/\[.*\]$/, '').replace(/-\d{8}$/, '')

const KINDS = ['input', 'cacheRead', 'cacheWrite', 'output'] as const

/**
 * Published prices in dollars per million tokens: in, cache read, out. Writing
 * to the cache costs 1.25 times the input for five minutes and twice for an hour.
 * From platform.claude.com/docs/en/about-claude/pricing, read on 31 December 2026.
 */
const PRICES: Record<string, [number, number, number]> = {
  'claude-fable-5-2': [8, 0.2, 40], 'claude-fable-5-1': [10, 0.25, 50], 'claude-fable-5': [10, 1, 50],
  'claude-opus-5-6': [4, 0.2, 20], 'claude-opus-5-5': [4, 0.2, 20], 'claude-opus-5': [5, 0.5, 25],
  'claude-opus-4-8': [5, 0.5, 25], 'claude-opus-4-7': [5, 0.5, 25], 'claude-opus-4-6': [5, 0.5, 25], 'claude-opus-4-5': [5, 0.5, 25],
  'claude-sonnet-5-6': [2, 0.1, 10], 'claude-sonnet-5-5': [2, 0.1, 10], 'claude-sonnet-5': [2, 0.2, 10],
  'claude-sonnet-4-6': [3, 0.3, 15], 'claude-sonnet-4-5': [3, 0.3, 15],
  'claude-haiku-5-5': [0.1, 0.01, 0.5], 'claude-haiku-4-5': [1, 0.1, 5]
}

/** What one answer costs at API prices; undefined for a model without a known price. */
export function priceOf(a: Counted & { shortWrite?: number; fast?: boolean }): number | undefined {
  const model = modelKey(a.model)
  const price = PRICES[model]
  if (!price) return undefined
  // Haiku 5.5 costs five times as much from 100,000 tokens on; fast mode doubles the price.
  const factor = (model === 'claude-haiku-5-5' && a.input + a.cacheRead + a.cacheWrite > 100_000 ? 5 : 1) * (a.fast ? 2 : 1)
  const short = Math.min(a.shortWrite ?? 0, a.cacheWrite)
  return ((a.input + short * 1.25 + (a.cacheWrite - short) * 2) * price[0] + a.cacheRead * price[1] + a.output * price[2]) * factor / 1e6
}

const size = (c: Counted): number => KINDS.reduce((n, k) => n + c[k], 0)

function merge(rows: Counted[]): Map<string, Counted> {
  const all = new Map<string, Counted>()
  for (const row of rows) {
    const model = modelKey(row.model)
    const had = all.get(model)
    if (!had) all.set(model, { model, input: row.input, cacheRead: row.cacheRead, cacheWrite: row.cacheWrite, output: row.output, ...(typeof row.usd === 'number' ? { usd: row.usd } : {}) })
    else {
      for (const k of KINDS) had[k] += row[k]
      if (row.usd !== undefined && row.usd !== null) had.usd = (had.usd ?? 0) + row.usd
    }
  }
  return all
}

/** `answers` is what was counted and priced here, `costs` what the CLI recorded for the same chats. */
export function addUp(answers: Counted[], costs: Counted[]): ModelUse[] {
  const [counted, recorded] = [merge(answers), merge(costs)]
  return [...new Set([...counted.keys(), ...recorded.keys()])].flatMap((model): ModelUse[] => {
    const a = counted.get(model)
    const c = recorded.get(model)
    // The CLI also uses models for small jobs that are not in the chat, such as naming it.
    const use = !a || (c && size(c) > size(a)) ? c! : a
    if (size(use) === 0) return []
    const recordedUsd = c?.usd ?? 0
    const row: ModelUse = { model, input: use.input, cacheRead: use.cacheRead, cacheWrite: use.cacheWrite, output: use.output, recordedUsd, estimatedUsd: 0 }
    // The records have gaps; what the answers cost beyond them is the estimate.
    if (a?.usd !== undefined) row.estimatedUsd = a.usd - recordedUsd > (recordedUsd ? Math.max(0.005, a.usd * 0.01) : 0) ? a.usd - recordedUsd : 0
    else if (a && size(a) > size(c ?? { ...a, input: 0, cacheRead: 0, cacheWrite: 0, output: 0 }) * 1.01) row.unpriced = true
    return [row]
  }).sort((x, y) => y.recordedUsd + y.estimatedUsd - x.recordedUsd - x.estimatedUsd || size({ ...y }) - size({ ...x }))
}

export const inOf = (m: ModelUse): number => m.input + m.cacheRead + m.cacheWrite

export interface Totals { in: number; cached: number; out: number; recordedUsd: number; estimatedUsd: number; unpriced: boolean }
export const totalsOf = (models: ModelUse[]): Totals => models.reduce<Totals>((t, m) => ({
  in: t.in + inOf(m), cached: t.cached + m.cacheRead, out: t.out + m.output, recordedUsd: t.recordedUsd + m.recordedUsd, estimatedUsd: t.estimatedUsd + m.estimatedUsd, unpriced: t.unpriced || m.unpriced === true
}), { in: 0, cached: 0, out: 0, recordedUsd: 0, estimatedUsd: 0, unpriced: false })

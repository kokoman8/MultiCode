import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { Stats } from '../../src/main/services/stats.ts'
import { addUp, modelKey, priceOf, totalsOf, type Counted } from '../../src/shared/stats.ts'

const use = (model: string, input: number, output: number, usd?: number): Counted => ({ model, input, cacheRead: 0, cacheWrite: 0, output, ...(usd === undefined ? {} : { usd }) })

describe('adding up', () => {
  it('takes endings off model names', () => {
    expect(modelKey('claude-opus-5-6[1m]')).toBe('claude-opus-5-6')
    expect(modelKey('claude-haiku-4-5-20251001')).toBe('claude-haiku-4-5')
  })
  it('prices answers like the published list', () => {
    const a = { model: 'claude-opus-5-5', input: 1e6, cacheRead: 1e6, cacheWrite: 2e6, output: 1e6 }
    expect(priceOf(a)).toBeCloseTo(4 + 0.2 + 16 + 20)
    expect(priceOf({ ...a, shortWrite: 1e6 })).toBeCloseTo(4 + 0.2 + 5 + 8 + 20)
    expect(priceOf({ ...a, fast: true })).toBeCloseTo(80.4)
    expect(priceOf(use('claude-haiku-5-5', 100_000, 0))).toBeCloseTo(0.01)
    expect(priceOf(use('claude-haiku-5-5', 200_000, 0))).toBeCloseTo(0.1)
    expect(priceOf(use('new', 1, 1))).toBeUndefined()
  })
  it('uses the recorded cost and estimates only the gap', () => {
    expect(addUp([use('a', 1000, 0, 5)], [use('a', 400, 0, 2)])[0]).toMatchObject({ input: 1000, recordedUsd: 2, estimatedUsd: 3 })
    expect(addUp([use('a', 1000, 0, 5)], [use('a', 1100, 0, 6)])[0]).toMatchObject({ input: 1100, recordedUsd: 6, estimatedUsd: 0 })
  })
  it('never makes up a price', () => {
    expect(addUp([use('new', 1000, 10)], [])[0]).toMatchObject({ recordedUsd: 0, estimatedUsd: 0, unpriced: true })
  })
  it('adds up all models', () => {
    expect(totalsOf(addUp([use('a', 10, 1), use('b', 20, 2)], []))).toMatchObject({ in: 30, out: 3, unpriced: true })
  })
})

describe('reading chats', () => {
  const folder = mkdtempSync(join(tmpdir(), 'sb-stats-'))
  let stats: Stats
  const answer = (id: string, input: number, output: number, model = 'claude-opus-5-6'): string => JSON.stringify({ parentUuid: null, type: 'assistant', message: { id, model, usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } })
  const cost = (input: number, output: number, usd: number, start = 1): string => JSON.stringify({ type: 'cost-state', sessionId: 's', totalCostUSD: usd, startTime: start, modelUsage: { 'claude-opus-5-6': { inputTokens: input, outputTokens: output, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: usd } } })
  const file = (id: string, ...lines: string[]) => {
    const path = join(folder, `${id}.jsonl`)
    writeFileSync(path, lines.join('\n') + '\n')
    return { id, path }
  }
  beforeAll(() => {
    stats = new Stats(folder, join(import.meta.dirname, '../../src/main/services/stats-worker.ts'))
  })
  afterAll(async () => {
    stats.close()
    await new Promise((r) => setTimeout(r, 200))
    rmSync(folder, { recursive: true, force: true })
  })

  it('counts an answer once, however many lines it has, and goes on where it stopped', async () => {
    const one = file('one', answer('m1', 100, 5), answer('m1', 100, 50), cost(100, 50, 1), answer('m2', 100, 50))
    let [m] = (await stats.chat('one', one)).models
    expect(m).toMatchObject({ model: 'claude-opus-5-6', input: 200, output: 100, recordedUsd: 1 })
    expect(m!.estimatedUsd).toBe(0)
    // Half a line is left for the next time.
    appendFileSync(one.path, answer('m3', 100, 50).slice(0, 40))
    expect((await stats.chat('one', one)).models[0]!.input).toBe(200)
    appendFileSync(one.path, answer('m3', 100, 50).slice(40) + '\n' + cost(300, 150, 3) + '\n')
    ;[m] = (await stats.chat('one', one)).models
    expect(m).toMatchObject({ input: 300, recordedUsd: 3, estimatedUsd: 0 })
  })

  it('includes agents, and counts what a copied chat shares only once in the total', async () => {
    mkdirSync(join(folder, 'copy', 'subagents'), { recursive: true })
    writeFileSync(join(folder, 'copy', 'subagents', 'agent-1.jsonl'), answer('h1', 1000, 10, 'claude-haiku-4-5-20251001') + '\n')
    const copy = file('copy', answer('m1', 100, 50), cost(100, 50, 1), answer('m9', 100, 50), cost(200, 100, 2))
    const own = await stats.chat('copy', copy)
    expect(own.models).toHaveLength(2)
    expect(totalsOf(own.models)).toMatchObject({ in: 1200, out: 110, recordedUsd: 2 })
    const all = await stats.all([{ id: 'one', path: join(folder, 'one.jsonl') }, copy])
    // Chat one cost 3 and the copy added 1 of its own.
    expect(all.chats).toBe(2)
    expect(totalsOf(all.models)).toMatchObject({ in: 1400, recordedUsd: 4 })
  })

  it('fills gaps in the records with the published price', async () => {
    const gap = file('gap', answer('g1', 1e6, 0), cost(1e6, 0, 4, 3), answer('g2', 1e6, 1e5), answer('g3', 5, 5, 'claude-next-9'))
    const [opus, next] = (await stats.chat('gap', gap)).models
    expect(opus).toMatchObject({ recordedUsd: 4 })
    expect(opus!.estimatedUsd).toBeCloseTo(6)
    expect(next).toMatchObject({ unpriced: true, estimatedUsd: 0 })
  })

  it('starts again when the running total does', async () => {
    const again = file('again', answer('r1', 100, 50), cost(100, 50, 1, 5), answer('r2', 100, 50), cost(100, 50, 1, 6), cost(40, 20, 0.4, 7))
    expect((await stats.chat('again', again)).models[0]!.recordedUsd).toBeCloseTo(1.4)
  })

  it('believes the running process when it knows more', async () => {
    const live = file('live', answer('l1', 100, 50))
    stats.cost('live', { 'claude-opus-5-6': { inputTokens: 120, outputTokens: 50, cacheReadInputTokens: 0, cacheCreationInputTokens: 0, costUSD: 7 } })
    expect((await stats.chat('live', live)).models[0]).toMatchObject({ input: 120, recordedUsd: 7, estimatedUsd: 0 })
    expect(totalsOf((await stats.all([live])).models).recordedUsd).toBeCloseTo(3 + 1 + 4 + 1.4 + 7)
  })

  it('turns the running totals of Codex into tokens per model', async () => {
    stats.codexTokens('gpt', 'gpt-a', { input: 100, cached: 60, output: 10 })
    stats.codexTokens('gpt', 'gpt-b', { input: 300, cached: 200, output: 30 })
    stats.codexTokens('gpt', 'gpt-b', { input: 50, cached: 0, output: 5 })
    const { models } = await stats.chat('gpt', undefined)
    expect(models).toMatchObject([{ model: 'gpt-a', input: 40, cacheRead: 60, output: 10, provider: 'codex' }, { model: 'gpt-b', input: 110, cacheRead: 140, output: 25 }])
  })
})

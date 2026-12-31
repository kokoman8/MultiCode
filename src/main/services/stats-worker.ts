// Counts tokens and costs over all chats, in its own thread.
//
// Two sources, both written by the CLI: every answer carries its token usage,
// and from time to time the CLI writes down what the chat has cost so far
// ("cost-state"). Those records have gaps, so tokens are counted from the
// answers, and the gaps are filled with the published prices. A copied chat contains the answers and records of the
// first one; identical ones count once in the total.
import { readdir, open, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { setTimeout } from 'node:timers/promises'
import { parentPort, workerData } from 'node:worker_threads'
import type { ChatStats, ModelUse } from '../../shared/types.ts'
import { addUp, priceOf, type Counted } from '../../shared/stats.ts'

export interface StatsFile { id: string; path: string }
/** What the running CLI process said last about a chat. */
export interface LiveCost { id: string; models: Counted[] }
export type ToStats = { type: 'chat'; ticket: number; file: StatsFile; live?: LiveCost } | { type: 'all'; ticket: number; files: StatsFile[]; live: LiveCost[] } | { type: 'close' }
export type FromStats = { ticket: number; stats: ChatStats; left: number }

const CHUNK = 4 * 1024 * 1024
const db = new DatabaseSync((workerData as { path: string }).path)
db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;
  CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, chat TEXT NOT NULL, offset INTEGER NOT NULL, state TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS answers (chat TEXT, id TEXT, model TEXT, input INTEGER, cacheRead INTEGER, cacheWrite INTEGER, output INTEGER, usd REAL, PRIMARY KEY (chat, id)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS costs (chat TEXT, key TEXT, model TEXT, input INTEGER, cacheRead INTEGER, cacheWrite INTEGER, output INTEGER, usd REAL, PRIMARY KEY (chat, key, model)) WITHOUT ROWID;
  CREATE INDEX IF NOT EXISTS answers_id ON answers (id);`)
const known = db.prepare('SELECT offset, state FROM files WHERE path = ?')
const setFile = db.prepare('INSERT INTO files (path, chat, offset, state) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET offset = excluded.offset, state = excluded.state')
const addAnswer = db.prepare('INSERT INTO answers VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(chat, id) DO UPDATE SET input = max(input, excluded.input), cacheRead = max(cacheRead, excluded.cacheRead), cacheWrite = max(cacheWrite, excluded.cacheWrite), output = max(output, excluded.output), usd = max(usd, excluded.usd)')
const addCost = db.prepare('INSERT OR REPLACE INTO costs VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
const SUMS = 'sum(input) AS input, sum(cacheRead) AS cacheRead, sum(cacheWrite) AS cacheWrite, sum(output) AS output'
const answersOf = db.prepare(`SELECT model, ${SUMS}, sum(usd) AS usd FROM answers WHERE chat = ? GROUP BY model`)
const costsOf = db.prepare(`SELECT model, ${SUMS}, sum(usd) AS usd FROM costs WHERE chat = ? GROUP BY model`)
const allAnswers = db.prepare(`SELECT model, ${SUMS}, sum(usd) AS usd FROM (SELECT id, model, max(input) AS input, max(cacheRead) AS cacheRead, max(cacheWrite) AS cacheWrite, max(output) AS output, max(usd) AS usd FROM answers GROUP BY id) GROUP BY model`)
const allCosts = db.prepare(`SELECT model, ${SUMS}, sum(usd) AS usd FROM (SELECT * FROM costs GROUP BY key, model) GROUP BY model`)
const chatCount = db.prepare('SELECT count(DISTINCT chat) AS n FROM answers')

type Raw = Record<string, any>
type Row = Counted

const num = (value: unknown): number => (typeof value === 'number' && Number.isFinite(value) ? value : 0)

/** The last record of a file, to get from running totals to what was added. */
type State = Record<string, Counted>

function readLine(line: Buffer, chat: string, state: State): State {
  const head = line.toString('latin1', 0, 60)
  const cost = head.startsWith('{"type":"cost-state"')
  if (!cost && (head.startsWith('{"type":"user"') || !line.includes('"usage":{'))) return state
  let json: Raw
  try {
    json = JSON.parse(line.toString('utf8')) as Raw
  } catch {
    return state
  }
  if (!cost) {
    const usage = json['message']?.['usage'] as Raw | undefined
    const id = json['message']?.['id'] ?? json['uuid']
    const model = String(json['message']?.['model'] ?? '')
    if (json['type'] !== 'assistant' || !usage || !id || !model || model.startsWith('<')) return state
    const use = { model, input: num(usage['input_tokens']), cacheRead: num(usage['cache_read_input_tokens']), cacheWrite: num(usage['cache_creation_input_tokens']), output: num(usage['output_tokens']) }
    const usd = priceOf({ ...use, shortWrite: num(usage['cache_creation']?.['ephemeral_5m_input_tokens']), fast: usage['speed'] === 'fast' })
    addAnswer.run(chat, String(id), model, use.input, use.cacheRead, use.cacheWrite, use.output, usd ?? null)
    return state
  }
  const next: State = {}
  for (const [model, u] of Object.entries((json['modelUsage'] ?? {}) as Record<string, Raw>)) {
    next[model] = { model, input: num(u['inputTokens']), cacheRead: num(u['cacheReadInputTokens']), cacheWrite: num(u['cacheCreationInputTokens']), output: num(u['outputTokens']), usd: num(u['costUSD']) }
  }
  for (const now of Object.values(next)) {
    // The running total started again from zero when it got smaller.
    const before = state[now.model]
    const old = before && now.usd! >= before.usd! && now.output >= before.output ? before : { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, usd: 0 }
    if (now.usd === old.usd && now.output === old.output && now.input === old.input) continue
    addCost.run(chat, `${json['startTime'] ?? ''}|${old.usd}|${old.output}|${now.usd}|${now.output}`, now.model, now.input - old.input, now.cacheRead - old.cacheRead, now.cacheWrite - old.cacheWrite, now.output - old.output, now.usd! - old.usd!)
  }
  return { ...state, ...next }
}

let closed = false

async function readFile({ id, path }: StatsFile, seen: (bytes: number) => void): Promise<void> {
  const info = await stat(path).catch(() => undefined)
  if (!info) return
  const row = known.get(path) as { offset: number; state: string } | undefined
  let offset = Number(row?.offset ?? 0)
  if (info.size <= offset) return
  let state = JSON.parse(row?.state ?? '{}') as State
  const handle = await open(path, 'r')
  try {
    const chunk = Buffer.allocUnsafe(CHUNK)
    let pending: Buffer[] = []
    let position = offset
    while (!closed) {
      const { bytesRead } = await handle.read(chunk, 0, CHUNK, position)
      if (bytesRead === 0) break
      let from = 0
      db.exec('BEGIN')
      for (;;) {
        const at = chunk.indexOf(10, from)
        if (at < 0 || at >= bytesRead) break
        const piece = chunk.subarray(from, at)
        state = readLine(pending.length ? Buffer.concat([...pending, piece]) : piece, id, state)
        pending = []
        from = at + 1
        offset = position + from
      }
      setFile.run(path, id, offset, JSON.stringify(state))
      db.exec('COMMIT')
      if (from < bytesRead) pending.push(Buffer.from(chunk.subarray(from, bytesRead)))
      position += bytesRead
      seen(bytesRead)
      await setTimeout(0)
    }
  } finally {
    await handle.close()
  }
}

/** The chat's own file and those of its agents. */
async function filesOf(file: StatsFile): Promise<StatsFile[]> {
  const folder = file.path.replace(/\.jsonl$/, '')
  const inside = await readdir(folder, { recursive: true }).catch(() => [] as string[])
  return [file, ...inside.filter((f) => f.endsWith('.jsonl')).map((f) => ({ id: file.id, path: join(folder, f) }))]
}

const dueOf = async (files: StatsFile[]): Promise<number> => {
  const sizes = await Promise.all(files.map(async (f) => Math.max(0, ((await stat(f.path).catch(() => undefined))?.size ?? 0) - Number((known.get(f.path) as { offset: number } | undefined)?.offset ?? 0))))
  return sizes.reduce((a, b) => a + b, 0)
}

let work: Promise<void> | undefined
let left = 0

/** Reads everything new, once at a time. */
async function catchUp(files: StatsFile[]): Promise<void> {
  const every = (await Promise.all(files.map(filesOf))).flat()
  left = await dueOf(every)
  // A few new answers are read at once; a long backlog is not waited for.
  work ??= (async () => {
    for (const file of every) if (!closed) await readFile(file, (n) => (left = Math.max(0, left - n))).catch(() => {})
    left = 0
  })().finally(() => (work = undefined))
  await Promise.race([work, setTimeout(400)])
}

const sum = (rows: Row[]): number => rows.reduce((n, r) => n + (r.usd ?? 0), 0)

/** What the running process knows beyond the last record in the file. */
function withLive(rows: Row[], live: LiveCost | undefined): Row[] {
  return live && sum(live.models) > sum(rows) ? live.models : rows
}

async function handle(message: ToStats): Promise<void> {
  if (message.type === 'close') {
    closed = true
    await work
    db.close()
    return parentPort!.close()
  }
  let models: ModelUse[]
  let chats = 1
  let rest = 0
  if (message.type === 'chat') {
    for (const file of await filesOf(message.file)) await readFile(file, () => {}).catch(() => {})
    models = addUp(answersOf.all(message.file.id) as unknown as Row[], withLive(costsOf.all(message.file.id) as unknown as Row[], message.live))
  } else {
    await catchUp(message.files)
    rest = left
    const costs = allCosts.all() as unknown as Row[]
    for (const live of message.live) {
      const recorded = costsOf.all(live.id) as unknown as Row[]
      if (sum(live.models) <= sum(recorded)) continue
      for (const m of live.models) {
        const had = recorded.find((r) => r.model === m.model)
        const more = (key: 'input' | 'cacheRead' | 'cacheWrite' | 'output' | 'usd'): number => Math.max(0, (m[key] ?? 0) - (had?.[key] ?? 0))
        costs.push({ model: m.model, input: more('input'), cacheRead: more('cacheRead'), cacheWrite: more('cacheWrite'), output: more('output'), usd: more('usd') })
      }
    }
    models = addUp(allAnswers.all() as unknown as Row[], costs)
    chats = Number((chatCount.get() as { n: number }).n)
  }
  parentPort!.postMessage({ ticket: message.ticket, left: rest, stats: { models, chats } } satisfies FromStats)
}

let turn = Promise.resolve()
parentPort!.on('message', (message: ToStats) => {
  turn = turn.then(() => handle(message)).catch((error: unknown) => {
    if ('ticket' in message) parentPort!.postMessage({ ticket: message.ticket, left: 0, stats: { models: [], chats: 0, error: String((error as Error).message) } } satisfies FromStats)
  })
})

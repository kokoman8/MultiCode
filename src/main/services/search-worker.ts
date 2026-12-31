// Full-text index over all chats, in its own thread.
// Transcripts only ever grow, so each run continues where the last one stopped.
import { open, stat } from 'node:fs/promises'
import { DatabaseSync } from 'node:sqlite'
import { setImmediate, setTimeout } from 'node:timers/promises'
import { parentPort, workerData } from 'node:worker_threads'

export interface SearchFile {
  id: string
  path: string
  kind: 'claude' | 'own'
  at: number
}
export type ToWorker = { type: 'index'; files: SearchFile[] } | { type: 'search'; ticket: number; query: string; limit: number } | { type: 'remove'; id: string } | { type: 'close' }
export type FromWorker =
  | { type: 'progress'; done: number; total: number }
  | { type: 'hits'; ticket: number; hits: { id: string; role: 'user' | 'assistant'; at: number; snippet: string }[]; left: number }

const CHUNK = 4 * 1024 * 1024
const MAX_LINE = 16 * 1024 * 1024

const db = new DatabaseSync((workerData as { path: string }).path)
db.exec(`PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;
  CREATE TABLE IF NOT EXISTS files (path TEXT PRIMARY KEY, id TEXT NOT NULL, offset INTEGER NOT NULL);
  CREATE VIRTUAL TABLE IF NOT EXISTS words USING fts5(text, id UNINDEXED, role UNINDEXED, at UNINDEXED, tokenize = 'unicode61 remove_diacritics 2');`)
const offsetOf = db.prepare('SELECT offset FROM files WHERE path = ?')
const setOffset = db.prepare('INSERT INTO files (path, id, offset) VALUES (?, ?, ?) ON CONFLICT(path) DO UPDATE SET offset = excluded.offset, id = excluded.id')
const add = db.prepare('INSERT INTO words (text, id, role, at) VALUES (?, ?, ?, ?)')
const find = db.prepare(`SELECT id, role, at, snippet(words, 0, char(1), char(2), '…', 14) AS snippet FROM words WHERE words MATCH ? ORDER BY rank LIMIT 400`)

const post = (message: FromWorker): void => parentPort!.postMessage(message)

let queue: SearchFile[] = []
let running = false
let left = 0
let total = 0
let closed = false

const HIDDEN = /<(system-reminder|local-command-caveat|command-message|local-command-stdout|task-notification)>[\s\S]*?(<\/\1>|$)/g

/** Text I would recognise from the chat; tool output is left out. */
function wordsOf(line: Buffer, kind: SearchFile['kind']): { role: 'user' | 'assistant'; at: number; text: string } | undefined {
  if (line.length < 20 || line.length > MAX_LINE) return undefined
  if (kind === 'claude') {
    const head = line.toString('latin1', 0, 700)
    const first = /^\{"type":"([a-z-]+)"/.exec(head)
    if (first && first[1] !== 'user' && first[1] !== 'assistant') return undefined
    if (head.includes('"tool_use_id"') || head.includes('"isSidechain":true')) return undefined
  }
  let json: any
  try {
    json = JSON.parse(line.toString('utf8'))
  } catch {
    return undefined
  }
  if (kind === 'own') {
    if ((json.type !== 'user' && json.type !== 'text') || !json.text) return undefined
    return { role: json.type === 'user' ? 'user' : 'assistant', at: json.at, text: json.text }
  }
  if ((json.type !== 'user' && json.type !== 'assistant') || json.isMeta || json.isSidechain || json.isCompactSummary) return undefined
  const content = json.message?.content
  const text = typeof content === 'string' ? content : Array.isArray(content) ? content.filter((b: any) => b?.type === 'text').map((b: any) => b.text).join('\n') : ''
  const clean = text.replace(HIDDEN, '').trim()
  return clean ? { role: json.type, at: Date.parse(json.timestamp) || 0, text: clean } : undefined
}

async function indexFile(file: SearchFile): Promise<void> {
  const info = await stat(file.path).catch(() => undefined)
  if (!info) return
  let offset = Number((offsetOf.get(file.path) as { offset: number } | undefined)?.offset ?? 0)
  if (info.size <= offset) return
  const handle = await open(file.path, 'r')
  let pending: Buffer[] = []
  let position = offset
  try {
    const chunk = Buffer.allocUnsafe(CHUNK)
    for (;;) {
      if (closed) return
      const { bytesRead } = await handle.read(chunk, 0, CHUNK, position)
      if (bytesRead === 0) break
      const found: ReturnType<typeof wordsOf>[] = []
      let from = 0
      for (;;) {
        const at = chunk.indexOf(10, from)
        if (at < 0 || at >= bytesRead) break
        const piece = chunk.subarray(from, at)
        const words = wordsOf(pending.length ? Buffer.concat([...pending, piece]) : piece, file.kind)
        if (words) found.push(words)
        pending = []
        from = at + 1
        offset = position + from
      }
      if (from < bytesRead) pending.push(Buffer.from(chunk.subarray(from, bytesRead)))
      position += bytesRead
      db.exec('BEGIN')
      for (const words of found) if (words) add.run(words.text, file.id, words.role, words.at)
      setOffset.run(file.path, file.id, offset)
      db.exec('COMMIT')
      left = Math.max(0, left - bytesRead)
      post({ type: 'progress', done: total - left, total })
      // Leaves room for searches and for the rest of the computer.
      await setTimeout(1)
    }
  } finally {
    await handle.close()
  }
}

async function work(): Promise<void> {
  if (running) return
  running = true
  while (queue.length && !closed) {
    const file = queue.shift()!
    await indexFile(file).catch(() => {})
    await setImmediate()
  }
  running = false
  left = 0
  post({ type: 'progress', done: total, total })
}

const quote = (query: string): string =>
  query
    .split(/\s+/)
    .map((w) => w.replaceAll('"', ''))
    .filter(Boolean)
    .map((w) => `"${w}"*`)
    .join(' ')

async function handle(message: ToWorker): Promise<void> {
  if (message.type === 'index') {
    const sizes = await Promise.all(message.files.map(async (f) => ({ f, size: (await stat(f.path).catch(() => undefined))?.size ?? 0 })))
    const due = sizes.filter(({ f, size }) => size > Number((offsetOf.get(f.path) as { offset: number } | undefined)?.offset ?? 0))
    const waiting = new Set(queue.map((f) => f.path))
    queue.push(...due.map((d) => d.f).filter((f) => !waiting.has(f.path)))
    queue.sort((a, b) => b.at - a.at)
    left = due.reduce((n, { f, size }) => n + size - Number((offsetOf.get(f.path) as { offset: number } | undefined)?.offset ?? 0), 0)
    total = left
    void work()
  } else if (message.type === 'search') {
    // A few new messages are read first; a long backlog is not waited for.
    for (const until = Date.now() + 300; running && Date.now() < until; ) await setTimeout(10)
    const match = quote(message.query)
    const seen = new Map<string, { id: string; role: 'user' | 'assistant'; at: number; snippet: string }>()
    try {
      if (match) for (const row of find.all(match) as { id: string; role: 'user' | 'assistant'; at: number; snippet: string }[]) if (!seen.has(row.id)) seen.set(row.id, { ...row })
    } catch {
      // A query the index cannot read finds nothing.
    }
    post({ type: 'hits', ticket: message.ticket, hits: [...seen.values()].slice(0, message.limit), left })
  } else if (message.type === 'remove') {
    db.prepare('DELETE FROM words WHERE id = ?').run(message.id)
    db.prepare('DELETE FROM files WHERE id = ?').run(message.id)
  } else {
    closed = true
    db.close()
    parentPort!.close()
  }
}

// One after the other, so a search sees the files named just before it.
let turn = Promise.resolve()
parentPort!.on('message', (message: ToWorker) => {
  turn = turn.then(() => handle(message)).catch(() => {})
})

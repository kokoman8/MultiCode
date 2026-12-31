// A minimal, read-only LevelDB reader.
//
// The original app keeps its sidebar groups and pins in Chromium's local storage, which is a
// LevelDB folder. This reads just enough of the format to pull out named keys: write-ahead logs
// (*.log) and sorted tables (*.ldb). It never opens the database for writing, never takes its
// lock and never touches the folder, so it is safe while the original is running.
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

export interface LevelDbEntry {
  key: Buffer
  value: Buffer
}

interface Versioned {
  seq: bigint
  deleted: boolean
  key: Buffer
  value: Buffer
}

const BLOCK = 32 * 1024
const TABLE_MAGIC = 0xdb4775248b80fb57n

class Reader {
  readonly buf: Buffer
  pos: number
  constructor(buf: Buffer, pos = 0) {
    this.buf = buf
    this.pos = pos
  }
  varint(): number {
    let result = 0
    let scale = 1
    for (let i = 0; i < 10; i++) {
      const byte = this.buf[this.pos++]
      if (byte === undefined) throw new RangeError('varint past end of data')
      result += (byte & 0x7f) * scale
      if (byte < 0x80) return result
      scale *= 128
    }
    throw new RangeError('varint too long')
  }
  bytes(length: number): Buffer {
    const end = this.pos + length
    if (length < 0 || end > this.buf.length) throw new RangeError('read past end of data')
    const out = this.buf.subarray(this.pos, end)
    this.pos = end
    return out
  }
}

/** Raw Snappy block decompression (the variant LevelDB stores, without framing). */
export function snappyDecompress(input: Buffer): Buffer {
  const reader = new Reader(input)
  const out = Buffer.alloc(reader.varint())
  let at = 0
  while (reader.pos < input.length) {
    const tag = input[reader.pos++]!
    const kind = tag & 3
    if (kind === 0) {
      let length = tag >> 2
      if (length >= 60) {
        const extra = length - 59
        length = reader.bytes(extra).readUIntLE(0, extra)
      }
      const literal = reader.bytes(length + 1)
      literal.copy(out, at)
      at += literal.length
      continue
    }
    let length: number
    let offset: number
    if (kind === 1) {
      length = ((tag >> 2) & 7) + 4
      offset = ((tag >> 5) << 8) | input[reader.pos++]!
    } else if (kind === 2) {
      length = (tag >> 2) + 1
      offset = reader.bytes(2).readUInt16LE(0)
    } else {
      length = (tag >> 2) + 1
      offset = reader.bytes(4).readUInt32LE(0)
    }
    if (offset === 0 || offset > at) throw new RangeError('invalid snappy back reference')
    // Copies may overlap their own output, so this must go byte by byte.
    for (let i = 0; i < length; i++) out[at + i] = out[at - offset + i]!
    at += length
  }
  return out
}

function* logRecords(file: Buffer): Generator<Buffer> {
  let partial: Buffer[] = []
  for (let start = 0; start < file.length; start += BLOCK) {
    const block = file.subarray(start, start + BLOCK)
    let pos = 0
    while (pos + 7 <= block.length) {
      const length = block.readUInt16LE(pos + 4)
      const type = block[pos + 6]!
      if (type === 0 || pos + 7 + length > block.length) break
      const data = block.subarray(pos + 7, pos + 7 + length)
      pos += 7 + length
      if (type === 1) {
        partial = []
        yield data
      } else if (type === 2) partial = [data]
      else if (type === 3) partial.push(data)
      else if (type === 4) {
        partial.push(data)
        yield Buffer.concat(partial)
        partial = []
      }
    }
  }
}

function* logEntries(file: Buffer): Generator<Versioned> {
  for (const record of logRecords(file)) {
    if (record.length < 12) continue
    let seq = record.readBigUInt64LE(0)
    const count = record.readUInt32LE(8)
    const reader = new Reader(record, 12)
    try {
      for (let i = 0; i < count; i++, seq++) {
        const isPut = reader.bytes(1)[0] === 1
        const key = reader.bytes(reader.varint())
        const value = isPut ? reader.bytes(reader.varint()) : Buffer.alloc(0)
        yield { seq, deleted: !isPut, key, value }
      }
    } catch {
      // The app may be appending to this log right now; a torn last record is expected.
    }
  }
}

function readBlock(file: Buffer, offset: number, size: number): Buffer {
  const raw = file.subarray(offset, offset + size)
  const compression = file[offset + size]
  if (compression === 0) return raw
  if (compression === 1) return snappyDecompress(raw)
  throw new Error(`unsupported LevelDB compression ${compression}`)
}

function* blockEntries(block: Buffer): Generator<{ key: Buffer; value: Buffer }> {
  const restarts = block.readUInt32LE(block.length - 4)
  const end = block.length - 4 - restarts * 4
  const reader = new Reader(block)
  let previous: Buffer = Buffer.alloc(0)
  while (reader.pos < end) {
    const shared = reader.varint()
    const unshared = reader.varint()
    const valueLength = reader.varint()
    const key = Buffer.concat([previous.subarray(0, shared), reader.bytes(unshared)])
    const value = reader.bytes(valueLength)
    previous = key
    yield { key, value }
  }
}

function* tableEntries(file: Buffer): Generator<Versioned> {
  if (file.length < 48) return
  const footer = file.subarray(file.length - 48)
  if (footer.readBigUInt64LE(40) !== TABLE_MAGIC) return
  const handles = new Reader(footer)
  handles.varint() // metaindex offset
  handles.varint() // metaindex size
  const index = readBlock(file, handles.varint(), handles.varint())
  for (const entry of blockEntries(index)) {
    const handle = new Reader(entry.value)
    const data = readBlock(file, handle.varint(), handle.varint())
    for (const { key, value } of blockEntries(data)) {
      if (key.length < 8) continue
      const trailer = key.readBigUInt64LE(key.length - 8)
      yield { seq: trailer >> 8n, deleted: (trailer & 0xffn) === 0n, key: key.subarray(0, key.length - 8), value }
    }
  }
}

/** Newest value of every key accepted by `wanted`. Unreadable files are skipped, not fatal. */
export function readLevelDb(dir: string, wanted: (key: Buffer) => boolean): LevelDbEntry[] {
  const newest = new Map<string, Versioned>()
  for (const name of readdirSync(dir)) {
    const entries = name.endsWith('.log') ? logEntries : name.endsWith('.ldb') || name.endsWith('.sst') ? tableEntries : null
    if (!entries) continue
    let file: Buffer
    try {
      file = readFileSync(join(dir, name))
    } catch {
      continue
    }
    try {
      for (const entry of entries(file)) {
        if (!wanted(entry.key)) continue
        const id = entry.key.toString('latin1')
        const known = newest.get(id)
        if (!known || entry.seq > known.seq) {
          newest.set(id, { ...entry, key: Buffer.from(entry.key), value: Buffer.from(entry.value) })
        }
      }
    } catch {
      // A damaged or half-written table loses its own keys only.
    }
  }
  return [...newest.values()].filter((e) => !e.deleted).map(({ key, value }) => ({ key, value }))
}

/** Chromium stores strings with a one-byte prefix: 1 = Latin-1, 0 = UTF-16LE. */
export function decodeChromiumString(raw: Buffer): string {
  if (raw.length === 0) return ''
  return raw[0] === 1 ? raw.subarray(1).toString('latin1') : raw.subarray(1).toString('utf16le')
}

/**
 * Local storage items of one origin whose names pass `wantedName`. The filter runs on names before
 * any value is decoded, so callers can guarantee that nothing outside their allowlist is read.
 */
export function readLocalStorage(dir: string, origin: string, wantedName: (name: string) => boolean): Map<string, string> {
  const prefix = Buffer.from(`_${origin}\0`, 'latin1')
  const nameOf = (key: Buffer): string => decodeChromiumString(key.subarray(prefix.length))
  const found = readLevelDb(dir, (key) => key.subarray(0, prefix.length).equals(prefix) && wantedName(nameOf(key)))
  return new Map(found.map(({ key, value }) => [nameOf(key), decodeChromiumString(value)]))
}

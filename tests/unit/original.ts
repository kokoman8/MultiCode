// What the tests of the import share: a writer for the browser storage of the Claude app, and a way to see that nothing in a folder changed.
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

const varint = (n: number): Buffer => {
  const out: number[] = []
  for (; n >= 128; n = Math.floor(n / 128)) out.push((n % 128) | 128)
  return Buffer.from([...out, n])
}
const chromium = (text: string): Buffer => (/^[\u0000-\u00ff]*$/.test(text) ? Buffer.concat([Buffer.from([1]), Buffer.from(text, 'latin1')]) : Buffer.concat([Buffer.from([0]), Buffer.from(text, 'utf16le')]))
/** The browser storage of the Claude app, as Chromium writes it: one write batch per entry, split over blocks of 32 KB. `undefined` deletes a key. */
export function levelDbLog(entries: [name: string, value: string | undefined][], origin = 'https://claude.ai'): Buffer {
  const out: Buffer[] = []
  let used = 0
  entries.forEach(([name, value], n) => {
    const key = Buffer.concat([Buffer.from(`_${origin}\0`, 'latin1'), chromium(name)])
    const head = Buffer.alloc(12)
    head.writeBigUInt64LE(BigInt(n + 1), 0)
    head.writeUInt32LE(1, 8)
    const body = value === undefined ? undefined : chromium(value)
    let left = Buffer.concat([head, Buffer.from([body ? 1 : 0]), varint(key.length), key, ...(body ? [varint(body.length), body] : [])])
    for (let first = true; first || left.length; first = false) {
      if (32768 - used < 7) {
        out.push(Buffer.alloc(32768 - used))
        used = 0
      }
      const part = left.subarray(0, 32768 - used - 7)
      left = left.subarray(part.length)
      const header = Buffer.alloc(7)
      header.writeUInt16LE(part.length, 4)
      header[6] = first ? (left.length ? 2 : 1) : left.length ? 3 : 4
      out.push(header, part)
      used = (used + 7 + part.length) % 32768
      if (!left.length) break
    }
  })
  return Buffer.concat(out)
}

/** Every file below a folder with its content and time. */
export function fingerprint(folder: string): Record<string, string> {
  const found: Record<string, string> = {}
  for (const entry of readdirSync(folder, { withFileTypes: true, recursive: true })) {
    const path = join(entry.parentPath, entry.name)
    if (entry.isFile()) found[path] = `${createHash('sha256').update(readFileSync(path)).digest('hex')} ${statSync(path).mtimeMs}`
  }
  return found
}

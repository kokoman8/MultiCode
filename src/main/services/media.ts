// Serves pictures and files to the interface under sb-media://.
// The interface never gets a file path it could open itself: it only gets
// addresses that were handed out here.
import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, existsSync, mkdirSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs'
import { stat } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { Readable } from 'node:stream'
import type { ImageRef } from '../../shared/types.ts'
import { imagesOf, readLineAt } from '../sessions/transcript.ts'
import { extensionFor, mediaTypeOf } from './media-types.ts'

const WEEK = 7 * 86_400_000

export class MediaStore {
  private readonly cache: string
  private readonly secret = randomBytes(16)
  private readonly shared = new Map<string, string>()
  private readonly transcriptOf: (sessionId: string) => Promise<string | undefined>

  constructor(folder: string, transcriptOf: (sessionId: string) => Promise<string | undefined>) {
    this.cache = join(folder, 'media')
    this.transcriptOf = transcriptOf
    mkdirSync(this.cache, { recursive: true })
    for (const name of readdirSync(this.cache)) {
      const path = join(this.cache, name)
      if (Date.now() - statSync(path).mtimeMs > WEEK) unlinkSync(path)
    }
  }

  /** Keeps a picture from a running chat. Old chats read theirs from the transcript. */
  keep(mediaType: string, base64: string): ImageRef {
    const bytes = Buffer.from(base64, 'base64')
    return { src: this.share(this.save(bytes, mediaType)), mediaType }
  }

  save(bytes: Buffer, mediaType: string, name?: string): string {
    const hash = createHash('sha1').update(bytes).digest('hex').slice(0, 24)
    const path = name ? join(this.cache, `${hash}-${name.replace(/[^\w. -]/g, '_').slice(-80)}`) : join(this.cache, `${hash}.${extensionFor(mediaType)}`)
    if (!existsSync(path)) writeFileSync(path, bytes)
    return path
  }

  /** An address for one file on disk. */
  share(path: string): string {
    const token = createHash('sha256').update(this.secret).update(path).digest('hex').slice(0, 32)
    this.shared.set(token, path)
    return `sb-media://f/${token}/${encodeURIComponent(basename(path))}`
  }

  transcriptImage(sessionId: string, offset: number, index: number): string {
    return `sb-media://t/${sessionId}/${offset}/${index}`
  }

  async respond(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const parts = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    if (url.hostname === 'f') {
      const path = this.shared.get(parts[0] ?? '')
      return path ? fileResponse(path, request.headers.get('range'), SAFE) : missing()
    }
    if (url.hostname === 't') {
      const [sessionId, offset, index] = parts
      const path = sessionId && /^[\w-]+$/.test(sessionId) ? await this.transcriptOf(sessionId) : undefined
      const line = path ? await readLineAt(path, Number(offset)) : undefined
      const source = line ? (imagesOf(line)[Number(index)]?.['source'] as { data?: string; media_type?: string } | undefined) : undefined
      if (typeof source?.data !== 'string') return missing()
      return new Response(new Uint8Array(Buffer.from(source.data, 'base64')), { headers: { ...SAFE, 'content-type': source.media_type ?? 'image/png', 'cache-control': 'max-age=86400' } })
    }
    return missing()
  }
}

/** Sends a file, also in pieces, so a video can be moved to any point. */
export async function fileResponse(path: string, range: string | null, extra: Record<string, string> = {}): Promise<Response> {
  const info = await stat(path).catch(() => undefined)
  if (!info?.isFile()) return missing()
  const type = mediaTypeOf(path)
  const headers: Record<string, string> = { ...extra, 'content-type': /^text\/|json|javascript|xml$/.test(type) && !/charset/.test(type) ? `${type}; charset=utf-8` : type, 'accept-ranges': 'bytes' }
  const asked = range ? /^bytes=(\d*)-(\d*)$/.exec(range) : null
  if (asked) {
    const start = asked[1] ? Number(asked[1]) : Math.max(0, info.size - Number(asked[2] || 0))
    const end = asked[1] && asked[2] ? Math.min(Number(asked[2]), info.size - 1) : info.size - 1
    if (start > end || start >= info.size) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${info.size}` } })
    return new Response(Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream, {
      status: 206,
      headers: { ...headers, 'content-range': `bytes ${start}-${end}/${info.size}`, 'content-length': String(end - start + 1) }
    })
  }
  return new Response(Readable.toWeb(createReadStream(path)) as ReadableStream, { headers: { ...headers, 'content-length': String(info.size) } })
}

/** A picture or page from a chat may not load or run anything else. */
const SAFE = { 'content-security-policy': "default-src 'none'; img-src data:; style-src 'unsafe-inline'; media-src 'self'; sandbox", 'x-content-type-options': 'nosniff' }
const missing = (): Response => new Response('Not found', { status: 404 })

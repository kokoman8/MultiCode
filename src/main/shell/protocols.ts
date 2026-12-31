// The three private addresses of the app: its own pages, pictures and widgets.
import { readFile } from 'node:fs/promises'
import { join, normalize } from 'node:path'
import { protocol, session } from 'electron'
import type { TimelineItem } from '../../shared/types.ts'
import type { MediaStore } from '../services/media.ts'
import { mediaTypeOf } from '../services/media-types.ts'
import { widgetPage } from './widget-page.ts'

export const APP_ORIGIN = 'app://switchboard'

export function registerSchemes(): void {
  protocol.registerSchemesAsPrivileged([
    { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, codeCache: true } },
    { scheme: 'sb-media', privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } },
    { scheme: 'sb-widget', privileges: { standard: true, secure: true } }
  ])
}

const PAGE_POLICY = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: sb-media:",
  "media-src sb-media:",
  "font-src 'self' data:",
  "connect-src 'self'",
  'frame-src sb-widget: sb-media:',
  "worker-src 'self' blob:",
  "form-action 'none'",
  "base-uri 'none'",
  "frame-ancestors 'none'"
].join('; ')

const WIDGET_LIBRARIES = 'https://cdnjs.cloudflare.com https://cdn.jsdelivr.net https://unpkg.com https://esm.sh'
/** A widget can draw and react, but it cannot reach the app, files or any server except well-known script libraries. */
const WIDGET_POLICY = [
  "default-src 'none'",
  `script-src 'unsafe-inline' 'unsafe-eval' ${WIDGET_LIBRARIES}`,
  `style-src 'unsafe-inline' ${WIDGET_LIBRARIES}`,
  'img-src data: blob:',
  `font-src data: ${WIDGET_LIBRARIES}`,
  "connect-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
  'sandbox allow-scripts'
].join('; ')

export function serve(options: { pages: string; media: MediaStore; item(chatId: string, itemId: string): TimelineItem | undefined }): void {
  const { protocol: own } = session.defaultSession
  own.handle('app', async (request) => {
    const url = new URL(request.url)
    if (url.hostname !== 'switchboard') return new Response('Not found', { status: 404 })
    const path = normalize(decodeURIComponent(url.pathname)).replace(/^[\\/]+/, '') || 'index.html'
    if (path.startsWith('..')) return new Response('Not found', { status: 404 })
    try {
      const body = await readFile(join(options.pages, path))
      return new Response(new Uint8Array(body), { headers: { 'content-type': `${mediaTypeOf(path)}; charset=utf-8`, 'content-security-policy': PAGE_POLICY, 'x-content-type-options': 'nosniff' } })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
  own.handle('sb-media', (request) => options.media.respond(request))
  own.handle('sb-widget', (request) => {
    const url = new URL(request.url)
    const [chatId, itemId] = url.pathname.split('/').filter(Boolean).map(decodeURIComponent)
    const item = options.item(chatId ?? '', itemId ?? '')
    const code = item?.type === 'tool' ? (item.input['code'] ?? item.input['widget_code']) : undefined
    if (typeof code !== 'string') return new Response('Not found', { status: 404 })
    return new Response(widgetPage(code, url.searchParams.get('theme') === 'dark' ? 'dark' : 'light'), { headers: { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': WIDGET_POLICY, 'x-content-type-options': 'nosniff' } })
  })
}

/** Nothing in the interface may load from the network, whatever a page policy says. */
export function closeNetwork(): void {
  session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
    const { protocol: scheme, hostname } = new URL(details.url)
    const own = /^(app|sb-media|sb-widget|data|blob|devtools|chrome-extension):$/.test(scheme)
    const dev = !!process.env['ELECTRON_RENDERER_URL'] && (hostname === 'localhost' || hostname === '127.0.0.1')
    const library = details.frame?.url.startsWith('sb-widget:') === true && WIDGET_LIBRARIES.split(' ').includes(`https://${hostname}`)
    callback({ cancel: !own && !dev && !library })
  })
  // Only the interface itself may read the clipboard, for Paste in the terminal; frames with drawings may not.
  const dev = process.env['ELECTRON_RENDERER_URL']
  const mine = (url: string | undefined, main: boolean): boolean => main && url !== undefined && (url.startsWith(APP_ORIGIN) || (dev !== undefined && url.startsWith(new URL(dev).origin)))
  session.defaultSession.setPermissionRequestHandler((_contents, permission, answer, details) => answer(permission === 'clipboard-sanitized-write' || (permission === 'clipboard-read' && mine(details.requestingUrl, details.isMainFrame))))
  session.defaultSession.setPermissionCheckHandler((_contents, permission, origin, details) => permission === 'clipboard-sanitized-write' || (permission === 'clipboard-read' && mine(details.requestingUrl ?? origin, details.isMainFrame)))
}

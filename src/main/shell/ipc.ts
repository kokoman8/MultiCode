// One entrance for all calls from the interface.
import { ipcMain, type WebContents } from 'electron'
import type { CallName, In, Out } from '../../shared/ipc.ts'
import { APP_ORIGIN } from './protocols.ts'
import { SCHEMAS } from './schemas.ts'

export type Handlers = { [K in CallName]: (input: In<K>, from: WebContents) => Out<K> | Promise<Out<K>> }

export function listen(handlers: Handlers, isOurs: (contents: WebContents) => boolean): void {
  ipcMain.handle('call', async (event, name: CallName, input: unknown) => {
    const frame = event.senderFrame
    const dev = process.env['ELECTRON_RENDERER_URL']
    const trusted = frame && frame === event.sender.mainFrame && isOurs(event.sender) && (frame.url.startsWith(`${APP_ORIGIN}/`) || (dev !== undefined && frame.url.startsWith(dev)))
    if (!trusted) return { ok: false, error: 'This page may not use the app.' }
    if (!Object.hasOwn(SCHEMAS, name)) return { ok: false, error: `Unknown call: ${String(name)}` }
    const checked = SCHEMAS[name].safeParse(input ?? undefined)
    if (!checked.success) return { ok: false, error: `${name}: ${checked.error.issues.map((i) => `${i.path.join('.')} ${i.message}`.trim()).join('; ')}` }
    try {
      const handle = handlers[name] as (input: unknown, from: WebContents) => unknown
      return { ok: true, value: await handle(checked.data, event.sender) }
    } catch (error) {
      return { ok: false, error: (error as Error).message }
    }
  })
}

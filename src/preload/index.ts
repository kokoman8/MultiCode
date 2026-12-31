// The only bridge into the interface: named calls and named events, nothing else.
import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { CALL_NAMES, EVENT_NAMES, type Bridge } from '../shared/ipc.ts'

const calls = new Set<string>(CALL_NAMES)
const events = new Set<string>(EVENT_NAMES)

const bridge: Bridge = {
  async call(name, input) {
    if (!calls.has(name)) throw new Error(`Unknown call: ${name}`)
    const answer = (await ipcRenderer.invoke('call', name, input)) as { ok: true; value: never } | { ok: false; error: string }
    if (!answer.ok) throw new Error(answer.error)
    return answer.value
  },
  on(name, listener) {
    if (!events.has(name)) throw new Error(`Unknown event: ${name}`)
    const receive = (_event: unknown, payload: unknown): void => listener(payload as never)
    ipcRenderer.on(`event:${name}`, receive)
    return () => ipcRenderer.removeListener(`event:${name}`, receive)
  },
  pathOf: (file) => webUtils.getPathForFile(file)
}

contextBridge.exposeInMainWorld('switchboard', bridge)

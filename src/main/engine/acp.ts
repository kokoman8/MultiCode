import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { delimiter, isAbsolute, join } from 'node:path'
import { existsSync } from 'node:fs'
import { cleanEnv } from '../env.ts'
import { type Agent, type AgentEvent } from '../../shared/acp.ts'

export function executable(agent: Agent): string {
  for (const dir of (process.env.PATH ?? '').split(delimiter)) {
    if (!isAbsolute(dir)) continue
    const path = join(dir, process.platform === 'win32' ? agent + '.exe' : agent)
    if (existsSync(path)) return path
  }
  throw new Error('Install the native ' + agent + ' executable on PATH, sign in from a terminal and restart MultiCode. Shell wrappers are unsupported.')
}

// One child and one conversation per preview. Never offer host filesystem or terminal access.
export class Acp {
  private child: ChildProcessWithoutNullStreams
  private emit: (event: AgentEvent) => void
  private buffer = ''
  private session = ''
  private phase: 'init' | 'new' | 'idle' | 'busy' | 'closed' = 'init'
  private seq = 0
  private pending = new Map<number, { id: string | number; option?: string }>()
  private timer: NodeJS.Timeout

  constructor(file: string, args: string[], cwd: string, emit: (event: AgentEvent) => void) {
    this.emit = emit
    this.child = spawn(file, args, { cwd, env: cleanEnv(), windowsHide: true })
    this.timer = setTimeout(() => this.close('Agent startup timed out. Check CLI login.'), 45000)
    const fail = (error: Error) => this.close(error.message)
    this.child.on('error', fail)
    this.child.stdin.on('error', fail)
    this.child.stderr.resume()
    this.child.on('close', code => this.close('Agent exited (' + code + '). Check CLI version and login.'))
    this.child.stdout.setEncoding('utf8').on('data', (data: string) => {
      this.buffer += data
      let pos
      while ((pos = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, pos).trim()
        this.buffer = this.buffer.slice(pos + 1)
        if (!line) continue
        try { this.receive(JSON.parse(line), cwd) }
        catch { this.close('Invalid ACP message. Check CLI version.'); return }
      }
      if (this.buffer.length > 8_000_000) this.close('ACP message too large')
    })
    this.request('initialize', { protocolVersion: 1, clientCapabilities: {}, clientInfo: { name: 'multicode', version: '0.1.0' } })
  }

  private send(body: object): void {
    this.child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...body }) + '\n')
  }
  private request(method: string, params: object): void {
    this.send({ id: ++this.seq, method, params })
  }
  private receive(msg: any, cwd: string): void {
    if (this.phase === 'closed' || msg.jsonrpc !== '2.0') return
    const { method, params, id, result } = msg
    if (method && id != null) {
      if (method !== 'session/request_permission' || this.phase !== 'busy' || params.sessionId !== this.session) {
        this.send({ id, error: { code: -32601, message: 'Unsupported client request' } })
        return
      }
      const option = params.options.find((item: any) => item.kind === 'allow_once')?.optionId
      const key = ++this.permissionKey
      this.pending.set(key, { id, option })
      const tool = params.toolCall
      this.emit({ kind: 'permission', key, allow: typeof option === 'string', text: [tool.title, JSON.stringify(tool.rawInput ?? tool.locations ?? {}, null, 2)].join('\n') })
      return
    }
    if (method) {
      if (method !== 'session/update' || params.sessionId !== this.session) return
      const update = params.update
      if (update.sessionUpdate === 'agent_message_chunk' && update.content.type === 'text' && typeof update.content.text === 'string')
        this.emit({ kind: 'text', text: update.content.text })
      if (['tool_call','tool_call_update'].includes(update.sessionUpdate))
        this.emit({ kind: 'tool', text: [update.title ?? update.toolCallId, update.status].filter(Boolean).join(' - ') })
      return
    }
    if (id !== this.seq) return
    if (msg.error) return this.close(String(msg.error.message) + ' Check CLI login and project access.')
    if (this.phase === 'init') {
      if (result.protocolVersion !== 1) return this.close('Requires ACP version 1')
      this.phase = 'new'
      this.request('session/new', { cwd, mcpServers: [] })
    } else if (this.phase === 'new') {
      if (!result.sessionId || typeof result.sessionId !== 'string') return this.close('Missing session ID')
      clearTimeout(this.timer)
      this.session = result.sessionId
      this.phase = 'idle'
      this.emit({ kind: 'ready', text: cwd })
    } else if (this.phase === 'busy') {
      this.phase = 'idle'
      this.pending.clear()
      this.emit({ kind: 'done', text: String(result.stopReason) })
    }
  }
  private permissionKey = 0
  answer(key: number, allow: boolean): void {
    const item = this.pending.get(key)
    if (!item) return
    this.pending.delete(key)
    const outcome = allow && item.option ? { outcome: 'selected', optionId: item.option } : { outcome: 'cancelled' }
    this.send({ id: item.id, result: { outcome } })
  }
  prompt(text: string): void {
    if (this.phase !== 'idle') throw new Error('Agent is not ready')
    this.phase = 'busy'
    this.request('session/prompt', { sessionId: this.session, prompt: [{ type: 'text', text }] })
  }
  close(error?: string): void {
    if (this.phase === 'closed') return
    clearTimeout(this.timer)
    if (this.phase === 'busy' && this.child.stdin.writable)
      this.send({ method: 'session/cancel', params: { sessionId: this.session } })
    this.phase = 'closed'
    this.pending.clear()
    this.child.stdin.end()
    if (this.child.exitCode === null) this.child.kill()
    if (error) this.emit({ kind: 'error', text: error })
  }
}

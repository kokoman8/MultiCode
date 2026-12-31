// Talks to `codex app-server`: one JSON message per line, in both directions.
import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { createInterface } from 'node:readline'
import { cleanEnv } from '../env.ts'
import { codexCommand } from '../paths.ts'

export type Raw = Record<string, any>

export interface RpcOptions {
  cwd?: string
  env?: Record<string, string>
  notify?(method: string, params: Raw): void
  /** Answers a request from Codex. The signal ends when Codex no longer needs the answer. */
  request?(method: string, params: Raw, signal: AbortSignal): Promise<unknown>
  closed?(error?: string): void
}

export class RpcError extends Error {
  readonly code: number
  constructor(message: string, code: number) {
    super(message)
    this.code = code
  }
}

export const NOT_INSTALLED = 'Codex was not found. Install it with "npm install -g @openai/codex" to use ChatGPT here.'

export class CodexRpc {
  private readonly options: RpcOptions
  private child: ChildProcessWithoutNullStreams | undefined
  private next = 0
  private readonly waiting = new Map<number, { resolve(value: any): void; reject(error: Error): void; timer: NodeJS.Timeout }>()
  private readonly asked = new Map<string, AbortController>()
  private closing = false
  private errors = ''

  constructor(options: RpcOptions = {}) {
    this.options = options
  }

  get pid(): number | undefined {
    return this.child?.pid
  }

  async start(): Promise<Raw> {
    const command = codexCommand()
    if (!command) throw new Error(NOT_INSTALLED)
    const child = spawn(command.file, [...command.args, 'app-server'], {
      env: cleanEnv(this.options.env), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], ...(this.options.cwd ? { cwd: this.options.cwd } : {})
    })
    this.child = child
    child.stdin.on('error', () => {})
    child.stderr.on('data', (d: Buffer) => (this.errors = (this.errors + d.toString()).slice(-2000)))
    child.on('error', (error) => this.end(error.message))
    child.on('close', (code) => this.end(this.closing ? undefined : lastLine(this.errors) || `Codex ended with code ${code}.`))
    createInterface({ input: child.stdout }).on('line', (line) => this.read(line))
    const info = await this.call<Raw>('initialize', { clientInfo: { name: 'switchboard', title: 'MultiCode', version: '0.1.0' }, capabilities: { experimentalApi: false } }, 30_000)
    this.write({ method: 'initialized' })
    return info
  }

  private write(message: Raw): void {
    if (this.child?.stdin.writable) this.child.stdin.write(`${JSON.stringify(message)}\n`)
  }

  call<T = Raw>(method: string, params: unknown = {}, timeout = 60_000): Promise<T> {
    if (!this.child || this.child.exitCode !== null) return Promise.reject(new Error('Codex is not running.'))
    const id = ++this.next
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id)
        reject(new Error(`Codex did not answer (${method}).`))
      }, timeout)
      this.waiting.set(id, { resolve, reject, timer })
      this.write({ method, id, params })
    })
  }

  private read(line: string): void {
    let message: Raw
    try {
      message = JSON.parse(line) as Raw
    } catch {
      return
    }
    const { id, method } = message
    if (method === undefined) {
      const waiting = this.waiting.get(Number(id))
      if (!waiting) return
      this.waiting.delete(Number(id))
      clearTimeout(waiting.timer)
      if (message['error']) waiting.reject(new RpcError(String(message['error']['message'] ?? 'Codex reported an error.'), Number(message['error']['code'] ?? 0)))
      else waiting.resolve(message['result'])
      return
    }
    const params = (message['params'] ?? {}) as Raw
    if (id === undefined) {
      if (method === 'serverRequest/resolved') this.asked.get(String(params['requestId']))?.abort()
      this.options.notify?.(String(method), params)
      return
    }
    const abort = new AbortController()
    this.asked.set(String(id), abort)
    const answer = this.options.request?.(String(method), params, abort.signal) ?? Promise.reject(new Error('Not supported.'))
    answer.then(
      (result) => !abort.signal.aborted && this.write({ id, result }),
      (error: Error) => !abort.signal.aborted && this.write({ id, error: { code: -32601, message: error.message } })
    ).finally(() => this.asked.delete(String(id)))
  }

  private end(error: string | undefined): void {
    if (!this.child) return
    this.child = undefined
    for (const { reject, timer } of this.waiting.values()) {
      clearTimeout(timer)
      reject(new Error(error ?? 'Codex was closed.'))
    }
    this.waiting.clear()
    for (const abort of this.asked.values()) abort.abort()
    this.options.closed?.(error)
  }

  async dispose(): Promise<void> {
    this.closing = true
    const child = this.child
    if (!child) return
    const gone = new Promise<void>((resolve) => child.once('close', () => resolve()))
    // Closing its input lets Codex save the thread and leave by itself.
    child.stdin.end()
    const timer = setTimeout(() => child.kill(), 1500)
    await gone
    clearTimeout(timer)
  }
}

const lastLine = (text: string): string => text.replace(/\u001b\[[0-9;]*m/g, '').trim().split('\n').pop()?.trim() ?? ''

// Dev servers described in `.claude/launch.json`.
import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { connect, createServer } from 'node:net'
import { join, resolve } from 'node:path'
import type { DevServer } from '../../shared/types.ts'
import { stripAnsi } from '../engine/tool-results.ts'
import { cleanEnv } from '../env.ts'
import { endTree, startable } from './programs.ts'

export interface LaunchConfig {
  name: string
  runtimeExecutable?: string
  runtimeArgs: string[]
  port: number
  cwd?: string
  env: Record<string, string>
  autoPort?: boolean
  program?: string
  args: string[]
  url?: string
}

export interface LaunchFile {
  configs: LaunchConfig[]
  autoVerify: boolean
  error?: string
}

/** Takes comments and trailing commas out of JSON, but not out of its strings. */
export function plainJson(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]!
    if (c === '"') {
      const start = i
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++
      out += text.slice(start, i + 1)
    } else if (c === '/' && text[i + 1] === '/') {
      while (i + 1 < text.length && text[i + 1] !== '\n') i++
    } else if (c === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2)
      i = end < 0 ? text.length : end + 1
    } else if (c === ',' && /^\s*(\/\/[^\n]*\n\s*|\/\*[\s\S]*?\*\/\s*)*[\]}]/.test(text.slice(i + 1))) continue
    else out += c
  }
  return out
}

export const isLocalHost = (host: string): boolean => /^(localhost|127\.0\.0\.1|\[?::1\]?)$/i.test(host) || /\.localhost$/i.test(host)

/** Says what is wrong with an address, with the fix, or nothing. */
export function addressProblem(address: string, port: number | undefined): string | undefined {
  let url: URL
  try {
    url = new URL(address)
  } catch {
    return `"${address}" is not a web address.`
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return `"${address}" has to start with http:// or https://.`
  if (url.username || url.password) return `"${address}" must not contain a user name or password.`
  if (!isLocalHost(url.hostname)) return undefined
  if (url.pathname !== '/' || url.search || url.hash) return `"${address}" must be the server's origin only. Use "${url.origin}".`
  const own = Number(url.port || (url.protocol === 'https:' ? 443 : 80))
  if (port !== undefined && own !== port) return `The port in "${address}" is ${own}, but "port" is ${port}. Make them the same.`
  return undefined
}

export function parseLaunch(text: string): LaunchFile {
  let json: Record<string, unknown>
  try {
    json = JSON.parse(plainJson(text.replace(/^\uFEFF/, ''))) as Record<string, unknown>
  } catch (error) {
    return { configs: [], autoVerify: true, error: `.claude/launch.json cannot be read: ${(error as Error).message}` }
  }
  const problems: string[] = []
  const configs: LaunchConfig[] = []
  for (const raw of Array.isArray(json['configurations']) ? (json['configurations'] as Record<string, unknown>[]) : []) {
    const name = String(raw['name'] ?? '')
    if (!name) {
      problems.push('A configuration has no "name".')
      continue
    }
    if (configs.some((c) => c.name === name)) {
      problems.push(`The name "${name}" is used twice.`)
      continue
    }
    const url = typeof raw['url'] === 'string' ? raw['url'] : undefined
    const attach = !raw['runtimeExecutable'] && !raw['program']
    if (attach && !url) {
      problems.push(`"${name}" needs "runtimeExecutable", "program" or "url".`)
      continue
    }
    const given = typeof raw['port'] === 'number' ? raw['port'] : undefined
    const port = given ?? (attach && url && URL.canParse(url) ? Number(new URL(url).port || (url.startsWith('https') ? 443 : 80)) : 3000)
    const problem = url ? addressProblem(url, attach ? given : port) : undefined
    if (problem) {
      problems.push(`${name}: ${problem}`)
      continue
    }
    const list = (value: unknown): string[] => (Array.isArray(value) ? value.map(String) : [])
    configs.push({
      name, port, runtimeArgs: list(raw['runtimeArgs']), args: list(raw['args']),
      env: Object.fromEntries(Object.entries((raw['env'] ?? {}) as Record<string, unknown>).map(([k, v]) => [k, String(v)])),
      ...(raw['runtimeExecutable'] ? { runtimeExecutable: String(raw['runtimeExecutable']) } : {}),
      ...(raw['program'] ? { program: String(raw['program']) } : {}),
      ...(raw['cwd'] ? { cwd: String(raw['cwd']) } : {}),
      ...(typeof raw['autoPort'] === 'boolean' ? { autoPort: raw['autoPort'] } : {}),
      ...(url ? { url } : {})
    })
  }
  return { configs, autoVerify: json['autoVerify'] !== false, ...(problems.length ? { error: problems.join(' ') } : {}) }
}

/** The server takes its port from the arguments too, so a new port has to reach them. */
export function withPort(args: string[], port: number): string[] {
  return args.map((arg, n) => {
    if (/^(--port|-p)$/.test(args[n - 1] ?? '') && /^\d+$/.test(arg)) return String(port)
    const joined = /^(--port|-p)=\d+$/.exec(arg)
    return joined ? `${joined[1]}=${port}` : arg
  })
}

const namesPort = (args: string[]): boolean => args.some((a, n) => /^(--port|-p)(=\d+)?$/.test(a) && (a.includes('=') || /^\d+$/.test(args[n + 1] ?? '')))

/** True when a package script insists on its port, or when that cannot be ruled out. */
export function portIsFixed(config: LaunchConfig, cwd: string): boolean {
  const runner = (config.runtimeExecutable ?? '').replace(/\.(cmd|exe)$/i, '').split(/[\\/]/).pop()!.toLowerCase()
  if (!['npm', 'yarn', 'pnpm', 'bun'].includes(runner) || namesPort(config.runtimeArgs)) return false
  const words = config.runtimeArgs.filter((a) => !a.startsWith('-'))
  const script = words[0] === 'run' || words[0] === 'run-script' ? words[1] : words[0]
  try {
    const scripts = (JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as { scripts?: Record<string, string> }).scripts ?? {}
    const text = scripts[script ?? '']
    return text === undefined || new RegExp(`(^|\\D)${config.port}(\\D|$)`).test(text)
  } catch {
    return true
  }
}

const listens = (port: number, host: string): Promise<boolean> =>
  new Promise((done) => {
    const socket = connect({ port, host, timeout: 700 })
    const end = (answer: boolean): void => {
      socket.destroy()
      done(answer)
    }
    socket.once('connect', () => end(true))
    socket.once('error', () => end(false))
    socket.once('timeout', () => end(false))
  })

export const inUse = async (port: number): Promise<boolean> => (await Promise.all([listens(port, '127.0.0.1'), listens(port, '::1')])).some(Boolean)

const bindable = (port: number): Promise<boolean> =>
  new Promise((done) => {
    const server = createServer()
    server.once('error', () => done(false))
    server.listen(port, '127.0.0.1', () => server.close(() => done(true)))
  })

async function freePort(from: number): Promise<number> {
  for (let port = from; port < Math.min(from + 200, 65_535); port++) if (!(await inUse(port)) && (await bindable(port))) return port
  throw new Error(`No free port was found above ${from}.`)
}

interface Running {
  folder: string
  name: string
  status: DevServer['status']
  port?: number
  url?: string
  error?: string
  child?: ChildProcess
  log: string
  ready: Promise<void>
}

export interface DevServerHost {
  /** Folder chosen when the chat was started, where `.claude/launch.json` is looked for. */
  folder(sessionId: string): string
  variables(sessionId: string): Record<string, string>
  changed(): void
}

/** Chats in the same folder share their servers, because they would fight over the port. */
export class DevServers {
  private readonly host: DevServerHost
  private readonly running = new Map<string, Running>()

  constructor(host: DevServerHost) {
    this.host = host
  }

  private key(folder: string, name: string): string {
    return `${folder.toLowerCase()}|${name}`
  }

  file(sessionId: string): string {
    return join(this.host.folder(sessionId), '.claude', 'launch.json')
  }

  config(sessionId: string): LaunchFile {
    const path = this.file(sessionId)
    return existsSync(path) ? parseLaunch(readFileSync(path, 'utf8')) : { configs: [], autoVerify: true }
  }

  list(sessionId: string): { servers: DevServer[]; autoVerify: boolean; error?: string } {
    const folder = this.host.folder(sessionId)
    const file = this.config(sessionId)
    const servers = file.configs.map((c): DevServer => {
      const r = this.running.get(this.key(folder, c.name))
      return { id: c.name, name: c.name, status: r?.status ?? 'stopped', port: r?.port ?? c.port, url: r?.url ?? c.url ?? `http://localhost:${c.port}`, ...(r?.error ? { error: r.error } : {}) }
    })
    // A server whose entry was removed from the file can still be stopped.
    for (const r of this.running.values()) {
      if (r.folder !== folder || r.status === 'stopped' || servers.some((s) => s.name === r.name)) continue
      servers.push({ id: r.name, name: r.name, status: r.status, ...(r.port ? { port: r.port } : {}), ...(r.url ? { url: r.url } : {}) })
    }
    return { servers, autoVerify: file.autoVerify, ...(file.error ? { error: file.error } : {}) }
  }

  async start(sessionId: string, name: string): Promise<{ url: string; port: number; moved?: boolean; already?: boolean }> {
    const folder = this.host.folder(sessionId)
    const file = this.config(sessionId)
    const config = file.configs.find((c) => c.name === name)
    if (!config) throw new Error(file.error ?? `There is no server "${name}" in .claude/launch.json. ${file.configs.length ? `It has: ${file.configs.map((c) => c.name).join(', ')}.` : 'Add one first.'}`)
    const key = this.key(folder, name)
    const known = this.running.get(key)
    if (known && (known.status === 'running' || known.status === 'starting')) {
      await known.ready
      return { url: known.url!, port: known.port!, already: true }
    }
    if (!config.runtimeExecutable && !config.program) {
      // Somebody else runs this server; the pane only looks at it.
      const entry: Running = { folder, name, status: 'running', port: config.port, url: config.url!, log: '', ready: Promise.resolve() }
      if (isLocalHost(new URL(config.url!).hostname) && !(await inUse(config.port))) throw new Error(`Nothing answers at ${config.url}. Start that server first.`)
      this.running.set(key, entry)
      this.host.changed()
      return { url: config.url!, port: config.port }
    }

    const cwd = resolve(folder, (config.cwd ?? '').replaceAll('${workspaceFolder}', folder) || '.')
    if (!existsSync(cwd)) throw new Error(`The folder ${cwd} of "${name}" does not exist.`)
    let { port } = config
    if (await inUse(port)) {
      if (config.autoPort === false) throw new Error(`Port ${port} is already in use, and "${name}" needs exactly this port. Free it and try again.`)
      if (config.autoPort === undefined && portIsFixed(config, cwd)) throw new Error(`Port ${port} is already in use, and the script that starts "${name}" sets it itself. Free the port, or let the script read PORT and set "autoPort": true.`)
      port = await freePort(port + 1)
    }
    const program = config.program ? { name: 'node', args: [config.program, ...withPort(config.args, port)] } : { name: config.runtimeExecutable!, args: withPort(config.runtimeArgs, port) }
    const command = startable(program.name, program.args.map((a) => a.replaceAll('${workspaceFolder}', folder)), cwd)
    const address = config.url ? new URL(config.url) : new URL(`http://localhost:${port}`)
    if (isLocalHost(address.hostname)) address.port = String(port)
    const child = spawn(command.file, command.args, {
      cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], ...(command.verbatim ? { windowsVerbatimArguments: true } : {}),
      env: cleanEnv({ ...this.host.variables(sessionId), ...config.env, PORT: String(port), BROWSER: 'none', FORCE_COLOR: '0' })
    })
    const entry: Running = { folder, name, status: 'starting', port, url: address.href.replace(/\/$/, ''), child, log: '', ready: Promise.resolve() }
    this.running.set(key, entry)
    const keep = (data: Buffer): void => {
      entry.log = (entry.log + stripAnsi(data.toString())).slice(-200_000)
    }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    let startError: string | undefined
    child.on('error', (error) => (startError = error.message))
    child.on('close', (code) => {
      delete entry.child
      if (entry.status === 'stopped') return
      entry.status = 'failed'
      entry.error = startError ?? `It ended with code ${code}.`
      this.host.changed()
    })
    entry.ready = (async () => {
      const until = Date.now() + 90_000
      while (Date.now() < until) {
        if (entry.status === 'failed' || entry.status === 'stopped') throw new Error(`"${name}" did not start. ${entry.error ?? ''}\n${entry.log.slice(-1500)}`.trim())
        if (await inUse(port)) return
        await new Promise((r) => setTimeout(r, 250))
      }
      throw new Error(`"${name}" did not answer on port ${port} within 90 seconds. Last output:\n${entry.log.slice(-1500)}`)
    })()
    this.host.changed()
    try {
      await entry.ready
      entry.status = 'running'
      return { url: entry.url!, port, ...(port !== config.port ? { moved: true } : {}) }
    } catch (error) {
      if (entry.child) {
        entry.status = 'failed'
        entry.error = 'It did not answer in time.'
        void this.end(entry)
      }
      throw error
    } finally {
      this.host.changed()
    }
  }

  private async end(entry: Running): Promise<void> {
    if (entry.child?.pid) await endTree(entry.child.pid)
  }

  async stop(sessionId: string, name: string): Promise<void> {
    const entry = this.running.get(this.key(this.host.folder(sessionId), name))
    if (!entry) return
    entry.status = 'stopped'
    delete entry.error
    await this.end(entry)
    this.host.changed()
  }

  async stopAll(sessionId?: string): Promise<void> {
    const folder = sessionId ? this.host.folder(sessionId) : undefined
    await Promise.all(
      [...this.running.values()].filter((r) => !folder || r.folder === folder).map(async (r) => {
        r.status = 'stopped'
        await this.end(r)
      })
    )
    this.host.changed()
  }

  logs(sessionId: string, name: string): string {
    return this.running.get(this.key(this.host.folder(sessionId), name))?.log ?? ''
  }

  /** Changes one setting and leaves comments and everything else in the file alone. */
  async setAutoVerify(sessionId: string, on: boolean): Promise<void> {
    const path = this.file(sessionId)
    const text = await readFile(path, 'utf8').catch(() => undefined)
    if (text === undefined) {
      await mkdir(join(path, '..'), { recursive: true })
      await writeFile(path, `${JSON.stringify({ version: '0.0.1', autoVerify: on, configurations: [] }, null, 2)}\n`)
    } else if (/"autoVerify"\s*:\s*(true|false)/.test(text)) await writeFile(path, text.replace(/("autoVerify"\s*:\s*)(true|false)/, `$1${on}`))
    else await writeFile(path, text.replace(/\{/, `{\n  "autoVerify": ${on},`))
    this.host.changed()
  }
}

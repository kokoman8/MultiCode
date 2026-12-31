// Real Windows terminals (ConPTY), a few per chat.
import { randomUUID } from 'node:crypto'
import { basename } from 'node:path'
import headless from '@xterm/headless'
import { spawn, type IPty } from 'node-pty'
import type { TerminalInfo } from '../../shared/types.ts'
import type { EventName, Events } from '../../shared/ipc.ts'
import { cleanEnv } from '../env.ts'
import { onPath } from '../paths.ts'

const KEEP = 300_000

interface Term {
  info: TerminalInfo
  sessionId: string
  pty: IPty
  /** Raw output, replayed when a window opens the terminal again. */
  raw: string
  /** A copy of the screen, so Claude can read plain lines. */
  screen: InstanceType<typeof headless.Terminal>
}

export class Terminals {
  private readonly terms = new Map<string, Term>()
  private readonly emit: <K extends EventName>(name: K, payload: Events[K]) => void

  constructor(emit: <K extends EventName>(name: K, payload: Events[K]) => void) {
    this.emit = emit
  }

  open(options: { sessionId: string; cwd: string; cols: number; rows: number; env: Record<string, string>; command?: string[] }): TerminalInfo {
    const shell = onPath('pwsh') ?? onPath('powershell') ?? process.env['ComSpec'] ?? 'cmd.exe'
    const [file, ...args] = options.command?.length ? options.command : [shell, ...(/powershell|pwsh/i.test(shell) ? ['-NoLogo'] : [])]
    const cols = Math.max(20, options.cols)
    const rows = Math.max(4, options.rows)
    const pty = spawn(file!, args, { name: 'xterm-256color', cwd: options.cwd, cols, rows, env: cleanEnv({ TERM_PROGRAM: 'MultiCode', ...options.env }) })
    const same = [...this.terms.values()].filter((t) => t.sessionId === options.sessionId).length
    const info: TerminalInfo = { id: randomUUID(), title: options.command ? basename(file!).replace(/\.exe$/i, '') : same ? `Terminal ${same + 1}` : 'Terminal', cwd: options.cwd }
    const term: Term = { info, sessionId: options.sessionId, pty, raw: '', screen: new headless.Terminal({ cols, rows, scrollback: 2000, allowProposedApi: true }) }
    this.terms.set(info.id, term)
    pty.onData((data) => {
      term.raw = (term.raw + data).slice(-KEEP)
      term.screen.write(data)
      this.emit('terminal', { id: info.id, sessionId: options.sessionId, data })
    })
    pty.onExit(({ exitCode }) => {
      if (!this.terms.has(info.id)) return
      info.exited = exitCode
      this.emit('terminal', { id: info.id, sessionId: options.sessionId, exit: exitCode })
      this.publish(options.sessionId)
    })
    this.publish(options.sessionId)
    return info
  }

  private publish(sessionId: string): void {
    this.emit('terminals', { sessionId, list: this.list(sessionId) })
  }

  list(sessionId: string): TerminalInfo[] {
    return [...this.terms.values()].filter((t) => t.sessionId === sessionId).map((t) => ({ ...t.info }))
  }

  owner(id: string): string | undefined {
    return this.terms.get(id)?.sessionId
  }

  raw(id: string): string {
    return this.terms.get(id)?.raw ?? ''
  }

  write(id: string, data: string): void {
    const term = this.terms.get(id)
    if (term && term.info.exited === undefined) term.pty.write(data)
  }

  resize(id: string, cols: number, rows: number): void {
    const term = this.terms.get(id)
    if (!term || term.info.exited !== undefined || cols < 2 || rows < 2) return
    term.pty.resize(cols, rows)
    term.screen.resize(cols, rows)
  }

  close(id: string): void {
    const term = this.terms.get(id)
    if (!term) return
    this.terms.delete(id)
    if (term.info.exited === undefined) term.pty.kill()
    term.screen.dispose()
    this.publish(term.sessionId)
  }

  closeAll(sessionId?: string): void {
    for (const [id, term] of this.terms) if (!sessionId || term.sessionId === sessionId) this.close(id)
  }

  /** The last lines as plain text, for Claude's read_terminal tool. */
  text(sessionId: string, id: string | undefined, lines: number): string {
    const mine = [...this.terms.values()].filter((t) => t.sessionId === sessionId)
    const term = id ? mine.find((t) => t.info.id === id) : mine[mine.length - 1]
    if (!term) return 'There is no terminal with this ID.'
    const buffer = term.screen.buffer.active
    const rows: string[] = []
    for (let y = 0; y < buffer.length; y++) {
      const line = buffer.getLine(y)
      if (!line) continue
      const text = line.translateToString(true)
      if (line.isWrapped && rows.length) rows[rows.length - 1] += text
      else rows.push(text)
    }
    while (rows.length && !rows[rows.length - 1]!.trim()) rows.pop()
    return rows.slice(-lines).join('\n')
  }
}

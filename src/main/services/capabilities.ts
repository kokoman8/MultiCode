// What the CLI offers in a folder: models, commands, skills, agents.
// It is asked once per folder without sending a message, so it costs nothing.
import { join } from 'node:path'
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { isBare, mendModels } from '../../shared/models.ts'
import type { Capabilities } from '../../shared/types.ts'
import { capabilitiesFrom } from '../engine/claude.ts'
import { cleanEnv } from '../env.ts'
import { claudePath, home } from '../paths.ts'
import { JsonStore } from '../store.ts'

const FRESH = 10 * 60_000
/** When to ask again after a bare list of models. */
const AGAIN = [5_000, 20_000, 60_000]

export class CapabilityCache {
  private readonly store: JsonStore<{ byFolder: Record<string, Capabilities> }>
  private readonly asking = new Map<string, Promise<Capabilities>>()

  private readonly tries = new Map<string, number>()
  private readonly timers = new Set<NodeJS.Timeout>()
  private readonly news: (cwd: string, isHome: boolean, caps: Capabilities) => void

  constructor(folder: string, news: (cwd: string, isHome: boolean, caps: Capabilities) => void = () => {}) {
    this.news = news
    this.store = new JsonStore(join(folder, 'capabilities.json'), { byFolder: {} })
  }

  note(cwd: string, answer: Capabilities): Capabilities {
    const key = cwd.toLowerCase()
    const bare = isBare(answer.models)
    // A bare list is not kept as fresh, so the next look asks again.
    const caps = bare ? { ...this.mend(answer), at: Date.now() - FRESH } : answer
    if (bare) this.askAgain(cwd)
    else this.tries.delete(key)
    this.store.update((s) => {
      s.byFolder[cwd.toLowerCase()] = caps
      const all = Object.entries(s.byFolder)
      if (all.length > 40) s.byFolder = Object.fromEntries(all.sort((a, b) => b[1].at - a[1].at).slice(0, 30))
    })
    this.news(cwd, key === home.toLowerCase(), caps)
    return caps
  }

  private mend(caps: Capabilities): Capabilities {
    if (!isBare(caps.models)) return caps
    const full = Object.values(this.store.value.byFolder).filter((c) => c.models.some((m) => m.more)).sort((a, b) => b.at - a.at)[0]
    return { ...caps, models: mendModels(caps.models, full?.models) }
  }

  private askAgain(cwd: string): void {
    const tried = this.tries.get(cwd.toLowerCase()) ?? 0
    const wait = AGAIN[tried]
    if (wait === undefined) return
    this.tries.set(cwd.toLowerCase(), tried + 1)
    const timer = setTimeout(() => {
      this.timers.delete(timer)
      void this.ask(cwd).catch(() => {})
    }, wait)
    this.timers.add(timer)
  }

  /** Any earlier answer is good enough to draw a menu; it is renewed behind the scenes. */
  async get(cwd: string | undefined, refresh = false): Promise<Capabilities> {
    const folder = cwd ?? home
    const known = this.store.value.byFolder[folder.toLowerCase()]
    if (known && !refresh) {
      if (Date.now() - known.at >= FRESH || isBare(known.models)) void this.ask(folder).catch(() => {})
      return this.mend(known)
    }
    return this.ask(folder)
  }

  private ask(folder: string): Promise<Capabilities> {
    const running = this.asking.get(folder)
    if (running) return running
    const asked = (async () => {
      let release = (): void => {}
      const open = new Promise<void>((resolve) => (release = resolve))
      // eslint-disable-next-line require-yield
      const nothing = async function* (): AsyncGenerator<SDKUserMessage> {
        await open
      }
      const probe = query({ prompt: nothing(), options: { pathToClaudeCodeExecutable: claudePath, cwd: folder, env: cleanEnv(), persistSession: false } })
      try {
        const caps = capabilitiesFrom(await probe.initializationResult())
        return this.note(folder, caps)
      } finally {
        release()
        probe.close()
      }
    })().finally(() => this.asking.delete(folder))
    this.asking.set(folder, asked)
    return asked
  }

  close(): void {
    for (const timer of this.timers) clearTimeout(timer)
    this.store.close()
  }
}

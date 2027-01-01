// What the app shows about ChatGPT: login, plan, usage and models.
import type { Capabilities, CodexState, UsageLimit } from '../../shared/types.ts'
import { readCodex } from '../engine/codex.ts'
import { NOT_INSTALLED } from '../engine/codex-rpc.ts'
import { codexCommand } from '../paths.ts'

const FRESH = 5 * 60_000

export class Codex {
  private state: CodexState = { status: 'loading', limits: [], models: [] }
  private skills: { name: string; description: string }[] = []
  private reading: Promise<CodexState> | undefined
  private retry?: NodeJS.Timeout
  private at = 0
  private readonly changed: (state: CodexState) => void

  constructor(changed: (state: CodexState) => void) {
    this.changed = changed
  }

  get(): CodexState {
    return this.state
  }

  private set(state: CodexState): CodexState {
    clearTimeout(this.retry)
    if (state.status === 'error' || (state.status === 'ok' && state.message && !state.limits.length)) {
      this.retry = setTimeout(() => void this.read(true), 60_000)
      this.retry.unref()
    }
    this.state = state
    this.changed(state)
    return state
  }

  async read(refresh = false): Promise<CodexState> {
    if (!refresh && this.state.status === 'ok' && Date.now() - this.at < FRESH) return this.state
    this.reading ??= this.ask().finally(() => (this.reading = undefined))
    return this.reading
  }

  private async ask(): Promise<CodexState> {
    if (!codexCommand()) return this.set({ status: 'missing', message: NOT_INSTALLED, limits: [], models: [] })
    try {
      const { state, skills } = await readCodex()
      this.skills = skills
      this.at = Date.now()
      return this.set(state)
    } catch (error) {
      // Earlier numbers stay visible with their age.
      return this.set({ ...this.state, status: 'error', message: (error as Error).message })
    }
  }

  /** Newer numbers that came while a chat was running. Only the windows named there are replaced. */
  note(limits: UsageLimit[]): void {
    if (limits.length === 0) return
    const rest = this.state.limits.filter((old) => !limits.some((l) => l.key === old.key))
    this.set({ ...this.state, limits: [...limits, ...rest], measuredAt: Date.now() })
  }

  async capabilities(refresh = false): Promise<Capabilities> {
    const state = await this.read(refresh)
    return {
      provider: 'codex', models: state.models, agents: [], outputStyles: [], at: this.at || Date.now(), ...(state.version ? { version: state.version } : {}),
      commands: [
        { name: 'compact', description: 'Summarize the conversation to free up context', source: 'builtin' },
        { name: 'review', description: 'Review the uncommitted changes, or what you describe', hint: '[what to look at]', source: 'builtin' },
        ...this.skills.map((s) => ({ name: `$${s.name}`, description: s.description, source: 'skill' }))
      ]
    }
  }
}

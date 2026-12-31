import { join } from 'node:path'
import { DEFAULT_SETTINGS } from '../shared/defaults.ts'
import type { Settings } from '../shared/types.ts'
import { JsonStore } from './store.ts'

export class SettingsStore {
  private readonly store: JsonStore<Settings>
  private readonly listeners = new Set<(settings: Settings, changed: (keyof Settings)[]) => void>()

  constructor(folder: string) {
    this.store = new JsonStore(join(folder, 'settings.json'), DEFAULT_SETTINGS)
    // Newer versions add fields inside the nested groups.
    const v = this.store.value
    v.notifications = { ...DEFAULT_SETTINGS.notifications, ...v.notifications }
    v.quietHours = { ...DEFAULT_SETTINGS.quietHours, ...v.quietHours }
    v.breakReminder = { ...DEFAULT_SETTINGS.breakReminder, ...v.breakReminder }
    v.autoSwitch = { ...DEFAULT_SETTINGS.autoSwitch, ...v.autoSwitch }
  }

  get problem(): string | undefined {
    return this.store.problem
  }

  get(): Settings {
    return this.store.value
  }

  set(change: Partial<Settings>): Settings {
    const changed = (Object.keys(change) as (keyof Settings)[]).filter((k) => JSON.stringify(change[k]) !== JSON.stringify(this.store.value[k]))
    if (changed.length === 0) return this.store.value
    const next = { ...this.store.value, ...change }
    // An empty choice means: no choice of mine, use the usual one.
    for (const key of ['defaultModel', 'defaultEffort', 'editor', 'codexModel', 'codexEffort'] as const) if (next[key] === '') delete next[key]
    this.store.value = next
    this.store.save()
    for (const listener of this.listeners) listener(this.store.value, changed)
    return this.store.value
  }

  onChange(listener: (settings: Settings, changed: (keyof Settings)[]) => void): void {
    this.listeners.add(listener)
  }

  close(): void {
    this.store.close()
  }
}

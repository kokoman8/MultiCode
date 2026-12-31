// Saved starting points: folder, variables and defaults for new chats.
// Values of variables can be secrets, so Windows encrypts them for this user.
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { safeStorage } from 'electron'
import type { Environment } from '../../shared/types.ts'
import { isProtected } from '../env.ts'
import { JsonStore } from '../store.ts'

interface Saved extends Omit<Environment, 'variables'> {
  /** Name to encrypted value. */
  values: Record<string, string>
}

export class Environments {
  private readonly store: JsonStore<{ list: Saved[] }>

  get problem(): string | undefined {
    return this.store.problem
  }

  constructor(folder: string) {
    this.store = new JsonStore(join(folder, 'environments.json'), { list: [] })
  }

  list(): Environment[] {
    return this.store.value.list.map(({ values, ...rest }) => ({ ...rest, variables: Object.keys(values) }))
  }

  values(id: string | undefined): Record<string, string> {
    const saved = this.store.value.list.find((e) => e.id === id)
    if (!saved) return {}
    const plain: Record<string, string> = {}
    for (const [name, value] of Object.entries(saved.values)) {
      try {
        plain[name] = safeStorage.decryptString(Buffer.from(value, 'base64'))
      } catch {
        // Written by another Windows user; it cannot be read here.
      }
    }
    return plain
  }

  save(env: Omit<Environment, 'variables'>, values: Record<string, string>): Environment[] {
    const encrypted: Record<string, string> = {}
    for (const [name, value] of Object.entries(values)) {
      if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(name)) throw new Error(`"${name}" cannot be the name of a variable.`)
      if (isProtected(name)) throw new Error(`${name} would change which account Claude uses. Accounts are managed by cswap.`)
      encrypted[name] = safeStorage.encryptString(value).toString('base64')
    }
    const id = env.id || randomUUID()
    this.store.update((s) => {
      const at = s.list.findIndex((e) => e.id === id)
      const next = { ...env, id, values: encrypted }
      if (at < 0) s.list.push(next)
      else s.list[at] = next
    })
    return this.list()
  }

  remove(id: string): Environment[] {
    this.store.update((s) => (s.list = s.list.filter((e) => e.id !== id)))
    return this.list()
  }

  close(): void {
    this.store.close()
  }
}

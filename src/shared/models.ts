// Names of Claude models, and what to do when the CLI gives only a bare list.
import type { ModelInfo } from './types.ts'

/** "claude-opus-5-6" → "Opus 5.6". */
export const modelName = (id: string): string => {
  const [, family, version] = /^claude-([a-z]+)-(\d+(?:-\d{1,2})?)(?:-\d{8})?$/.exec(id) ?? []
  return family && version ? `${family[0]!.toUpperCase()}${family.slice(1)} ${version.replace('-', '.')}` : id
}

/**
 * Until the CLI has loaded its list of models it answers with four bare names
 * ("Opus", "Fable" …) and no earlier models.
 */
export function isBare(models: ModelInfo[]): boolean {
  const main = models.filter((m) => m.id !== 'default' && !m.more && m.resolved)
  return main.length > 0 && main.every((m) => !/\d/.test(m.name))
}

/** A bare list with its version numbers, and with the earlier models of a full list seen before. */
export function mendModels(models: ModelInfo[], known: ModelInfo[] = []): ModelInfo[] {
  if (!isBare(models)) return models
  const named = models.map((m) => {
    const name = m.resolved && m.id !== 'default' ? modelName(m.resolved.replace(/\[1m\]$/, '')) : ''
    return /\d/.test(name) && name !== m.resolved ? { ...m, name } : m
  })
  const has = new Set(named.flatMap((m) => [m.id, m.resolved]))
  return [...named, ...known.filter((m) => m.more && !has.has(m.id) && !has.has(m.resolved))]
}

// What a file edit would change, worked out before I allow it.
import { readFile, realpath, stat } from 'node:fs/promises'
import { structuredPatch } from 'diff'
import type { PatchHunk } from '../../shared/types.ts'
import { isSecret } from '../services/files.ts'

const LIMIT = 2_000_000
const str = (value: unknown): string => (typeof value === 'string' ? value : '')

interface Change {
  old_string?: unknown
  new_string?: unknown
  replace_all?: unknown
}

function apply(text: string, change: Change): string | undefined {
  const [from, to] = [str(change.old_string).replaceAll('\r\n', '\n'), str(change.new_string).replaceAll('\r\n', '\n')]
  if (!from) return text ? undefined : to
  if (!text.includes(from)) return undefined
  return change.replace_all === true ? text.split(from).join(to) : text.replace(from, () => to)
}

/** Hunks with the real line numbers, or nothing when the edit does not fit the file. */
export async function previewEdit(toolName: string, input: Record<string, unknown>): Promise<PatchHunk[] | undefined> {
  const path = str(input['file_path'])
  if (!path || !['Edit', 'MultiEdit', 'Write'].includes(toolName)) return undefined
  // Login files are never opened, not even to show what would change in them, nor through a link.
  if (isSecret(path) || isSecret(await realpath(path).catch(() => path))) return undefined
  try {
    const size = await stat(path).then((s) => s.size, () => 0)
    if (size > LIMIT) return undefined
    const before = size ? (await readFile(path, 'utf8')).replaceAll('\r\n', '\n') : ''
    if (before.includes('\0')) return undefined
    let after: string | undefined
    if (toolName === 'Write') after = str(input['content']).replaceAll('\r\n', '\n')
    else {
      const changes = toolName === 'Edit' ? [input as Change] : Array.isArray(input['edits']) ? (input['edits'] as Change[]) : []
      after = changes.reduce<string | undefined>((text, change) => (text === undefined ? undefined : apply(text, change)), before)
    }
    if (after === undefined || after === before) return undefined
    return structuredPatch('a', 'b', before, after, '', '', { context: 3, timeout: 800 })?.hunks as PatchHunk[] | undefined
  } catch {
    return undefined
  }
}

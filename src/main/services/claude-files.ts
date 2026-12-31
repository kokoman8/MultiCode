// Reads and changes the CLI's own settings files, the same way its commands do.
import { copyFile, mkdir, readdir, readFile, rename, stat, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import type { HookEntry, SkillEntry } from '../../shared/ipc.ts'
import type { RuleEntry } from '../../shared/types.ts'
import { claudeHome } from '../paths.ts'
import { projectOf } from '../sessions/catalog.ts'

type Raw = Record<string, any>
type Scope = 'user' | 'project' | 'local'

export const managedFolder = join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'ClaudeCode')

export const settingsFile = (scope: Scope, cwd?: string): string => {
  if (scope === 'user') return join(claudeHome, 'settings.json')
  if (!cwd) throw new Error('Choose a project first.')
  return join(projectOf(cwd), '.claude', scope === 'project' ? 'settings.json' : 'settings.local.json')
}

export async function readSettings(path: string): Promise<Raw> {
  const text = await readFile(path, 'utf8').catch(() => '')
  if (!text.trim()) return {}
  try {
    return JSON.parse(text.replace(/^\uFEFF/, '')) as Raw
  } catch (error) {
    throw new Error(`${path} cannot be read: ${(error as Error).message}`)
  }
}

/** Changes one file and leaves everything else in it as it was. The old version stays next to it. */
export async function changeSettings(path: string, change: (settings: Raw) => void): Promise<void> {
  const settings = await readSettings(path)
  change(settings)
  await mkdir(dirname(path), { recursive: true })
  if (await stat(path).catch(() => undefined)) await copyFile(path, `${path}.switchboard-backup`)
  const temporary = `${path}.${process.pid}.tmp`
  await writeFile(temporary, `${JSON.stringify(settings, null, 2)}\n`)
  await rename(temporary, path)
}

const layers = (cwd?: string): { scope: RuleEntry['scope']; file: string }[] => [
  { scope: 'managed', file: join(managedFolder, 'managed-settings.json') },
  { scope: 'user', file: settingsFile('user') },
  ...(cwd ? [{ scope: 'project' as const, file: settingsFile('project', cwd) }, { scope: 'local' as const, file: settingsFile('local', cwd) }] : [])
]

export async function listRules(cwd?: string): Promise<RuleEntry[]> {
  const rules: RuleEntry[] = []
  for (const { scope, file } of layers(cwd)) {
    const permissions = ((await readSettings(file).catch(() => ({}) as Raw))['permissions'] ?? {}) as Raw
    for (const behavior of ['deny', 'ask', 'allow'] as const) {
      for (const rule of Array.isArray(permissions[behavior]) ? permissions[behavior] : []) if (typeof rule === 'string') rules.push({ scope, file, behavior, rule })
    }
  }
  return rules
}

export async function editRule(edit: { action: 'add' | 'remove'; scope: Scope; behavior: 'allow' | 'ask' | 'deny'; rule: string; cwd?: string }): Promise<RuleEntry[]> {
  const rule = edit.rule.trim()
  if (edit.action === 'add' && !/^[A-Za-z_][\w-]*(__[\w*-]+)*(\([\s\S]*\))?$/.test(rule)) throw new Error('A rule is a tool name, with an optional pattern in brackets, such as Bash(npm test:*).')
  await changeSettings(settingsFile(edit.scope, edit.cwd), (settings) => {
    const permissions = (settings['permissions'] ??= {}) as Raw
    const list = (Array.isArray(permissions[edit.behavior]) ? permissions[edit.behavior] : []) as string[]
    permissions[edit.behavior] = edit.action === 'add' ? [...new Set([...list, rule])] : list.filter((r) => r !== rule)
  })
  return listRules(edit.cwd)
}

export async function listHooks(cwd?: string): Promise<HookEntry[]> {
  const found: HookEntry[] = []
  for (const { scope, file } of layers(cwd)) {
    const hooks = ((await readSettings(file).catch(() => ({}) as Raw))['hooks'] ?? {}) as Record<string, unknown>
    for (const [event, groups] of Object.entries(hooks)) {
      for (const group of Array.isArray(groups) ? (groups as Raw[]) : []) {
        for (const hook of Array.isArray(group['hooks']) ? (group['hooks'] as Raw[]) : []) {
          const command = [hook['command'] ?? hook['url'] ?? hook['prompt'] ?? hook['type'], ...(Array.isArray(hook['args']) ? hook['args'] : [])].map(String).join(' ')
          found.push({ scope, file, event, command, ...(group['matcher'] ? { matcher: String(group['matcher']) } : {}) })
        }
      }
    }
  }
  return found
}

/** Values between the `---` lines at the top of a markdown file. */
export function frontmatter(text: string): Record<string, string> {
  const block = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1]
  const values: Record<string, string> = {}
  const lines = block?.split(/\r?\n/) ?? []
  for (let n = 0; n < lines.length; n++) {
    const match = /^\s*([\w-]+):\s*(.*)$/.exec(lines[n]!)
    // "description: >" and "|" put the text on the indented lines below.
    if (match && /^[>|][+-]?\d?$/.test(match[2]!.trim())) {
      const indent = /^\s*/.exec(lines[n]!)![0].length
      const text: string[] = []
      while (n + 1 < lines.length && (!lines[n + 1]!.trim() || /^\s*/.exec(lines[n + 1]!)![0].length > indent)) text.push(lines[++n]!.trim())
      const joined = text.join(match[2]!.startsWith('>') ? ' ' : '\n').trim()
      if (joined) values[match[1]!] ??= joined
      continue
    }
    if (match && match[2]) values[match[1]!] ??= match[2].trim().replace(/^(['"])(.*)\1$/, '$2')
  }
  return values
}

export async function markdownIn(folder: string, depth = 4): Promise<string[]> {
  const found: string[] = []
  const visit = async (dir: string, left: number): Promise<void> => {
    for (const entry of await readdir(dir, { withFileTypes: true }).catch(() => [])) {
      const path = join(dir, entry.name)
      if (entry.isDirectory() && left > 0) await visit(path, left - 1)
      else if (entry.isFile() && entry.name.toLowerCase().endsWith('.md')) found.push(path)
    }
  }
  await visit(folder, depth)
  return found
}

/** Skills, commands and agents that are plain files of mine or of the project. */
export async function listSkills(cwd?: string): Promise<SkillEntry[]> {
  const places: { folder: string; source: string; skill: boolean }[] = [
    { folder: join(claudeHome, 'skills'), source: 'user', skill: true },
    { folder: join(claudeHome, 'commands'), source: 'user', skill: false },
    ...(cwd ? [{ folder: join(projectOf(cwd), '.claude', 'skills'), source: 'project', skill: true }, { folder: join(projectOf(cwd), '.claude', 'commands'), source: 'project', skill: false }] : [])
  ]
  const lists = await Promise.all(
    places.map(async ({ folder, source, skill }) => {
      const files = (await markdownIn(folder)).filter((f) => !skill || /[\\/]SKILL\.md$/i.test(f))
      return Promise.all(
        files.map(async (path): Promise<SkillEntry> => {
          const facts = frontmatter(await readFile(path, 'utf8').catch(() => ''))
          const name = facts['name'] ?? (skill ? path.split(/[\\/]/).at(-2)! : path.slice(folder.length + 1, -3).replaceAll('\\', ':'))
          return { name, description: facts['description'] ?? '', source, path }
        })
      )
    })
  )
  return lists.flat().sort((a, b) => a.name.localeCompare(b.name))
}

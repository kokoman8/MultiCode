// Where everything lives. Tests point these at stand-ins through SWITCHBOARD_*
// variables, which only count when the app is started with --test-mode.
import { existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

export const testMode = process.argv.includes('--test-mode')

const override = (name: string): string | undefined => {
  const value = testMode ? process.env[`SWITCHBOARD_${name}`] : undefined
  return value ? resolve(value) : undefined
}

export const home = override('HOME') ?? homedir()
export const claudeHome = override('CLAUDE_HOME') ?? join(home, '.claude')
export const projectsDir = join(claudeHome, 'projects')
export const claudePath = override('CLAUDE') ?? join(home, '.local', 'bin', 'claude.exe')
export const cswapPath = override('CSWAP') ?? join(home, '.local', 'bin', 'cswap.exe')
export const localAppData = override('LOCALAPPDATA') ?? process.env['LOCALAPPDATA'] ?? join(home, 'AppData', 'Local')

/** First match for a program on PATH, without starting a shell. */
export function onPath(name: string): string | undefined {
  const extensions = ['.exe', '.cmd', '.bat', '']
  for (const dir of (process.env['PATH'] ?? '').split(delimiter)) {
    if (!dir) continue
    for (const ext of extensions) {
      const candidate = join(dir, name + ext)
      if (existsSync(candidate)) return candidate
    }
  }
  return undefined
}

let codexTarget: { file: string; args: string[] } | null | undefined

/**
 * npm installs Codex as a `.cmd` file, which Windows only starts through a
 * shell. The wrapper runs a script with Node, so that script is started
 * directly and arguments stay an array.
 */
export function codexCommand(): { file: string; args: string[] } | null {
  const fake = override('CODEX')
  if (fake) return fake.endsWith('.mjs') ? { file: 'node', args: [fake] } : { file: fake, args: [] }
  if (codexTarget !== undefined) return codexTarget
  const found = onPath('codex')
  if (!found) return (codexTarget = null)
  if (/\.exe$/i.test(found)) return (codexTarget = { file: found, args: [] })
  const root = join(found, '..', 'node_modules', '@openai', 'codex')
  const script = join(root, 'bin', 'codex.js')
  const node = onPath('node')
  if (existsSync(script) && node) return (codexTarget = { file: node, args: [script] })
  return (codexTarget = null)
}

export const ghPath = (): string | undefined => override('GH') ?? onPath('gh')
export const gitPath = (): string | undefined => onPath('git')

/** The CLI names a project folder after its path with everything else dashed. */
export const slugOf = (folder: string): string => folder.replace(/[^a-zA-Z0-9]/g, '-')

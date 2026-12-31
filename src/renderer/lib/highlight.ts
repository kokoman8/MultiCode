// Syntax colours. highlight.js escapes the code itself, so its output is safe to insert.
import hljs from 'highlight.js/lib/common'
import dockerfile from 'highlight.js/lib/languages/dockerfile'
import powershell from 'highlight.js/lib/languages/powershell'

hljs.registerLanguage('powershell', powershell)
hljs.registerLanguage('dockerfile', dockerfile)
hljs.registerAliases(['jsonc', 'json5', 'jsonl'], { languageName: 'json' })
hljs.registerAliases(['bat', 'cmd'], { languageName: 'powershell' })

const BY_EXTENSION: Record<string, string> = {
  mts: 'typescript', cts: 'typescript', tsx: 'typescript', jsx: 'javascript', mjs: 'javascript', cjs: 'javascript', htm: 'xml', html: 'xml', svg: 'xml', vue: 'xml', svelte: 'xml', yml: 'yaml', h: 'cpp', hpp: 'cpp', cc: 'cpp', cxx: 'cpp', ino: 'cpp',
  ps1: 'powershell', psm1: 'powershell', zsh: 'bash', sh: 'bash', toml: 'ini', cfg: 'ini', conf: 'ini', env: 'ini', md: 'markdown', mdx: 'markdown', gradle: 'kotlin', kts: 'kotlin', csproj: 'xml', xaml: 'xml'
}
export const languageOf = (path: string): string | undefined => {
  const name = path.replaceAll('\\', '/').split('/').pop()?.toLowerCase() ?? ''
  if (name === 'dockerfile' || name === 'makefile') return name
  const extension = name.includes('.') ? name.split('.').pop()! : ''
  const language = BY_EXTENSION[extension] ?? extension
  return language && hljs.getLanguage(language) ? language : undefined
}

const cache = new Map<string, string>()
const LIMIT = 60_000

/** HTML with colour classes, or undefined when the language is unknown or the code too long. */
export function highlight(code: string, language: string | undefined): string | undefined {
  if (!language || code.length > LIMIT || !hljs.getLanguage(language)) return undefined
  const key = `${language}\n${code}`
  const known = cache.get(key)
  if (known !== undefined) return known
  let html: string
  try {
    html = hljs.highlight(code, { language, ignoreIllegals: true }).value
  } catch {
    return undefined
  }
  if (cache.size > 4000) cache.clear()
  cache.set(key, html)
  return html
}

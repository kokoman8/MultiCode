// `claude plugin …` and `claude mcp …` of the stand-in, kept in one JSON file.
import { existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const START = {
  installed: [{ id: 'tidy@example-market', version: '1.2.0', scope: 'user', enabled: true, displayName: 'Tidy', summary: 'Formats changed files' }],
  available: [
    { pluginId: 'tidy@example-market', name: 'tidy', description: 'Formats changed files', marketplaceName: 'example-market', version: '1.2.0', installCount: 1200 },
    { pluginId: 'charts@example-market', name: 'charts', description: 'Draws charts from tables', marketplaceName: 'example-market', version: '0.4.0', installCount: 340 },
    { pluginId: 'release@example-market', name: 'release', description: 'Helps with releases', marketplaceName: 'example-market', version: '2.0.1', installCount: 88 }
  ],
  markets: [{ name: 'example-market', source: 'github', repo: 'example/market' }]
}

export function manage(argv, configDir) {
  const file = join(configDir, 'fake-plugins.json')
  const state = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : structuredClone(START)
  const save = () => writeFileSync(file, JSON.stringify(state))
  const words = argv.filter((a, n) => !a.startsWith('-') && !['-s', '--scope', '-t', '--transport', '-e'].includes(argv[n - 1]))
  const at = argv.findIndex((a) => a === '-s' || a === '--scope')
  const scope = at < 0 ? 'user' : argv[at + 1]
  if (words[0] === 'plugin') {
    if (words[1] === 'marketplace') {
      if (words[2] === 'list') console.log(JSON.stringify(state.markets))
      else if (words[2] === 'add') {
        state.markets.push({ name: words[3].split('/').pop(), source: 'github', repo: words[3] })
        save()
        console.log('Added')
      } else if (words[2] === 'remove') {
        state.markets = state.markets.filter((m) => m.name !== words[3])
        save()
      }
      return 0
    }
    if (words[1] === 'list') {
      console.log(JSON.stringify(argv.includes('--available') ? { installed: state.installed, available: state.available } : state.installed))
      return 0
    }
    const id = words[2]
    const known = state.installed.find((p) => p.id === id)
    if (words[1] === 'install') {
      const from = state.available.find((p) => p.pluginId === id)
      if (!from) {
        console.error(`Plugin "${id}" not found`)
        return 1
      }
      state.installed.push({ id, version: from.version, scope, enabled: true, displayName: from.name, summary: from.description })
    } else if (!known) {
      console.error(`Plugin "${id}" is not installed`)
      return 1
    } else if (words[1] === 'uninstall') state.installed = state.installed.filter((p) => p !== known)
    else if (words[1] === 'enable' || words[1] === 'disable') known.enabled = words[1] === 'enable'
    save()
    console.log(`${words[1]} ok`)
    return 0
  }
  // MCP servers go where the real CLI puts them.
  const target = scope === 'project' ? join(process.cwd(), '.mcp.json') : join(configDir, '..', '.claude.json')
  const json = existsSync(target) ? JSON.parse(readFileSync(target, 'utf8')) : {}
  const list = scope === 'local' ? (((json.projects ??= {})[process.cwd().replaceAll('\\', '/')] ??= {}).mcpServers ??= {}) : (json.mcpServers ??= {})
  if (words[1] === 'add') {
    const dashes = argv.indexOf('--')
    list[words[2]] = dashes < 0 ? { type: argv[argv.findIndex((a) => a === '-t' || a === '--transport') + 1] ?? 'http', url: words[3] } : { type: 'stdio', command: argv[dashes + 1], args: argv.slice(dashes + 2) }
  } else if (words[1] === 'remove') {
    if (!list[words[2]]) {
      console.error(`No MCP server named "${words[2]}"`)
      return 1
    }
    delete list[words[2]]
  }
  writeFileSync(target, JSON.stringify(json, null, 2))
  console.log('ok')
  return 0
}

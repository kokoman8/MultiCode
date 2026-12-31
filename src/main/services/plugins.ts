// Plugins, marketplaces and MCP servers, through the CLI's own commands.
import { query, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import type { Calls, MarketplaceInfo, McpConfigEntry } from '../../shared/ipc.ts'
import type { McpServerInfo, PluginInfo } from '../../shared/types.ts'
import { cleanEnv } from '../env.ts'
import { claudePath, home } from '../paths.ts'
import { run } from './run.ts'

type Raw = Record<string, any>

const claude = (args: string[], cwd?: string, timeout = 120_000) => run(claudePath, args, { env: cleanEnv(), cwd: cwd ?? home, timeout })

const tidy = (text: string): string => text.replace(/\u001b\[[0-9;]*m/g, '').trim()

export class Plugins {
  private available: { at: number; list: Promise<PluginInfo[]> } | undefined

  async list(cwd?: string): Promise<Calls['plugins.list']['out']> {
    const [installed, markets] = await Promise.all([claude(['plugin', 'list', '--json'], cwd, 60_000), claude(['plugin', 'marketplace', 'list', '--json'], cwd, 60_000)])
    let mine: Raw[] = []
    let marketplaces: MarketplaceInfo[] = []
    let error: string | undefined
    try {
      const parsed = JSON.parse(installed.out) as Raw[] | { installed: Raw[] }
      mine = Array.isArray(parsed) ? parsed : parsed.installed
      marketplaces = (JSON.parse(markets.out) as Raw[]).map((m) => ({ name: String(m['name']), source: String(m['repo'] ?? m['url'] ?? m['path'] ?? m['source'] ?? '') }))
    } catch {
      error = tidy(installed.err || markets.err) || 'The plugin list could not be read.'
    }
    if (!this.available || Date.now() - this.available.at > 10 * 60_000) this.available = { at: Date.now(), list: this.offered(cwd) }
    const offered = await this.available.list.catch(() => [])
    const byId = new Map<string, PluginInfo>(offered.map((p) => [p.id, p]))
    for (const p of mine) {
      const id = String(p['id'])
      const [name, marketplace = ''] = id.split('@')
      const known = byId.get(id)
      const entry: PluginInfo = known ? { ...known } : { id, name: String(p['displayName'] ?? name), marketplace, ...(p['summary'] ? { description: String(p['summary']) } : {}) }
      if (p['version'] && p['version'] !== 'unknown') entry.version = String(p['version'])
      if (p['category']) entry.category = String(p['category'])
      const before = byId.get(id)?.installed ?? []
      entry.installed = [...before.filter((i) => i.scope !== p['scope']), { scope: String(p['scope'] ?? 'user'), enabled: p['enabled'] !== false, ...(p['projectPath'] ? { projectPath: String(p['projectPath']) } : {}) }]
      byId.set(id, entry)
    }
    return { plugins: [...byId.values()], marketplaces, ...(error ? { error } : {}) }
  }

  private async offered(cwd?: string): Promise<PluginInfo[]> {
    const done = await claude(['plugin', 'list', '--available', '--json'], cwd, 90_000)
    const parsed = JSON.parse(done.out) as { available?: Raw[] }
    return (parsed.available ?? []).map((p) => ({
      id: String(p['pluginId']), name: String(p['name']), marketplace: String(p['marketplaceName'] ?? ''),
      ...(p['description'] ? { description: String(p['description']).slice(0, 600) } : {}),
      ...(p['version'] ? { version: String(p['version']) } : {}),
      ...(p['author'] ? { author: String(p['author']?.['name'] ?? p['author']) } : {}),
      ...(p['category'] ? { category: String(p['category']) } : {}),
      ...(typeof p['installCount'] === 'number' ? { installs: p['installCount'] } : {})
    }))
  }

  async act(input: Calls['plugins.act']['in']): Promise<{ ok: boolean; message: string }> {
    const scope = input.scope ? ['--scope', input.scope] : []
    const done = await claude(['plugin', input.action, ...(input.action === 'uninstall' ? ['--yes'] : []), ...scope, input.id], input.cwd, 300_000)
    // Older CLI versions ask nothing and do not know --yes.
    if (done.code !== 0 && /unknown option/i.test(done.err)) return this.answer(await claude(['plugin', input.action, ...scope, input.id], input.cwd, 300_000))
    return this.answer(done)
  }

  async market(input: Calls['plugins.market']['in']): Promise<{ ok: boolean; message: string }> {
    this.available = undefined
    return this.answer(await claude(['plugin', 'marketplace', input.action, input.source], undefined, 300_000))
  }

  private answer(done: { code: number; out: string; err: string }): { ok: boolean; message: string } {
    return { ok: done.code === 0, message: tidy(done.code === 0 ? done.out : done.err || done.out) || (done.code === 0 ? 'Done.' : 'It did not work, and the CLI gave no reason.') }
  }

  // ---------------------------------------------------------------- MCP servers

  /** Starts the CLI once without a message and asks for its servers. */
  async servers(cwd?: string): Promise<McpConfigEntry[]> {
    let release = (): void => {}
    const open = new Promise<void>((resolve) => (release = resolve))
    // eslint-disable-next-line require-yield
    const nothing = async function* (): AsyncGenerator<SDKUserMessage> {
      await open
    }
    const probe = query({ prompt: nothing(), options: { pathToClaudeCodeExecutable: claudePath, cwd: cwd ?? home, env: cleanEnv(), persistSession: false } })
    try {
      await probe.initializationResult()
      const until = Date.now() + 15_000
      for (;;) {
        const list = await probe.mcpServerStatus()
        if (Date.now() > until || !list.some((s) => s.status === 'pending')) return list.map(serverInfo)
        await new Promise((r) => setTimeout(r, 400))
      }
    } finally {
      release()
      probe.close()
    }
  }

  async changeServer(input: Calls['mcp.act']['in']): Promise<{ ok: boolean; message: string }> {
    if (input.action === 'remove') return this.answer(await claude(['mcp', 'remove', '--scope', input.scope, input.name], input.cwd))
    const env = Object.entries(input.env ?? {}).flatMap(([k, v]) => ['--env', `${k}=${v}`])
    if (input.url) return this.answer(await claude(['mcp', 'add', '--scope', input.scope, '--transport', input.transport ?? 'http', input.name, input.url], input.cwd))
    if (!input.command) return { ok: false, message: 'Give a web address or a command.' }
    return this.answer(await claude(['mcp', 'add', '--scope', input.scope, ...env, input.name, '--', input.command, ...(input.args ?? [])], input.cwd))
  }
}

function serverInfo(s: Awaited<ReturnType<ReturnType<typeof query>['mcpServerStatus']>>[number]): McpConfigEntry {
  const raw = s as unknown as Raw
  const config = (raw['config'] ?? {}) as Raw
  const info: McpServerInfo = {
    name: s.name, status: s.status,
    ...(s.scope ? { scope: s.scope } : {}),
    ...(s.error ? { error: s.error } : {}),
    ...(s.tools ? { tools: s.tools.map((t) => ({ name: t.name, ...(t.description ? { description: t.description.slice(0, 300) } : {}) })) } : {})
  }
  // Only the program or address: arguments and headers can hold keys.
  const command = config['url'] ? String(config['url']).split('?')[0] : config['command'] ? String(config['command']) : undefined
  return { ...info, ...(command ? { command } : {}) }
}

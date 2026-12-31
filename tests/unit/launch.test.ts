import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { addressProblem, DevServers, inUse, isLocalHost, parseLaunch, portIsFixed, withPort } from '../../src/main/services/launch.ts'
import { startable } from '../../src/main/services/programs.ts'

const project = (launch: unknown, files: Record<string, string> = {}): string => {
  const folder = mkdtempSync(join(tmpdir(), 'sb-launch-'))
  mkdirSync(join(folder, '.claude'))
  writeFileSync(join(folder, '.claude', 'launch.json'), typeof launch === 'string' ? launch : JSON.stringify(launch))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(folder, name), text)
  return folder
}
const servers = (folder: string): DevServers => new DevServers({ folder: () => folder, variables: () => ({}), changed: () => {} })
const occupy = (port = 0): Promise<{ port: number; close(): Promise<void> }> =>
  new Promise((done) => {
    const server = createServer()
    server.listen(port, '127.0.0.1', () => done({ port: (server.address() as { port: number }).port, close: () => new Promise((r) => server.close(() => r())) }))
  })
const SERVER = `require('http').createServer((q, r) => r.end('hello')).listen(process.env.PORT, () => console.log('up on ' + process.env.PORT))`

describe('launch.json', () => {
  it('reads comments and trailing commas, and leaves strings alone', () => {
    const file = parseLaunch('{ // servers\n "configurations": [ { "name": "a", "runtimeExecutable": "node", "runtimeArgs": ["--x=//no", "/*keep*/",], /* why */ "port": 4000, }, ], }')
    expect(file.error).toBeUndefined()
    expect(file.configs[0]).toMatchObject({ name: 'a', port: 4000, runtimeArgs: ['--x=//no', '/*keep*/'] })
    expect(file.autoVerify).toBe(true)
  })

  it('uses port 3000 when none is given and reports entries it cannot start', () => {
    const file = parseLaunch(JSON.stringify({ autoVerify: false, configurations: [{ name: 'web', program: 'a.js' }, { name: 'empty' }, { name: 'web', program: 'b.js' }] }))
    expect(file.configs).toHaveLength(1)
    expect(file.configs[0]!.port).toBe(3000)
    expect(file.autoVerify).toBe(false)
    expect(file.error).toContain('"empty" needs')
    expect(file.error).toContain('used twice')
  })

  it('names a wrong address and its fix', () => {
    expect(addressProblem('http://localhost:3000/app', 3000)).toContain('Use "http://localhost:3000"')
    expect(addressProblem('https://localhost:8443', 3000)).toContain('8443')
    expect(addressProblem('ftp://x', 21)).toContain('http')
    expect(addressProblem('http://me:pw@localhost:3000', 3000)).toContain('password')
    expect(addressProblem('https://staging.example.com/a?b=1', 3000)).toBeUndefined()
    expect(addressProblem('https://app.localhost:8443', 8443)).toBeUndefined()
  })

  it('knows local addresses', () => {
    expect(['localhost', 'a.b.localhost', '127.0.0.1', '[::1]'].every(isLocalHost)).toBe(true)
    expect(['example.com', 'localhost.example.com', '127.0.0.1.nip.io'].some(isLocalHost)).toBe(false)
  })

  it('carries a new port into the arguments', () => {
    expect(withPort(['dev', '--port', '3000', '-p=3000', '--host', '3000'], 3005)).toEqual(['dev', '--port', '3005', '-p=3005', '--host', '3000'])
  })

  it('knows when a package script insists on its port', () => {
    const folder = project({}, { 'package.json': JSON.stringify({ scripts: { dev: 'vite', fixed: 'next dev -p 3000' } }) })
    const config = { name: 'x', port: 3000, env: {}, args: [], runtimeExecutable: 'npm' }
    expect(portIsFixed({ ...config, runtimeArgs: ['run', 'dev'] }, folder)).toBe(false)
    expect(portIsFixed({ ...config, runtimeArgs: ['run', 'fixed'] }, folder)).toBe(true)
    expect(portIsFixed({ ...config, runtimeArgs: ['run', 'missing'] }, folder)).toBe(true)
    expect(portIsFixed({ ...config, runtimeArgs: ['run', 'fixed', '--', '--port', '3000'] }, folder)).toBe(false)
    expect(portIsFixed({ ...config, runtimeExecutable: 'node', runtimeArgs: ['x.js'] }, folder)).toBe(false)
  })
})

describe('dev servers', () => {
  it('starts, moves to a free port, answers and stops with everything it started', async () => {
    const busy = await occupy()
    const folder = project({ configurations: [{ name: 'web', program: 'server.js', port: busy.port }] }, { 'server.js': SERVER })
    const all = servers(folder)
    const started = await all.start('s', 'web')
    expect(started.moved).toBe(true)
    expect(started.port).toBeGreaterThan(busy.port)
    expect(await (await fetch(started.url)).text()).toBe('hello')
    expect(all.list('s').servers[0]).toMatchObject({ status: 'running', port: started.port })
    expect(all.logs('s', 'web')).toContain(`up on ${started.port}`)
    expect((await all.start('s', 'web')).already).toBe(true)
    await all.stop('s', 'web')
    expect(await inUse(started.port)).toBe(false)
    expect(all.list('s').servers[0]!.status).toBe('stopped')
    await busy.close()
  })

  it('refuses to move a server that needs its port', async () => {
    const busy = await occupy()
    const all = servers(project({ configurations: [{ name: 'api', program: 'server.js', port: busy.port, autoPort: false }] }, { 'server.js': SERVER }))
    await expect(all.start('s', 'api')).rejects.toThrow(/exactly this port/)
    await busy.close()
  })

  it('shows the output of a server that fails', async () => {
    const all = servers(project({ configurations: [{ name: 'bad', program: 'bad.js', port: 45_678 }] }, { 'bad.js': "console.error('no config'); process.exit(3)" }))
    await expect(all.start('s', 'bad')).rejects.toThrow(/code 3[\s\S]*no config/)
    expect(all.list('s').servers[0]!.status).toBe('failed')
  })

  it('runs npm scripts without a shell string', async () => {
    const { file, args } = startable('npm', ['run', 'dev'], '.')
    expect(file).toMatch(/node\.exe$/i)
    expect(args[0]).toMatch(/npm-cli\.js$/)
    expect(args.slice(1)).toEqual(['run', 'dev'])
    expect(() => startable('surely-not-installed', [], '.')).toThrow(/not found/)
  })

  it('switches auto-verify without touching comments', async () => {
    const folder = project('{\n  // mine\n  "configurations": []\n}')
    const all = servers(folder)
    await all.setAutoVerify('s', false)
    expect(all.list('s').autoVerify).toBe(false)
    await all.setAutoVerify('s', true)
    expect(all.list('s').autoVerify).toBe(true)
    expect((await import('node:fs')).readFileSync(join(folder, '.claude', 'launch.json'), 'utf8')).toContain('// mine')
  })
})

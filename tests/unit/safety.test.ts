// What may never be opened, changed, passed on or allowed for good.
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { claude, data, dir, git, json, project, read, write } from './place.ts'
import { cleanEnv, isProtected } from '../../src/main/env.ts'
import { Environments } from '../../src/main/services/environments.ts'
import { Files, inside, isSecret, matchScore } from '../../src/main/services/files.ts'
import { MediaStore } from '../../src/main/services/media.ts'
import { isDelicate, siteOf, Sites } from '../../src/main/services/sites.ts'

const opened: string[] = []
vi.mock('electron', () => ({
  shell: { showItemInFolder: (path: string) => opened.push(`shown ${path}`), openPath: async (path: string) => (opened.push(`opened ${path}`), '') },
  // Stands in for the encryption of Windows: good enough to see whether it was used.
  safeStorage: { encryptString: (text: string) => Buffer.from([...text].reverse().join('')), decryptString: (bytes: Buffer) => [...bytes.toString()].reverse().join('') }
}))

describe('files with logins', () => {
  it.each([
    'C:\\Users\\me\\.claude\\.credentials.json', 'C:/Users/me/.claude/.credentials.2.json', 'credentials.json', 'D:\\work\\Credentials.JSON', 'C:\\Users\\me\\.codex\\auth.json',
    'profile\\Network\\Cookies', 'profile\\Login Data', 'profile\\Local State', 'certs\\server.key'
  ])('never opens %s', (path) => expect(isSecret(path)).toBe(true))

  it.each(['x\\Cookies-journal', 'x\\Login Data For Account'])('never opens %s', (path) => expect(isSecret(path)).toBe(true))
  it.each(['src\\credentials.ts', 'docs\\auth.json.md', 'cookies.ts', 'monkey.txt', 'keyboard.json', 'src\\Local State.tsx', 'package.json'])('opens %s', (path) => expect(isSecret(path)).toBe(false))
})

describe('folders of a chat', () => {
  it.each([
    ['C:\\a\\b\\c.txt', 'C:\\a\\b', true], ['C:\\a\\b', 'C:\\a\\b', true], ['c:\\A\\B\\c.txt', 'C:\\a\\b\\', true], ['C:\\a\\b\\x\\..\\c.txt', 'C:\\a\\b', true],
    ['C:\\a\\bc\\d.txt', 'C:\\a\\b', false], ['C:\\a\\b\\..\\c.txt', 'C:\\a\\b', false], ['D:\\a\\b\\c.txt', 'C:\\a\\b', false], ['C:\\', 'C:\\a', false]
  ])('%s in %s: %s', (path, folder, is) => expect(inside(path, folder)).toBe(is))

  const garden = project('garden-planner', {
    'README.md': '# Garden\n', 'src/beds.ts': 'export const depth = 30\n', 'windows.txt': 'one\r\ntwo\r\n', 'bom.txt': '\uFEFFone\n', '.env.local': 'SECRET=1\n', 'build/out.txt': 'x', '.gitignore': 'build/\n',
    '.claude/settings.json': '{}\n', '.mcp.json': '{}\n', 'certs/server.key': 'invented', 'credentials.json': '{"invented":true}'
  }, true)
  const files = new Files(() => [garden], new MediaStore(data, async () => undefined))
  beforeAll(() => {
    write(join(dir, 'projects', 'other', 'private.txt'), 'not part of this chat')
    write(join(claude, 'settings.json'), '{}')
    write(join(claude, 'plans', 'plan.md'), '# Plan')
    write(join(claude, '.credentials.json'), '{"invented":true}')
  })

  it('lists folders first and leaves out .git and logins', async () => {
    const names = (await files.list('one')).map((f) => f.name)
    expect(names).toEqual(['.claude', 'build', 'certs', 'src', '.env.local', '.gitignore', '.mcp.json', 'bom.txt', 'README.md', 'windows.txt'])
    expect(await files.list('one', 'certs')).toEqual([])
  })

  it.each(['../other/private.txt', 'src/../../other/private.txt', 'credentials.json', 'certs/server.key', '.git/config/../../credentials.json'])('does not read %s', (path) => expect(files.read('one', path)).rejects.toThrow('outside the folders'))

  it('reads notes and plans of Claude, but not its settings or login', async () => {
    expect((await files.read('one', join(claude, 'plans', 'plan.md'))).text).toBe('# Plan')
    await expect(files.read('one', join(claude, 'settings.json'))).rejects.toThrow('outside the folders')
    await expect(files.read('one', join(claude, '.credentials.json'))).rejects.toThrow('outside the folders')
    await expect(files.list('one', claude)).rejects.toThrow('not part of the chat')
  })

  it('does not save over a change it has not seen', async () => {
    const { mtime } = await files.read('one', 'README.md')
    write(join(garden, 'README.md'), '# Changed by Claude\n')
    const future = mtime - 5000
    expect(await files.write('one', 'README.md', '# Mine\n', future)).toEqual({ conflict: true })
    expect(read(join(garden, 'README.md'))).toBe('# Changed by Claude\n')
    expect((await files.write('one', 'README.md', '# Mine\n', future, true)).mtime).toBeGreaterThan(0)
    expect(read(join(garden, 'README.md'))).toBe('# Mine\n')
  })

  it('keeps line endings and the mark at the start of a file', async () => {
    for (const [name, text, expected] of [['windows.txt', 'one\nthree\n', 'one\r\nthree\r\n'], ['bom.txt', 'two\n', '\uFEFFtwo\n']] as const) {
      const { mtime } = await files.read('one', name)
      await files.write('one', name, text, mtime)
      expect(read(join(garden, name))).toBe(expected)
    }
  })

  it.each(['.claude/settings.json', '.mcp.json', '.git/config'])('shows %s but does not change it', async (path) => {
    const { readOnly, mtime } = await files.read('one', path)
    expect(readOnly).toContain('view-only')
    await expect(files.write('one', path, 'x', mtime, true)).rejects.toThrow('view-only')
  })

  it.each(['..\\other\\new.txt', join(claude, 'settings.json')])('does not write %s', async (path) => {
    await expect(files.write('one', path, 'x', 0, true)).rejects.toThrow('outside the folders')
    expect(existsSync(join(dir, 'projects', 'other', 'new.txt'))).toBe(false)
  })

  it('shows a program in Explorer instead of starting it', async () => {
    write(join(garden, 'setup.exe'), 'invented')
    write(join(garden, 'notes.txt'), 'invented')
    expect((await files.open(join(garden, 'setup.exe'), 'default')).ok).toBe(true)
    expect((await files.open(join(garden, 'notes.txt'), 'default')).ok).toBe(true)
    expect((await files.open(join(garden, 'gone.txt'), 'default')).ok).toBe(false)
    expect(opened).toEqual([`shown ${join(garden, 'setup.exe')}`, `opened ${join(garden, 'notes.txt')}`])
  })

  it('finds files by name without the ones Git ignores', async () => {
    git(garden, 'status')
    expect((await files.search(garden, 'beds')).map((f) => f.path)).toEqual(['src/beds.ts'])
    expect((await files.search(garden, 'out.txt')).map((f) => f.path)).toEqual([])
    expect((await files.search(garden, 'src'))[0]).toEqual({ path: 'src', dir: true })
  })

  it('puts the best match first', () => {
    const order = ['src/panes/Area.tsx', 'area.tsx', 'docs/area.tsx.md', 'src/a/r/e/a.ts', 'readme.md']
    const scores = order.map((path) => matchScore(path, 'area.tsx'))
    expect(scores.slice(0, 2)).toEqual([100, 100])
    expect(scores[2]).toBe(80)
    expect(scores[4]).toBe(0)
    expect(matchScore('src/panes/Area.tsx', 'panes\\Area')).toBeGreaterThan(0)
    expect(matchScore('anything', '')).toBe(1)
  })
})

describe('approved sites', () => {
  const DAY = 86_400_000
  let now = Date.parse('2026-08-14T12:00:00Z')
  const sites = new Sites(join(data, 'sites'), () => now)
  const page = 'https://www.example.com/a?b=1'

  it('needs no approval for this PC and project files', () => {
    for (const url of ['', 'about:blank', 'http://localhost:3000', 'http://127.0.0.1:8080/x', 'http://[::1]:5173/', 'http://shop.localhost:3000/', 'file:///D:/projects/index.html']) expect(Sites.free(url), url).toBe(true)
    for (const url of ['https://example.com', 'http://localhost.example.com', 'http://127.0.0.1.example.com', 'http://192.168.1.5', 'javascript:alert(1)', 'nonsense']) expect(Sites.free(url), url).toBe(false)
  })

  it('names a site without www and with its port', () => {
    expect(siteOf(page)).toBe('example.com')
    expect(siteOf('https://app.example.com:8443/')).toBe('app.example.com:8443')
  })

  it('once is for this page only', () => {
    expect(sites.allowed('one', page, 'tab1:1')).toBe(false)
    sites.allow('once', 'one', page, 'tab1:1')
    expect(sites.allowed('one', 'https://example.com/other', 'tab1:1')).toBe(true)
    expect(sites.allowed('one', page, 'tab1:2')).toBe(false)
    expect(sites.allowed('one', 'https://other.example.com/', 'tab1:1')).toBe(false)
  })

  it('a session keeps it for a day, and only for itself', () => {
    sites.allow('session', 'one', page, 'tab1:3')
    expect(sites.allowed('one', page, 'tab2:1')).toBe(true)
    expect(sites.allowed('two', page, 'tab2:1')).toBe(false)
    now += DAY - 1000
    expect(sites.allowed('one', page, 'tab2:1')).toBe(true)
    now += 2000
    expect(sites.allowed('one', page, 'tab2:1')).toBe(false)
    sites.allow('session', 'one', page, 'tab1:4')
    sites.endSession('one')
    expect(sites.allowed('one', page, 'tab2:1')).toBe(false)
  })

  it('always is kept on disk and can be taken back', () => {
    sites.allow('always', 'one', page, 'tab1:5')
    expect(sites.list().map((s) => s.site)).toEqual(['example.com'])
    sites.close()
    expect(json(join(data, 'sites', 'sites.json')).list[0].site).toBe('example.com')
    expect(new Sites(join(data, 'sites')).allowed('new chat', page, 'x')).toBe(true)
    expect(sites.revoke('example.com')).toEqual([])
    expect(sites.allowed('one', page, 'tab1:5')).toBe(false)
  })

  it.each(['https://www.paypal.com/', 'https://internet-banking.example.com/', 'https://moje.bank.example/', 'https://www.csob.cz/', 'https://app.revolut.com/', 'https://www.binance.com/'])('asks every time on %s', (url) => {
    expect(isDelicate(siteOf(url))).toBe(true)
    sites.allow('always', 'one', url, 'tab1:6')
    expect(sites.list()).toEqual([])
    expect(sites.allowed('one', url, 'tab1:6')).toBe(true)
    expect(sites.allowed('one', url, 'tab1:7')).toBe(false)
    sites.allow('session', 'one', url, 'tab1:8')
    expect(sites.allowed('one', url, 'tab1:9')).toBe(false)
  })

  it.each(['github.com', 'riverbank.example.com', 'fiona.example', 'sparkasse-info.example', 'wisedocs.example'])('treats %s as a normal site', (site) => expect(isDelicate(site)).toBe(false))
})

describe('variables', () => {
  it('does not pass on what would move the CLI to another login, server or session', () => {
    const env = cleanEnv({ EXTRA: '1' }, {
      Path: 'C:\\Windows', HTTPS_PROXY: 'http://proxy:1', ANTHROPIC_API_KEY: 'invented', Anthropic_Base_Url: 'http://elsewhere', CLAUDECODE: '1', CLAUDE_CODE_SESSION_ID: 'x', CLAUDE_CODE_OAUTH_TOKEN: 'invented',
      CLAUDE_AGENT_SDK_VERSION: '1', ELECTRON_RUN_AS_NODE: '1', SWITCHBOARD_HOME: 'x', EMPTY: undefined
    })
    expect(env).toEqual({ Path: 'C:\\Windows', HTTPS_PROXY: 'http://proxy:1', EXTRA: '1' })
  })

  it.each(['ANTHROPIC_API_KEY', 'anthropic_auth_token', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CONFIG_DIR'])('a saved environment cannot set %s', (name) => {
    expect(isProtected(name)).toBe(true)
    expect(() => new Environments(join(data, 'refused')).save({ id: '', name: 'Bad' } as never, { [name]: 'x' })).toThrow('cswap')
  })

  it('writes values only encrypted, and shows only their names', () => {
    const folder = join(data, 'environments')
    const environments = new Environments(folder)
    const [saved] = environments.save({ id: '', name: 'Work' } as never, { API_URL: 'https://api.example.com', MY_TOKEN: 'invented-secret' })
    environments.close()
    expect(saved!.variables).toEqual(['API_URL', 'MY_TOKEN'])
    expect(JSON.stringify(environments.list())).not.toContain('invented-secret')
    const text = read(join(folder, 'environments.json'))
    expect(text).not.toContain('invented-secret')
    expect(text).not.toContain('api.example.com')
    expect(new Environments(folder).values(saved!.id)).toEqual({ API_URL: 'https://api.example.com', MY_TOKEN: 'invented-secret' })
    expect(environments.values(undefined)).toEqual({})
    expect(() => environments.save({ id: '', name: 'Bad' } as never, { 'A B': 'x' })).toThrow('cannot be the name')
  })
})

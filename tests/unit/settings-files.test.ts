// The CLI's own settings files: rules, hooks and what stands at the top of a
// markdown file. Everything I did not touch has to stay as it was.
import { existsSync } from 'node:fs'
import { join, sep } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { claude, json, project, read, write } from './place.ts'
import { changeSettings, editRule, frontmatter, listHooks, listRules, listSkills, readSettings, settingsFile } from '../../src/main/services/claude-files.ts'

const garden = project('garden-planner', { 'README.md': '# Garden\n' })
const user = join(claude, 'settings.json')
const shared = join(garden, '.claude', 'settings.json')
const mine = join(garden, '.claude', 'settings.local.json')

beforeEach(() => {
  write(user, JSON.stringify({ model: 'opus', permissions: { allow: ['Read', 'Bash(git status:*)'], defaultMode: 'default' }, hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo done' }] }] }, env: { A: '1' } }, null, 2))
  write(shared, JSON.stringify({ permissions: { deny: ['Read(./secrets/**)'], ask: ['Bash(git push:*)'] } }))
  write(mine, JSON.stringify({ permissions: { allow: ['Bash(npm test:*)'] } }))
})

describe('permission rules', () => {
  it('lists the rules of every file, with the file each one is in', async () => {
    const rules = await listRules(garden)
    expect(rules.map((r) => [r.scope, r.behavior, r.rule])).toEqual([
      ['user', 'allow', 'Read'], ['user', 'allow', 'Bash(git status:*)'], ['project', 'deny', 'Read(./secrets/**)'], ['project', 'ask', 'Bash(git push:*)'], ['local', 'allow', 'Bash(npm test:*)']
    ])
    expect(rules.map((r) => r.file)).toEqual([user, user, shared, shared, mine])
    expect((await listRules()).every((r) => r.scope === 'user')).toBe(true)
  })

  it('adds a rule once and leaves everything else in the file alone', async () => {
    const before = json(user)
    await editRule({ action: 'add', scope: 'user', behavior: 'allow', rule: ' WebFetch(domain:example.com) ' })
    await editRule({ action: 'add', scope: 'user', behavior: 'allow', rule: 'WebFetch(domain:example.com)' })
    expect(json(user)).toEqual({ ...before, permissions: { ...before.permissions, allow: [...before.permissions.allow, 'WebFetch(domain:example.com)'] } })
    expect(json(`${user}.switchboard-backup`).model).toBe('opus')
  })

  it('removes a rule only where it was removed', async () => {
    await editRule({ action: 'add', scope: 'local', behavior: 'allow', rule: 'Read', cwd: garden })
    await editRule({ action: 'remove', scope: 'local', behavior: 'allow', rule: 'Read', cwd: garden })
    expect(json(mine).permissions.allow).toEqual(['Bash(npm test:*)'])
    expect(json(user).permissions.allow).toContain('Read')
  })

  it('makes the file when there is none, and writes to the main checkout from a worktree', async () => {
    const other = project('weather-station')
    await editRule({ action: 'add', scope: 'project', behavior: 'deny', rule: 'Edit(/.env)', cwd: join(other, '.claude', 'worktrees', 'one') })
    expect(json(join(other, '.claude', 'settings.json'))).toEqual({ permissions: { deny: ['Edit(/.env)'] } })
    expect(existsSync(join(other, '.claude', 'worktrees'))).toBe(false)
  })

  it.each(['Read', 'Bash(npm run test:*)', 'mcp__docs__search', 'mcp__docs__*', 'mcp__docs', 'WebFetch(domain:example.com)', 'Edit(/src/**)', 'Agent(reviewer)', 'Bash(echo "a (b) c")'])('accepts %s', (rule) => expect(editRule({ action: 'add', scope: 'user', behavior: 'ask', rule })).resolves.toBeTruthy())

  it.each(['', '   ', 'npm test', 'Bash(npm test', '(x)', 'Read, Edit', '{"a":1}'])('refuses "%s"', async (rule) => {
    const before = read(user)
    await expect(editRule({ action: 'add', scope: 'user', behavior: 'allow', rule })).rejects.toThrow('A rule is a tool name')
    expect(read(user)).toBe(before)
  })

  it('removes a rule I wrote by hand in another form', async () => {
    write(user, JSON.stringify({ permissions: { allow: ['something odd', 'Read'] } }))
    await editRule({ action: 'remove', scope: 'user', behavior: 'allow', rule: 'something odd' })
    expect(json(user).permissions.allow).toEqual(['Read'])
  })

  it('does not write to a file it cannot read, and still lists the others', async () => {
    const broken = '{ "permissions": { "allow": ["Read"], }  // mine\n'
    write(user, broken)
    await expect(editRule({ action: 'add', scope: 'user', behavior: 'allow', rule: 'Edit' })).rejects.toThrow('cannot be read')
    expect(read(user)).toBe(broken)
    expect((await listRules(garden)).map((r) => r.scope)).toEqual(['project', 'project', 'local'])
  })

  it('needs a project for project rules', async () => {
    expect(() => settingsFile('project')).toThrow('Choose a project first')
    await expect(editRule({ action: 'add', scope: 'local', behavior: 'allow', rule: 'Read' })).rejects.toThrow('Choose a project first')
  })
})

describe('settings files', () => {
  it('reads an empty, missing and marked file', async () => {
    expect(await readSettings(join(claude, 'nowhere.json'))).toEqual({})
    expect(await readSettings(write(join(claude, 'empty.json'), ' \n'))).toEqual({})
    expect(await readSettings(write(join(claude, 'marked.json'), '\uFEFF{"a":1}'))).toEqual({ a: 1 })
  })

  it('leaves no half-written file behind', async () => {
    await changeSettings(user, (s) => (s['a'] = 1))
    const { readdirSync } = await import('node:fs')
    expect(readdirSync(claude).filter((n) => n.endsWith('.tmp'))).toEqual([])
    expect(read(user).endsWith('}\n')).toBe(true)
  })
})

describe('hooks', () => {
  it('lists commands, addresses and prompts with their file', async () => {
    write(shared, JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'node', args: ['check.js', '--fast'] }, { type: 'http', url: 'http://localhost:9000/hook' }] }], Odd: 'text', Empty: [{ hooks: null }] } }))
    expect(await listHooks(garden)).toEqual([
      { scope: 'user', file: user, event: 'Stop', command: 'echo done' },
      { scope: 'project', file: shared, event: 'PreToolUse', matcher: 'Bash', command: 'node check.js --fast' },
      { scope: 'project', file: shared, event: 'PreToolUse', matcher: 'Bash', command: 'http://localhost:9000/hook' }
    ])
  })
})

describe('skills and commands', () => {
  it('reads names and descriptions', async () => {
    write(join(claude, 'skills', 'release-notes', 'SKILL.md'), '---\nname: release-notes\ndescription: "Writes the notes"\n---\nText')
    write(join(claude, 'skills', 'release-notes', 'reference.md'), 'Not a skill')
    write(join(garden, '.claude', 'commands', 'plants', 'water.md'), 'Water the plants')
    expect((await listSkills(garden)).map(({ path: _, ...s }) => s)).toEqual([
      { name: 'plants:water', description: '', source: 'project' },
      { name: 'release-notes', description: 'Writes the notes', source: 'user' }
    ])
  })

  it.each<[string, Record<string, string>]>([
    ['---\nname: a\ndescription: b: c\n---\n', { name: 'a', description: 'b: c' }],
    ['---\r\nname: "a"\r\n---\r\n', { name: 'a' }],
    ['\uFEFF---\nname: \'a\'\n---', { name: 'a' }],
    ['---\nmetadata:\n  type: feedback\n---\n', { type: 'feedback' }],
    ['# No values\nname: a\n---\n', {}],
    ['', {}]
  ])('finds the values in %j', (text, values) => expect(frontmatter(text)).toEqual(values))

  it('joins a description over several lines', () => {
    expect(frontmatter('---\nname: a\ndescription: >\n  First part\n  second part\n---\n')['description']).toBe('First part second part')
    expect(frontmatter('---\nname: a\ndescription: |-\n  First part\n---\n')['description']).toBe('First part')
  })
})

it('uses the folder separator of this PC', () => expect(sep).toBe('\\'))

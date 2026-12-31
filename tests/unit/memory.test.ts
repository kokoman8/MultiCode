// The Memory screen: which files count, what may be changed, and the index.
import { join } from 'node:path'
import { rmSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { claude, dir, git, home, json, project, read, write } from './place.ts'
import { slugOf } from '../../src/main/paths.ts'
import { Memory } from '../../src/main/services/memory.ts'

vi.mock('electron', () => ({ shell: {} }))
vi.mock('node:fs/promises', async (original) => (await import('./place.ts')).fenced(await original<typeof import('node:fs/promises')>()))

const garden = project('garden-planner', {
  'CLAUDE.md': '# Garden\nSee @docs/style.md and @AGENTS.md. Not `@docs/code.md` and not me@example.com.\n```\n@docs/block.md\n```\n', 'CLAUDE.local.md': 'Mine', 'AGENTS.md': 'For all agents',
  'docs/style.md': 'Style', 'docs/code.md': 'x', 'docs/block.md': 'x', '.claude/rules/tests.md': '---\ndescription: How to test\n---\n# Tests\n'
}, true)
const notes = join(claude, 'projects', slugOf(garden), 'memory')
const trashed: string[] = []
const memory = new Memory(async (path) => {
  trashed.push(path)
  rmSync(path)
}, () => [garden])

beforeEach(() => {
  trashed.length = 0
  write(join(claude, 'settings.json'), JSON.stringify({ model: 'opus' }))
  write(join(claude, 'CLAUDE.md'), 'Be brief')
  write(join(notes, 'MEMORY.md'), '- [Watering](watering.md) — every second day\n- [Tools](tools.md) — in the shed\n')
  write(join(notes, 'watering.md'), '---\nname: watering-rhythm\ndescription: "Every second day"\nmetadata:\n  type: feedback\n---\nText')
  write(join(notes, 'tools.md'), '# Garden tools\nText')
})

describe('what a chat knows', () => {
  it('lists every file with its kind, and the index first among the notes', async () => {
    const { files, autoFolder, autoEnabled } = await memory.overview(garden)
    expect(autoFolder).toBe(notes)
    expect(autoEnabled).toBe(true)
    expect(files.map((f) => [f.scope, f.title]).slice(0, 5)).toEqual([['user', 'My instructions'], ['project', 'Project instructions'], ['local', 'Only for me'], ['agents', 'AGENTS.md'], ['rules', 'Tests']])
    expect(files.find((f) => f.scope === 'rules')!.description).toBe('How to test')
    expect(files.filter((f) => f.scope === 'import').map((f) => f.path)).toEqual([join(garden, 'docs', 'style.md')])
    const auto = files.filter((f) => f.scope === 'auto')
    expect(auto[0]).toMatchObject({ index: true })
    expect(auto.slice(1).map((f) => [f.title, f.description, f.kind]).sort()).toEqual([['Garden tools', undefined, undefined], ['watering-rhythm', 'Every second day', 'feedback']])
  })

  it('offers a CLAUDE.md that does not exist yet', async () => {
    const empty = project('weather-station')
    const file = (await memory.overview(empty)).files.find((f) => f.scope === 'project')
    expect(file).toMatchObject({ exists: false, path: join(empty, 'CLAUDE.md') })
  })

  it('finds instructions in the folders above', async () => {
    write(join(dir, 'projects', 'CLAUDE.md'), 'For all projects')
    const { files } = await memory.overview(garden)
    expect(files.filter((f) => f.scope === 'project').map((f) => f.path)).toEqual([join(dir, 'projects', 'CLAUDE.md'), join(garden, 'CLAUDE.md')])
  })

  it('does not list my own instructions a second time for a project in my home folder', async () => {
    const inHome = join(home, 'code', 'app')
    write(join(inHome, 'CLAUDE.md'), 'App')
    write(join(claude, 'rules', 'style.md'), 'Short names')
    const paths = (await memory.overview(inHome)).files.map((f) => f.path)
    expect(new Set(paths).size).toBe(paths.length)
    expect(paths.filter((p) => p === join(claude, 'CLAUDE.md'))).toHaveLength(1)
    expect(paths.filter((p) => p === join(claude, 'rules', 'style.md'))).toHaveLength(1)
    rmSync(join(claude, 'rules'), { recursive: true })
  })

  it('uses the notes of the main checkout in a worktree', async () => {
    const tree = join(garden, '.claude', 'worktrees', 'one')
    git(garden, 'worktree', 'add', '-q', '-b', 'one', tree)
    expect(await memory.autoFolder(tree)).toBe(notes)
    expect(await memory.autoFolder(join(garden, 'docs'))).toBe(notes)
    git(garden, 'worktree', 'remove', '--force', tree)
  })

  it('follows the folder set for notes', async () => {
    write(join(claude, 'settings.json'), JSON.stringify({ autoMemoryDirectory: '~/notes' }))
    expect(await memory.autoFolder(garden)).toBe(join(home, 'notes'))
  })

  it('names the projects that have notes', async () => {
    write(join(claude, 'projects', 'D--gone-project', 'memory', 'a.md'), 'x')
    write(join(claude, 'projects', 'D--empty', 'memory', 'MEMORY.md'), '')
    expect(await memory.projects()).toEqual([
      { slug: 'D--gone-project', folder: '', name: 'D--gone-project', count: 1 },
      { slug: slugOf(garden), folder: garden, name: 'garden-planner', count: 2 }
    ])
  })
})

describe('changes', () => {
  it('saves, but not over a change it has not seen', async () => {
    const path = join(notes, 'tools.md')
    const { text, mtime } = await memory.read(path)
    expect(text).toContain('Garden tools')
    const saved = await memory.write(path, 'New', mtime)
    expect(read(path)).toBe('New')
    await expect(memory.write(path, 'Late', saved.mtime - 9000)).rejects.toThrow('changed while you were editing')
    expect(read(path)).toBe('New')
  })

  it('makes a new CLAUDE.md with its folder', async () => {
    const path = join(project('new-one'), 'CLAUDE.md')
    expect(await memory.read(path)).toEqual({ text: '', mtime: 0 })
    await memory.write(path, 'Hello')
    expect(read(path)).toBe('Hello')
  })

  it('puts a note into the Recycle Bin and takes only its line out of the index', async () => {
    await memory.remove(join(notes, 'tools.md'))
    expect(trashed).toEqual([join(notes, 'tools.md')])
    expect(read(join(notes, 'MEMORY.md'))).toBe('- [Watering](watering.md) — every second day\n')
  })

  it('does not touch an index next to files that are no notes', async () => {
    write(join(garden, 'MEMORY.md'), '- [Project](CLAUDE.md)\n')
    await memory.remove(join(garden, 'CLAUDE.md'))
    expect(read(join(garden, 'MEMORY.md'))).toBe('- [Project](CLAUDE.md)\n')
    git(garden, 'checkout', '--', 'CLAUDE.md')
  })

  it.each([() => join(claude, 'settings.json'), () => join(claude, '.credentials.json'), () => join(garden, 'README.md'), () => join(notes, '..', 'chat.jsonl'), () => join(notes, 'tools.md', '..', '..', '..', 'x.md'), () => join(dir, 'memory', 'x.md')])('leaves other files alone (%#)', async (path) => {
    await expect(memory.read(path())).rejects.toThrow('not one of the memory files')
    await expect(memory.write(path(), 'x')).rejects.toThrow('not one of the memory files')
    await expect(memory.remove(path())).rejects.toThrow('not one of the memory files')
    expect(trashed).toEqual([])
  })

  it('switches auto memory off and on with the key of the CLI', async () => {
    const file = join(claude, 'settings.json')
    await memory.setAuto(false)
    expect(json(file)).toEqual({ model: 'opus', autoMemoryEnabled: false })
    expect(await memory.overview()).toMatchObject({ autoEnabled: false, autoSource: 'settings.json' })
    await memory.setAuto(true)
    expect(json(file)).toEqual({ model: 'opus' })
    expect((await memory.overview()).autoEnabled).toBe(true)
  })

  it('says when a variable switches it off', async () => {
    write(join(claude, 'settings.json'), JSON.stringify({ env: { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' } }))
    expect(await memory.overview()).toMatchObject({ autoEnabled: false, autoSource: 'CLAUDE_CODE_DISABLE_AUTO_MEMORY in settings.json' })
  })
})

// "Import from Claude" with an invented copy of the Claude app's folders.
import { existsSync, readdirSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it } from 'vitest'
import { fingerprint, levelDbLog } from './original.ts'
import { claude, data, dir, home, local, project, read, write } from './place.ts'
import { Importer } from '../../src/main/importer/importer.ts'
import { decodeChromiumString, readLocalStorage, snappyDecompress } from '../../src/main/importer/leveldb.ts'
import { OriginalIndex } from '../../src/main/importer/originals.ts'
import { slugOf } from '../../src/main/paths.ts'
import { Catalog } from '../../src/main/sessions/catalog.ts'
import { Locks } from '../../src/main/sessions/locks.ts'

describe('the read-only LevelDB reader', () => {
  const folder = join(dir, 'leveldb')
  const all = (name = /./): Record<string, string> => Object.fromEntries(readLocalStorage(folder, 'https://claude.ai', (n) => name.test(n)))

  it('takes the newest value of a key and leaves out deleted ones', () => {
    write(join(folder, '000003.log'), levelDbLog([['a', 'old'], ['b', 'gone'], ['a', 'new'], ['b', undefined], ['c', 'žluťoučký kůň']]))
    expect(all()).toEqual({ a: 'new', c: 'žluťoučký kůň' })
  })

  it('joins a value that is longer than a block', () => {
    const long = JSON.stringify({ value: 'x'.repeat(100_000) })
    write(join(folder, '000003.log'), levelDbLog([['short', '1'], ['long', long], ['after', '2']]))
    expect(all()).toEqual({ short: '1', long, after: '2' })
  })

  it('reads only the names asked for, and only of the one site', () => {
    write(join(folder, '000003.log'), Buffer.concat([levelDbLog([['wanted', '1'], ['session-token', 'invented']])]))
    write(join(folder, '000004.log'), levelDbLog([['wanted', 'other site']], 'https://example.com'))
    const asked: string[] = []
    const found = readLocalStorage(folder, 'https://claude.ai', (name) => (asked.push(name), name === 'wanted'))
    expect([...found]).toEqual([['wanted', '1']])
    rmSync(join(folder, '000004.log'))
  })

  it('reads what is whole when the end is missing or damaged', () => {
    const log = levelDbLog([['a', '1'], ['b', '2'], ['c', 'x'.repeat(500)]])
    write(join(folder, '000003.log'), log.subarray(0, log.length - 200))
    expect(all()).toEqual({ a: '1', b: '2' })
    write(join(folder, '000005.ldb'), Buffer.from('not a table'))
    write(join(folder, 'LOCK'), '')
    expect(all()).toEqual({ a: '1', b: '2' })
    rmSync(join(folder, '000005.ldb'))
  })

  it('unpacks Snappy, also copies that overlap themselves', () => {
    // Length 11, the literal "ab", then a copy of 9 bytes from 2 bytes back.
    expect(snappyDecompress(Buffer.from([11, 0b00000100, 97, 98, ((9 - 4) << 2) | 1, 2])).toString()).toBe('abababababa')
    expect(() => snappyDecompress(Buffer.from([4, 1, 9]))).toThrow('back reference')
    expect(decodeChromiumString(Buffer.alloc(0))).toBe('')
  })
})

// ---------------------------------------------------------------- the import itself

const original = join(local, 'Claude-Data', 'claude_one')
const records = join(original, 'claude-code-sessions', 'account', 'org')
const garden = project('garden-planner', { 'README.md': '# Garden\n' })
const loose = join(original, 'scratch-workspaces', 'chat-1')
const id = (n: number): string => `0000000${n}-1111-4222-8333-444444444444`
const START = Date.parse('2026-08-01T10:00:00Z')

const record = (n: number, more: Record<string, unknown> = {}, folder = records): void =>
  void write(join(folder, `local_${n}.json`), JSON.stringify({ sessionId: `local_${n}`, cliSessionId: id(n), title: `Chat ${n}`, cwd: garden, createdAt: START + n, lastActivityAt: START + n * 1000, isArchived: false, ...more }))
const transcript = (n: number, cwd = garden): void => {
  const base = { sessionId: id(n), cwd, timestamp: new Date(START + n).toISOString(), version: '2.1.0', entrypoint: 'cli', userType: 'external', isSidechain: false }
  write(join(claude, 'projects', slugOf(cwd), `${id(n)}.jsonl`), [
    { ...base, type: 'user', uuid: `u${n}`, parentUuid: null, message: { role: 'user', content: `Question ${n}` } },
    { ...base, type: 'assistant', uuid: `a${n}`, parentUuid: `u${n}`, message: { role: 'assistant', model: 'claude-opus-4-8', content: [{ type: 'text', text: `Answer ${n}` }] } }
  ].map((l) => JSON.stringify(l)).join('\n') + '\n')
}
const arrange = (groups: { id: string; name: string; mode?: string }[], assignments: Record<string, string>, pinned: string[] = []): void =>
  void write(join(original, 'Local Storage', 'leveldb', '000003.log'), levelDbLog([
    ['LSS-dframe-group-scopes', JSON.stringify({ value: { mine: { groups, assignments } } })], ['LSS-starred-local-code-sessions', JSON.stringify({ value: pinned })], ['oauth-token', 'invented-token']
  ]))

let catalog: Catalog
let importer: Importer
let count = 0
beforeEach(() => {
  for (const folder of [join(local, 'Claude-Data'), join(claude, 'projects'), join(claude, 'sessions'), join(home, '.claude-desktop-two')]) rmSync(folder, { recursive: true, force: true })
  record(1, { model: 'opus', effort: 'high', permissionMode: 'acceptEdits', isStarred: true })
  record(2, { isArchived: true, title: 'Žlutý kůň' })
  record(3)
  for (const n of [1, 2, 3]) transcript(n)
  arrange([{ id: 'g1', name: 'Zahrada – květen' }, { id: 'g2', name: 'Empty' }, { id: 'g3', name: 'Not code', mode: 'chat' }], { 'code:local_1': 'g1', 'code:local_3': 'g1' }, ['code:local_3'])
  catalog = new Catalog(join(data, `import-${++count}`))
  importer = new Importer(catalog, new Locks(), () => false)
})
const run = (ids = [1, 2, 3], more: { groups?: boolean; scratchTo?: string } = {}) => importer.run({ ids: ids.map(id), groups: true, ...more })
const chat = (n: number) => catalog.meta(id(n))!

describe('the preview', () => {
  it('shows chats, groups and pins, and what both apps share already', async () => {
    write(join(claude, 'projects', slugOf(garden), 'memory', 'MEMORY.md'), '')
    write(join(claude, 'projects', slugOf(garden), 'memory', 'soil.md'), 'x')
    const preview = await importer.preview()
    expect(preview.sources).toEqual([{ path: original, label: 'Claude app', sessions: 3 }])
    expect(preview.shared).toEqual({ transcripts: 3, memoryFolders: 1, memoryFiles: 1 })
    expect(preview.groups).toEqual([{ id: 'g1', name: 'Zahrada – květen', count: 2 }])
    expect(preview.candidates.map((c) => [c.title, c.project, c.groupName, c.pinned, c.archived, c.already])).toEqual([
      ['Chat 3', 'garden-planner', 'Zahrada – květen', true, false, false], ['Žlutý kůň', 'garden-planner', undefined, false, true, false], ['Chat 1', 'garden-planner', 'Zahrada – květen', true, false, false]
    ])
    expect(preview.problems).toEqual([])
  })

  it('says what cannot be brought over, and why', async () => {
    write(join(records, 'local_4.json'), '{ "sessionId": "local_4", "titl')
    record(5, { cliSessionId: undefined, title: 'Never sent' })
    record(6, { title: 'Lost' })
    const preview = await importer.preview()
    expect(preview.problems).toEqual([{ what: 'One chat record', reason: expect.stringContaining('damaged') }, { what: 'Never sent', reason: expect.stringContaining('never started') }])
    expect(preview.candidates.find((c) => c.title === 'Lost')?.problem).toContain('conversation file is gone')
    const result = await run([6])
    expect(result).toMatchObject({ added: 0, problems: [{ what: 'Lost' }] })
    expect(catalog.meta(id(6))).toBeUndefined()
  })

  it('marks a chat that is open in the other app right now', async () => {
    write(join(claude, 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: id(1), entrypoint: 'claude-desktop', startedAt: START }))
    write(join(claude, 'sessions', '999999.json'), JSON.stringify({ pid: 999999, sessionId: id(2), entrypoint: 'cli' }))
    expect((await importer.preview()).candidates.filter((c) => c.open).map((c) => c.id)).toEqual([id(1)])
  })

  it('works without the Claude app, and when its list settings are damaged', async () => {
    write(join(original, 'Local Storage', 'leveldb', '000003.log'), 'nonsense')
    expect((await importer.preview()).candidates).toHaveLength(3)
    rmSync(join(original, 'Local Storage'), { recursive: true })
    const without = await importer.preview()
    expect(without.candidates).toHaveLength(3)
    expect(without.problems[0]?.what).toBe('Groups and pins')
    rmSync(original, { recursive: true })
    expect(await importer.preview()).toMatchObject({ sources: [], candidates: [], groups: [] })
  })
})

describe('the import', () => {
  it('takes over names, groups, pins, archive, model, effort and mode', async () => {
    await importer.preview()
    expect(await run()).toMatchObject({ added: 3, updated: 0, unchanged: 0, copied: [], problems: [] })
    expect(chat(1)).toMatchObject({ title: 'Chat 1', cwd: garden, model: 'opus', effort: 'high', mode: 'acceptEdits', pinned: true, group: 'g1', imported: true })
    expect(chat(2)).toMatchObject({ title: 'Žlutý kůň', archived: true })
    expect(chat(3)).toMatchObject({ pinned: true, group: 'g1' })
    expect(chat(1).archived).toBeUndefined()
    expect(catalog.groups().map((g) => [g.id, g.name])).toEqual([['g1', 'Zahrada – květen']])
  })

  it('adds nothing twice', async () => {
    await run()
    const before = JSON.stringify(catalog.entries())
    expect(await run()).toMatchObject({ added: 0, updated: 0, unchanged: 3 })
    expect(JSON.stringify(catalog.entries())).toBe(before)
    expect(catalog.groups()).toHaveLength(1)
    await catalog.refresh()
    expect(catalog.list()).toHaveLength(3)
    expect((await importer.preview()).candidates.every((c) => c.already)).toBe(true)
  })

  it('changes nothing in the original and in the transcripts', async () => {
    write(join(loose, 'notes.txt'), 'x')
    record(7, { cwd: loose })
    transcript(7, loose)
    const before = { ...fingerprint(original), ...fingerprint(join(claude, 'projects')) }
    await importer.preview()
    await run([1, 2, 3, 7], { scratchTo: join(dir, 'copies-a') })
    await run([1, 2, 3, 7], { scratchTo: join(dir, 'copies-a') })
    expect({ ...fingerprint(original), ...fingerprint(join(claude, 'projects')) }).toEqual(before)
  })

  it('keeps what I changed here, and takes what changed there', async () => {
    await run()
    catalog.change(id(1), (e) => Object.assign(e, { title: 'My name', named: true, pinned: false }))
    catalog.change(id(3), (e) => delete e.group)
    record(1, { model: 'sonnet', effort: 'high', permissionMode: 'acceptEdits', isStarred: true, title: 'Their new name' })
    record(2, { isArchived: false, title: 'Another name' })
    expect(await run()).toMatchObject({ added: 0, updated: 2, unchanged: 1 })
    expect(chat(1)).toMatchObject({ title: 'My name', model: 'sonnet' })
    expect(chat(1).pinned).toBeUndefined()
    expect(chat(2).title).toBe('Another name')
    expect(chat(2).archived).toBeUndefined()
    expect(chat(3).group).toBeUndefined()
    // And once more: what I set stays, although the original still says otherwise.
    expect(await run()).toMatchObject({ added: 0, updated: 0, unchanged: 3 })
    expect(chat(1).title).toBe('My name')
  })

  it('brings only the chats I chose, and no groups when I say so', async () => {
    expect(await run([3], { groups: false })).toMatchObject({ added: 1 })
    expect(catalog.entries().map((e) => e.id)).toEqual([id(3)])
    expect(catalog.groups()).toEqual([])
    expect(chat(3).group).toBeUndefined()
  })

  it('does not take over Bypass permissions while that is switched off', async () => {
    record(1, { permissionMode: 'bypassPermissions' })
    record(2, { permissionMode: 'something-new' })
    const { problems } = await run([1, 2])
    expect(chat(1).mode).toBeUndefined()
    expect(chat(2).mode).toBeUndefined()
    expect(problems.map((p) => p.what)).toEqual(['Chat 2', 'Chat 1'])
    const allowed = new Importer(new Catalog(join(data, 'bypass')), new Locks(), () => true)
    expect((await allowed.run({ ids: [id(1)], groups: true })).problems).toEqual([])
  })

  it('counts a chat of two profiles once, with its newest record', async () => {
    const second = join(home, '.claude-desktop-two', 'claude-code-sessions', 'account', 'org')
    record(1, { title: 'Newer', lastActivityAt: START + 90_000 }, second)
    const preview = await importer.preview()
    expect(preview.sources).toHaveLength(2)
    expect(preview.candidates.filter((c) => c.id === id(1)).map((c) => c.title)).toEqual(['Newer'])
    expect(await run([1])).toMatchObject({ added: 1 })
  })

  it('copies the files of a chat without a project once, to the folder I chose', async () => {
    write(join(loose, 'notes.txt'), 'first')
    write(join(loose, 'sub', 'data.csv'), '1;2')
    record(7, { cwd: loose, title: 'What: a "name"? ' })
    transcript(7, loose)
    const candidate = (await importer.preview()).candidates.find((c) => c.id === id(7))!
    expect(candidate).toMatchObject({ scratch: true, project: 'Without a project', scratchFiles: { files: 2, bytes: 8 } })
    const to = join(dir, 'copies')
    const first = await run([7], { scratchTo: to })
    expect(first.copied).toEqual([{ title: 'What: a "name"? ', to: join(to, 'What a name'), files: 2 }])
    expect(read(join(to, 'What a name', 'sub', 'data.csv'))).toBe('1;2')
    expect(chat(7)).toMatchObject({ cwd: join(to, 'What a name'), scratch: true })
    write(join(to, 'What a name', 'notes.txt'), 'mine')
    expect(await run([7], { scratchTo: to })).toMatchObject({ added: 0, unchanged: 1, copied: [] })
    expect(read(join(to, 'What a name', 'notes.txt'))).toBe('mine')
    expect(readdirSync(to)).toEqual(['What a name'])
    expect(read(join(loose, 'notes.txt'))).toBe('first')
  })

  it('says so when files stay behind or are gone', async () => {
    record(7, { cwd: loose })
    transcript(7, loose)
    expect((await run([7])).problems[0]?.reason).toContain('stay in the Claude app')
    expect((await run([7], { scratchTo: join(dir, 'copies-b') })).problems[0]?.reason).toContain('folder is gone')
    expect(existsSync(join(dir, 'copies-b'))).toBe(false)
  })
})

describe('chats of the Claude app', () => {
  it('are known by their conversation, also earlier ones', async () => {
    record(1, { priorCliSessionIds: [id(8)] })
    const index = new OriginalIndex()
    expect(await index.has(id(1))).toBe(true)
    expect(await index.has(id(8))).toBe(true)
    expect(await index.has(id(9))).toBe(false)
  })
})

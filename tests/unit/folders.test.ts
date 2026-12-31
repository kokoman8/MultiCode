import { mkdtemp, mkdir, writeFile, rm, realpath } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { folderTrust } from '../../src/main/services/folder-trust.ts'
import { Catalog } from '../../src/main/sessions/catalog.ts'
import { Locks } from '../../src/main/sessions/locks.ts'
import { Importer } from '../../src/main/importer/importer.ts'
import * as originals from '../../src/main/importer/originals.ts'
import { readOriginal } from '../../src/main/importer/originals.ts'

const dirs: string[] = []
async function temporary() {
  const path = await realpath(await mkdtemp(join(tmpdir(), 'switchboard-folders-')))
  dirs.push(path)
  return path
}
afterEach(async () => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

it('asks again after cancellation and remembers only approved folders until quit', async () => {
  const a = await temporary()
  const b = await temporary()
  const ask = vi.fn(async (_paths: string[]) => true).mockResolvedValueOnce(false)
  const trust = folderTrust(ask)
  await expect(trust([a])).rejects.toThrow('cancelled')
  await trust([a, a])
  await trust([a])
  await trust([a, b])
  await folderTrust(ask)([a])
  expect(ask.mock.calls.map(([paths]) => paths)).toEqual([[a], [a], [b], [a]])
  await expect(trust([join(a, 'gone')])).rejects.toThrow('Choose another folder')
  await trust([])
  expect(ask).toHaveBeenCalledTimes(4)
})

it('links forks within their own organization and accepts unique GitHub pull URLs', async () => {
  const path = await temporary()
  const record = async (org: string, sessionId: string, cliSessionId: string, more = {}) => {
    const dir = join(path, 'claude-code-sessions', 'account', org)
    await mkdir(dir, { recursive: true })
    await writeFile(join(dir, sessionId + '.json'), JSON.stringify({ sessionId, cliSessionId, ...more }))
  }
  const url = 'https://github.com/team/tool/pull/42'
  await record('a', 'local_1', 'child', { forkedFromSessionId: 'local_2', prs: [{ url }, { url }, null, { url: 'https://example.com/team/tool/pull/9' }] })
  await record('a', 'local_2', 'parent')
  await record('a', 'local_3', 'started', { spawnedFrom: { sessionId: 'local_2', title: 'Parent' } })
  await record('b', 'local_2', 'another', { forkedFromSessionId: 'local_2' })
  const { chats } = await readOriginal({ path, label: 'Test' })
  expect(chats.find(c => c.cliId === 'child')).toMatchObject({ parentId: 'parent', prs: [{ url, repo: 'team/tool', number: 42 }] })
  expect(chats.find(c => c.cliId === 'started')?.parentId).toBe('parent')
  expect(chats.find(c => c.cliId === 'another')?.parentId).toBeUndefined()

  vi.spyOn(originals, 'originalFolders').mockResolvedValue([{ path, label: 'Test' }])
  const catalog = new Catalog(join(path, 'data'))
  vi.spyOn(catalog, 'findFile').mockResolvedValue(join(path, 'mock.jsonl'))
  const importer = new Importer(catalog, new Locks(), () => false)
  const options = { ids: ['child', 'parent'], groups: false }
  try {
    catalog.entry('child').prs = [{ url: 'https://github.com/team/tool/pull/5', number: 5 }]
    expect((await importer.run(options)).added).toBe(2)
    expect(catalog.meta('child')?.parentId).toBe('parent')
    await record('a', 'local_2', 'parent', { forkedFromSessionId: 'local_1' })
    expect((await importer.run(options)).unchanged).toBe(2)
    expect(catalog.meta('parent')?.parentId).toBeUndefined()
    expect(catalog.meta('child')?.prs?.map(p => p.number)).toEqual([5, 42])
  } finally {
    catalog.close()
  }
})

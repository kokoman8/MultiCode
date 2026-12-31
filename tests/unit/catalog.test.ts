import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, expect, test } from 'vitest'
import { folderIn } from '../../src/main/sessions/catalog.ts'

let dir = ''
beforeAll(async () => void (dir = await mkdtemp(join(tmpdir(), 'catalog-'))))
afterAll(() => rm(dir, { recursive: true, force: true }))
const file = async (name: string, lines: unknown[]): Promise<string> => {
  const path = join(dir, name)
  await writeFile(path, `${lines.map((l) => (typeof l === 'string' ? l : JSON.stringify(l))).join('\n')}\n`)
  return path
}
const queued = { type: 'queue-operation', content: `the text says "cwd":"C:\\\\Wrong" ${'long '.repeat(40_000)}` }

test('the folder is found behind long queued messages, and the first one counts', async () => {
  const path = await file('long.jsonl', [queued, '{"cwd":"C:\\\\Broken', { type: 'user', cwd: 'C:\\Seeds' }, { type: 'user', cwd: 'C:\\Seeds\\deeper' }])
  expect(await folderIn(path)).toBe('C:\\Seeds')
  expect(await folderIn(path, 100_000)).toBeUndefined()
})

test('no folder in the file, or no file', async () => {
  expect(await folderIn(await file('none.jsonl', [queued]))).toBeUndefined()
  expect(await folderIn(join(dir, 'missing.jsonl'))).toBeUndefined()
})

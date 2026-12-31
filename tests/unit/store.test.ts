import { spawn } from 'node:child_process'
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, expect, test } from 'vitest'
import { JsonStore } from '../../src/main/store.ts'

const dir = mkdtempSync(join(tmpdir(), 'store-'))
afterAll(() => rmSync(dir, { recursive: true, force: true }))
const onDisk = (path: string): number => (JSON.parse(readFileSync(path, 'utf8')) as { n: number }).n

test('a change is saved although another program is reading the file', async () => {
  const path = join(dir, 'a.json')
  const store = new JsonStore(path, { n: 0 })
  store.update((v) => void (v.n = 1))
  store.flush()
  const reader = openSync(path, 'r')
  store.update((v) => void (v.n = 2))
  await new Promise((r) => setTimeout(r, 500))
  expect(onDisk(path)).toBe(1)
  closeSync(reader)
  await expect.poll(() => onDisk(path), { timeout: 3000 }).toBe(2)
  store.close()
})

test('closing waits a moment for the other program', async () => {
  const path = join(dir, 'b.json')
  const store = new JsonStore(path, { n: 1 })
  store.flush()
  const other = spawn(process.execPath, ['-e', 'const fd = require("fs").openSync(process.argv[1], "r"); console.log("open"); setTimeout(() => require("fs").closeSync(fd), 300)', path])
  await new Promise((r) => other.stdout.once('data', r))
  store.update((v) => void (v.n = 2))
  store.close()
  expect(onDisk(path)).toBe(2)
})

import { expect, test } from 'vitest'
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { updateFor, saveVerified } from '../../src/main/services/updates.ts'
import { preferences, restorePreferences } from '../../src/main/shell/schemas.ts'
import { DEFAULT_SETTINGS } from '../../src/shared/defaults.ts'

const asset = { name: 'MultiCode-Setup-0.10.0.exe', size: 3, digest: 'sha256:ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad' }
const release = { tag_name: 'v0.10.0', draft: false, prerelease: false, assets: [asset] }

test('only newer stable Windows releases with a digest and fixed repository are eligible', () => {
  expect(updateFor(release,'0.9.9')?.url).toBe('https://github.com/kokoman8/MultiCode/releases/download/v0.10.0/' + asset.name)
  for (const current of ['1.0.0','0.10.0']) expect(updateFor(release,current)).toBeNull()
  expect(updateFor({ ...release, prerelease: true }, '0.1.1')).toBeNull()
  expect(updateFor({ ...release, draft: true }, '0.1.1')).toBeNull()
  expect(() => updateFor({ ...release, tag_name: 'v../other' }, '0.1.1')).toThrow()
  expect(() => updateFor({ ...release, assets: [{ ...asset, digest: null }] }, '0.1.1')).toThrow()
})

test('incomplete, oversized or corrupted downloads are removed', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'mc-test-'))
  async function* chunks(data: string) { for (const c of data) yield Buffer.from(c) }
  try {
    for (const data of ['ab','abcd','abd']) await expect(saveVerified(dir, asset, chunks(data))).rejects.toThrow()
    expect(await readdir(dir)).toEqual([])
    expect(await readFile(await saveVerified(dir, asset, chunks('abc')), 'utf8')).toBe('abc')
  } finally { await rm(dir, { recursive: true, force: true }) }
})

test('preferences round-trip without paths, permissions, automation or secrets', () => {
  const data = preferences.parse({ format: 'MultiCode/preferences/1', settings: { ...DEFAULT_SETTINGS, editor: 'private', secret: 'private', theme: 'dark', desktopTools: true } })
  expect(JSON.stringify(data)).not.toContain('private')
  expect(restorePreferences.parse(data).settings.theme).toBe('dark')
  for (const bad of [{ editor: 'cmd' }, { desktopTools: true }, { zoom: 99 }, { allowBypass: true }, { checkUpdates: true }]) {
    expect(restorePreferences.safeParse({ ...data, settings: bad }).success).toBe(false)
  }
})

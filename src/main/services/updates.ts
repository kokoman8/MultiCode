import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import { z } from 'zod'

const repo = 'kokoman8/MultiCode'
const version = /^(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})\.(0|[1-9]\d{0,6})$/
const release = z.object({
  tag_name: z.string(), draft: z.boolean(), prerelease: z.boolean(),
  assets: z.array(z.object({ name: z.string(), size: z.number(), digest: z.string().nullable() }))
})

export function updateFor(raw: unknown, current: string) {
  const data = release.parse(raw)
  if (data.draft || data.prerelease) return null
  const next = data.tag_name.slice(1)
  if (!data.tag_name.startsWith('v') || !version.test(next) || !version.test(current)) throw new Error('Unexpected release version')
  const parts = current.split('.').map(Number)
  const difference = next.split('.').map((n, i) => Number(n) - parts[i]!).find(n => n !== 0)
  if (!difference || difference < 0) return null
  const name = 'MultiCode-Setup-' + next + '.exe'
  const asset = data.assets.find(a => a.name === name)
  if (!asset?.digest || !/^sha256:[a-f0-9]{64}$/.test(asset.digest) || asset.size <= 0 || asset.size > 512 * 1024 * 1024)
    throw new Error('No verifiable Windows installer in this release.')
  return { next, size: asset.size, digest: asset.digest, url: 'https://github.com/' + repo + '/releases/download/v' + next + '/' + name }
}

export async function latest(current: string) {
  const res = await fetch('https://api.github.com/repos/' + repo + '/releases/latest', {
    redirect: 'error', signal: AbortSignal.timeout(15000), headers: { 'User-Agent': 'MultiCode' }
  })
  if (!res.ok) throw new Error('GitHub update check failed (' + res.status + ')')
  return updateFor(await res.json(), current)
}

export async function download(folder: string, asset: NonNullable<ReturnType<typeof updateFor>>) {
  const res = await fetch(asset.url, { signal: AbortSignal.timeout(600000) })
  if (!res.ok || !res.body) throw new Error('Installer download failed')
  return saveVerified(folder, asset, res.body)
}

export async function saveVerified(folder: string, asset: { size: number; digest: string }, chunks: AsyncIterable<Uint8Array>) {
  await mkdir(folder, { recursive: true })
  const file = join(folder, 'MultiCode-' + randomUUID() + '.exe')
  const handle = await open(file, 'wx')
  const hash = createHash('sha256')
  let size = 0
  try {
    try {
      for await (const chunk of chunks) {
        size += chunk.length
        if (size > asset.size) throw new Error('Unexpected download size')
        hash.update(chunk)
        await handle.writeFile(chunk)
      }
    } finally { await handle.close() }
    if (size !== asset.size || 'sha256:' + hash.digest('hex') !== asset.digest) throw new Error('Installer verification failed')
    return file
  } catch (error) {
    await unlink(file).catch(() => {})
    throw error
  }
}

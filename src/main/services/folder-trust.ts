import { realpath, stat } from 'node:fs/promises'

// Keep approvals for this app run only. Resolve junctions again on every launch.
export function folderTrust(ask: (paths: string[]) => Promise<boolean>) {
  const trusted = new Set<string>()
  return async (folders: string[]): Promise<void> => {
    const paths = new Set<string>()
    for (const folder of folders) {
      const path = await realpath(folder).catch(() => undefined)
      if (!path || !(await stat(path)).isDirectory()) throw new Error(`The folder ${folder} is not there any more. Choose another folder.`)
      if (!trusted.has(path)) paths.add(path)
    }
    if (!paths.size) return
    if (!(await ask([...paths]))) throw new Error('Session cancelled. Choose a folder you trust.')
    for (const path of paths) trusted.add(path)
  }
}

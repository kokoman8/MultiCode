// What the running app may not do to this PC while a test drives it, beyond what `World` already stops.
import type { World } from './world.ts'

/** Call it after every start. */
export async function fence(w: World): Promise<void> {
  await w.app.evaluate(({ app }, own) => {
    // This would add the test's app to the programs that start with Windows.
    app.setLoginItemSettings = () => {}

    // The test's folder lies below my real home, so a walk through the parent folders finds my real files.
    // The app may look at them, but any attempt to change something out there fails and ends up in `w.problems`.
    const { isAbsolute, relative, resolve } = process.getBuiltinModule('node:path')
    const fs = process.getBuiltinModule('node:fs') as unknown as Record<string, any>
    const check = (path: unknown): void => {
      if (typeof path !== 'string') return
      const way = relative(own, resolve(path))
      if (!way.startsWith('..') && !isAbsolute(way)) return
      console.error(`Uncaught: a test tried to change ${path}`)
      throw new Error(`A test tried to change ${path}, which is not its own.`)
    }
    /** Which arguments name something that changes. */
    const changes: Record<string, number[]> = { writeFile: [0], appendFile: [0], rename: [0, 1], rm: [0], rmdir: [0], unlink: [0], mkdir: [0], copyFile: [1], cp: [1], symlink: [1], link: [1], truncate: [0], utimes: [0], chmod: [0], createWriteStream: [0] }
    for (const [name, at] of Object.entries(changes)) {
      for (const [home, key] of [[fs, name], [fs, `${name}Sync`], [fs['promises'], name]] as const) {
        const real = home[key]
        if (typeof real !== 'function') continue
        home[key] = (...args: unknown[]) => {
          for (const n of at) check(args[n])
          return real.apply(home, args)
        }
      }
    }
    process.getBuiltinModule('node:module').syncBuiltinESMExports()
  }, w.dir)
}

/** What the app wanted from the desktop: browser, Explorer, Recycle Bin. */
export const desktop = (w: World): Promise<{ what: string; target: string }[]> => w.app.evaluate(() => (globalThis as unknown as { desktop: { what: string; target: string }[] }).desktop)

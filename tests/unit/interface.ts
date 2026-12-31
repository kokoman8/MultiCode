// Loads modules of the interface without a window. The path is a variable on purpose: the type check of
// these tests knows Node but not the page, so it must not follow the import.

/** What the window has stored; tests may look at it and fill it. */
export const stored = new Map<string, string>()

/** Calls to the main process, and what they get as an answer. */
export const calls: { name: string; input: unknown }[] = []
export const answers = new Map<string, (input: any) => unknown>()
export const listeners = new Map<string, (payload: any) => void>()

const globals: Record<string, unknown> = {
  localStorage: {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => void stored.set(key, value),
    removeItem: (key: string) => void stored.delete(key)
  },
  location: { hash: '' },
  matchMedia: () => ({ matches: false, addEventListener: () => {} }),
  switchboard: {
    call: async (name: string, input: unknown) => {
      calls.push({ name, input })
      const answer = answers.get(name)
      if (!answer) throw new Error(`Nobody answers ${name} in this test.`)
      return answer(input)
    },
    on: (name: string, listener: (payload: unknown) => void) => {
      listeners.set(name, listener)
      return () => listeners.delete(name)
    }
  }
}
for (const [name, value] of Object.entries({ ...globals, window: globalThis })) Object.defineProperty(globalThis, name, { value, configurable: true, writable: true })

/** `load<{ relative(a: string, b: string): string }>('lib/util.ts')` */
export async function load<T>(path: string): Promise<T> {
  const module = `../../src/renderer/${path}`
  return (await import(module)) as T
}

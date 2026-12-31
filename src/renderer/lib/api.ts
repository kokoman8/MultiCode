// Typed access to the main process.
import type { Bridge, CallName, EventName, Events, In, Out } from '../../shared/ipc.ts'

declare global {
  interface Window {
    switchboard: Bridge
  }
}

type Args<K extends CallName> = In<K> extends void ? [] : [input: In<K>]

export const call = <K extends CallName>(name: K, ...args: Args<K>): Promise<Out<K>> => window.switchboard.call(name, args[0] as In<K>)

export const on = <K extends EventName>(name: K, listener: (payload: Events[K]) => void): (() => void) => window.switchboard.on(name, listener)

export const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error))

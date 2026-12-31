import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Layout, PaneKind } from '../../src/renderer/state/layout.ts'
import { load, stored } from './interface.ts'

interface Layouts {
  layoutOf(id: string): Layout
  showPane(id: string, kind: PaneKind, arg?: string, title?: string, background?: boolean): void
  switchPane(id: string, kind: PaneKind): void
  closePane(id: string, pane: string): void
  focusPane(id: string, pane: string | undefined): void
  toggleSide(id: string): void
  isOpen(id: string, pane: string): boolean
  setRail(on: boolean): void
  useLayouts: { getState(): { layouts: Record<string, Layout>; rail: boolean } }
}

/** A window that has just been opened, with whatever is stored at that moment. */
const window_ = async (): Promise<Layouts> => {
  vi.resetModules()
  return load<Layouts>('state/layouts.ts')
}
const saved = (): Record<string, Layout> => JSON.parse(stored.get('layouts') ?? '{}') as Record<string, Layout>
const later = (): void => void vi.advanceTimersByTime(400)

beforeEach(() => {
  stored.clear()
  vi.useFakeTimers()
})
afterEach(() => vi.useRealTimers())

describe('pane layouts of the chats', () => {
  it('remembers each chat by itself, also in the next window', async () => {
    const w = await window_()
    w.showPane('a', 'changes')
    w.showPane('b', 'terminal')
    expect([w.isOpen('a', 'changes'), w.isOpen('a', 'terminal'), w.isOpen('b', 'terminal')]).toEqual([true, false, true])
    later()
    const next = await window_()
    expect(next.isOpen('a', 'changes')).toBe(true)
    expect(next.isOpen('b', 'terminal')).toBe(true)
    expect(next.layoutOf('c')).toMatchObject({ left: [], right: [] })
  })

  it('leaves alone what another window saved in the meantime', async () => {
    const one = await window_()
    const two = await window_()
    one.showPane('a', 'changes')
    later()
    two.showPane('b', 'files')
    later()
    expect(Object.keys(saved()).sort()).toEqual(['a', 'b'])
  })

  it('forgets side chats, and the chats used longest ago when there are too many', async () => {
    const w = await window_()
    w.showPane('side-1', 'changes')
    for (let n = 0; n < 230; n++) w.showPane(`chat${n}`, 'changes')
    later()
    expect(Object.keys(saved())).toHaveLength(200)
    expect(Object.keys(saved())).toContain('chat229')
    expect(Object.keys(saved())).not.toContain('chat0')
    expect(Object.keys(saved())).not.toContain('side-1')
    w.showPane('chat40', 'plan')
    later()
    expect(Object.keys(saved()).at(-1)).toBe('chat40')
  })

  it('starts although what is stored is damaged', async () => {
    stored.set('layouts', '{"a": nonsense')
    expect((await window_()).layoutOf('a')).toMatchObject({ left: [], right: [] })
    stored.set('layouts', JSON.stringify({ a: { left: [], right: [{ id: 'x' }] }, b: { left: [], right: [], mini: 'x' } }))
    expect((await window_()).layoutOf('a')).toMatchObject({ left: [], right: [] })
  })

  it('opens the side panel with the list of panes, hides it with panes in it, and closes it when nothing was picked', async () => {
    const w = await window_()
    w.toggleSide('a')
    expect(w.isOpen('a', 'empty')).toBe(true)
    w.toggleSide('a')
    expect(w.layoutOf('a')).toMatchObject({ left: [], right: [] })
    w.showPane('a', 'changes')
    w.toggleSide('a')
    expect([w.layoutOf('a').hidden, w.isOpen('a', 'changes')]).toEqual([true, false])
    w.toggleSide('a')
    expect(w.isOpen('a', 'changes')).toBe(true)
  })

  it('switches a pane, gives it the keyboard and gives it back to the chat', async () => {
    const w = await window_()
    w.switchPane('a', 'changes')
    w.showPane('a', 'terminal', undefined, undefined, true)
    expect(w.layoutOf('a').focus).toBe('changes')
    w.focusPane('a', 'terminal')
    expect([w.layoutOf('a').focus, w.isOpen('a', 'terminal')]).toEqual(['terminal', true])
    w.focusPane('a', undefined)
    expect(w.layoutOf('a').focus).toBeUndefined()
    w.focusPane('a', 'gone')
    expect(w.layoutOf('a').focus).toBeUndefined()
    w.switchPane('a', 'terminal')
    w.closePane('a', 'changes')
    expect(w.layoutOf('a')).toMatchObject({ left: [], right: [] })
  })

  it('remembers whether the details beside the chat are shown', async () => {
    const w = await window_()
    expect(w.useLayouts.getState().rail).toBe(true)
    w.setRail(false)
    expect((await window_()).useLayouts.getState().rail).toBe(false)
  })
})
